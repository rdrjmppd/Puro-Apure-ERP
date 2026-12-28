/**
 * ============================================================================
 * PURO APURE ERP — BACKEND PROXY: askGeminiAssistant (Asistente Fabi)
 * ============================================================================
 * Canal seguro hacia Google GenAI (@google/genai Interactions API).
 * - Clave GEMINI_API_KEY exclusivamente en servidor (acepta AIzaSy y AQ.).
 * - Sanitización obligatoria en servidor del contexto vivo según rol del JWT.
 * - Cálculos monetarios deterministas pre-verificados con centsRound en servidor.
 * - Historial conversacional multi-turno estructurado (hasta 10 turnos, store: false).
 * - Motor interactivo principal verificado: gemini-3.5-flash-lite (thinking_level: 'low', timeout 15 s);
 *   respaldo analítico verificado: gemini-helium (thinking_level: 'low', timeout acotado 13 s).
 * - Matriz local (queryFabiKnowledgeMatrix) utilizada ÚNICAMENTE como respaldo
 *   cuando Gemini no está disponible, falla o el usuario está sin conexión.
 * - Comando /diagnostico ejecuta sonda real en vivo contra Gemini sin revelar claves.
 * ============================================================================
 */

import { GoogleGenAI } from '@google/genai';
import {
  OUT_OF_SCOPE_CANONICAL_REPLY,
  SECURITY_CANONICAL_REPLY,
  buildFabiSystemPrompt,
  evaluateFabiSafetyAndBoundary,
  queryFabiKnowledgeMatrix,
} from '../src/services/fabiKnowledgeMatrix';
import {
  FabiLiveOperationalSnapshot,
  buildScreenContext,
  buildUserContext,
  normalizeFabiRole,
  sanitizeLiveContextByRole,
} from '../src/services/fabiContextBuilder';
import {
  FABI_BACKUP_TIMEOUT_MS,
  FABI_DIAGNOSTIC_TIMEOUT_MS,
  FABI_PRIMARY_MODEL,
  FABI_PRIMARY_TIMEOUT_MS,
  GEMINI_HTTP_OPTIONS,
  classifyGeminiApiKeyFormat,
  isValidGeminiApiKey,
  selectFabiModelsForQuery,
} from './geminiConfig';
import { buildVerifiedMetricsPromptBlock } from './fabiVerifiedMath';

export interface ChatHistoryItem {
  role: 'user' | 'model';
  text: string;
}

export interface AskGeminiAssistantRequest {
  userMessage: string;
  currentModule?: string;
  pantalla_actual?: string;
  userRole?: string;
  userName?: string;
  userUid?: string;
  currentActivity?: string;
  liveContext?: Partial<FabiLiveOperationalSnapshot> | null;
  chatHistory?: ChatHistoryItem[];
}

export interface AskGeminiAssistantResponse {
  success: boolean;
  reply?: string;
  error?: string;
  mode?: 'gemini_cloud' | 'local_fallback';
  modelUsed?: string;
  debugError?: string;
  keyFormat?: string;
  latencyMs?: number;
}

export interface FabiStructuredStep {
  type: 'user_input' | 'model_output';
  content: Array<{ type: 'text'; text: string }>;
}

export interface FabiAssistantDeps {
  createAiClient?: (apiKey: string) => {
    interactions: {
      create: (params: any) => Promise<{
        output_text?: string;
        steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      }>;
    };
  };
  timeoutMs?: number;
}

/**
 * Extrae el texto final tanto de interaction.output_text como de interaction.steps
 * (recomendado por @google/genai Interactions API cuando hay múltiples pasos model_output).
 */
export function extractInteractionText(interaction: any): string {
  const direct = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
  if (direct) return direct;
  if (Array.isArray(interaction?.steps)) {
    const combined = interaction.steps
      .filter((step: any) => step?.type === 'model_output' && Array.isArray(step?.content))
      .flatMap((step: any) => step.content)
      .filter((part: any) => part?.type === 'text' && typeof part?.text === 'string')
      .map((part: any) => part.text)
      .join('')
      .trim();
    if (combined) return combined;
  }
  return '';
}

/**
 * Resume errores del SDK de Gemini sin exponer jamás API keys ni cuerpos extensos.
 */
export function summarizeGeminiError(err: any): string {
  const status = err?.status || err?.code;
  const rawBody =
    typeof err?.body === 'string'
      ? err.body
      : typeof err?.message === 'string'
      ? err.message
      : String(err || 'UNKNOWN_ERROR');

  const reasonMatch = rawBody.match(/"reason"\s*:\s*"([A-Z0-9_]+)"/);
  const statusTextMatch = rawBody.match(/"status"\s*:\s*"([A-Z0-9_]+)"/);

  if (reasonMatch) {
    return `HTTP_${status || 'ERR'}_${reasonMatch[1]}`;
  }
  if (statusTextMatch) {
    return `HTTP_${status || 'ERR'}_${statusTextMatch[1]}`;
  }
  if (rawBody.includes('GEMINI_API_TIMEOUT')) {
    return 'GEMINI_API_TIMEOUT';
  }
  if (rawBody.includes('EMPTY_GEMINI_RESPONSE')) {
    return 'EMPTY_GEMINI_RESPONSE';
  }
  const clean = rawBody
    .replace(/AIzaSy[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .replace(/AQ\.[A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return status ? `HTTP_${status}: ${clean}` : clean;
}

export { OUT_OF_SCOPE_CANONICAL_REPLY, SECURITY_CANONICAL_REPLY };

/**
 * Rate Limiter en memoria: Ventana deslizante por usuario/rol para proteger cuotas
 * sin bloquear conversaciones interactivas de seguimiento.
 */
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;

// Circuit Breaker: Si la API de Gemini agota cuotas (429/RESOURCE_EXHAUSTED), conmutar temporalmente al respaldo
let quotaExceededUntil = 0;

export function clearFabiRateLimitForTest(): void {
  rateLimitMap.clear();
  quotaExceededUntil = 0;
}

export function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const timestamps = (rateLimitMap.get(key) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );

  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    rateLimitMap.set(key, timestamps);
    return false;
  }

  timestamps.push(now);
  rateLimitMap.set(key, timestamps);
  return true;
}

/**
 * Construye pasos estructurados multi-turno (user_input / model_output) para
 * ai.interactions.create con store: false (hasta 10 turnos recientes + pregunta actual).
 */
export function buildStructuredConversationSteps(
  cleanMessage: string,
  chatHistory: ChatHistoryItem[]
): FabiStructuredStep[] {
  const sanitizedHistory = (Array.isArray(chatHistory) ? chatHistory : [])
    .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
    .slice(-10)
    .map((h) => ({
      role: h.role === 'model' ? ('model' as const) : ('user' as const),
      text: h.text.trim().slice(0, 900),
    }));

  // Evitar duplicar el mensaje actual si el frontend ya lo incluyó al final del historial
  if (
    sanitizedHistory.length > 0 &&
    sanitizedHistory[sanitizedHistory.length - 1].role === 'user' &&
    sanitizedHistory[sanitizedHistory.length - 1].text === cleanMessage
  ) {
    sanitizedHistory.pop();
  }

  const steps: FabiStructuredStep[] = sanitizedHistory.map((turn) => ({
    type: turn.role === 'user' ? 'user_input' : 'model_output',
    content: [{ type: 'text', text: turn.text }],
  }));

  steps.push({
    type: 'user_input',
    content: [{ type: 'text', text: cleanMessage }],
  });

  return steps;
}

/**
 * Manejador principal del asistente Fabi en servidor
 */
export async function askGeminiAssistantHandler(
  payload: AskGeminiAssistantRequest,
  deps?: FabiAssistantDeps
): Promise<AskGeminiAssistantResponse> {
  const currentModule = payload.currentModule || payload.pantalla_actual || 'PANEL_CONTROL';
  const pantallaActual = payload.pantalla_actual || payload.currentModule || '';
  const safeRole = normalizeFabiRole(payload.userRole || 'USUARIO');
  const { userMessage, chatHistory = [] } = payload;

  if (!userMessage || typeof userMessage !== 'string' || userMessage.trim().length === 0) {
    return {
      success: false,
      error: 'Mensaje de usuario requerido.',
    };
  }

  const cleanMessage = userMessage.trim().slice(0, 1500);

  // Construir contexto verificado y re-sanitizar liveContext estrictamente en servidor contra el rol del token
  const userContext = buildUserContext(safeRole, payload.userName, payload.userUid);
  const screenContext = buildScreenContext(currentModule, pantallaActual, payload.currentActivity);
  const safeLive = sanitizeLiveContextByRole(safeRole, payload.liveContext);
  const verifiedCalculationsBlock = buildVerifiedMetricsPromptBlock(safeRole, safeLive);

  const runLocalFallback = (offlineLimited: boolean) =>
    queryFabiKnowledgeMatrix(cleanMessage, safeRole, currentModule, pantallaActual, {
      userContext,
      screenContext,
      liveContext: safeLive,
      verifiedCalculationsBlock,
      offlineLimited,
    });

  // 1. Guardas deterministas ANTES de invocar Gemini (cero fugas por prompt injection, cross-user o rol)
  const boundaryCheck = evaluateFabiSafetyAndBoundary(cleanMessage, safeRole, currentModule, {
    userContext,
    screenContext,
    liveContext: safeLive,
    verifiedCalculationsBlock,
  });
  if (boundaryCheck.blocked && boundaryCheck.reply) {
    return {
      success: true,
      reply: boundaryCheck.reply,
      mode: 'local_fallback',
    };
  }

  // 2. Comando de autodiagnóstico: sonda EN VIVO real contra Gemini (sin revelar claves)
  if (
    cleanMessage.toLowerCase() === '/diagnostico' ||
    cleanMessage.toLowerCase() === 'diagnostico'
  ) {
    const probeStartedAt = Date.now();
    const probeApiKey = (process.env.GEMINI_API_KEY || '').trim();
    const keyFormat = classifyGeminiApiKeyFormat(probeApiKey);

    if (!deps?.createAiClient && !isValidGeminiApiKey(probeApiKey)) {
      const diagCode =
        keyFormat === 'missing'
          ? 'GEMINI_API_KEY_MISSING'
          : `GEMINI_API_KEY_INVALID_FORMAT(${keyFormat})`;
      return {
        success: true,
        reply: `Sonda Gemini en vivo omitida: ${diagCode}.`,
        mode: 'local_fallback',
        keyFormat,
        latencyMs: Date.now() - probeStartedAt,
        debugError: diagCode,
      };
    }

    const ai = deps?.createAiClient
      ? deps.createAiClient(probeApiKey)
      : new GoogleGenAI({
          apiKey: probeApiKey,
          httpOptions: GEMINI_HTTP_OPTIONS,
        });

    const probeModels = selectFabiModelsForQuery();
    const probeTimeoutMs = deps?.timeoutMs ?? FABI_DIAGNOSTIC_TIMEOUT_MS;
    let probeLastErr: unknown = null;
    let probeUsedModel = '';

    for (const modelName of probeModels) {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        const probePromise = ai.interactions.create({
          model: modelName,
          input: 'Responde únicamente: OK',
          system_instruction: 'Sonda técnica breve de conectividad. Responde exactamente OK.',
          generation_config: {
            thinking_level: 'minimal',
          },
          store: false,
        });
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('GEMINI_API_TIMEOUT')), probeTimeoutMs);
        });
        const interaction = await Promise.race([probePromise, timeoutPromise]);
        const text = extractInteractionText(interaction);
        if (text) {
          probeUsedModel = modelName;
          probeLastErr = null;
          break;
        }
        probeLastErr = new Error('EMPTY_GEMINI_RESPONSE');
      } catch (err: any) {
        probeLastErr = err;
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    }

    const probeLatencyMs = Date.now() - probeStartedAt;
    if (probeUsedModel && !probeLastErr) {
      return {
        success: true,
        reply: `Sonda Gemini en vivo OK: modelo ${probeUsedModel} respondió en ${probeLatencyMs} ms (formato de clave: ${keyFormat}).`,
        mode: 'gemini_cloud',
        modelUsed: probeUsedModel,
        keyFormat,
        latencyMs: probeLatencyMs,
      };
    }

    const sanitizedProbeErr = summarizeGeminiError(probeLastErr || new Error('EMPTY_GEMINI_RESPONSE'));
    return {
      success: true,
      reply: `Sonda Gemini en vivo fallida (${sanitizedProbeErr}) tras ${probeLatencyMs} ms. Respaldo local disponible.`,
      mode: 'local_fallback',
      keyFormat,
      latencyMs: probeLatencyMs,
      debugError: sanitizedProbeErr,
    };
  }

  // 3. Rate Limit por usuario autenticado
  const clientKey = payload.userUid ? `uid_${payload.userUid}` : `role_${safeRole}`;
  if (!checkRateLimit(clientKey)) {
    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
      debugError: 'RATE_LIMIT_EXCEEDED',
    };
  }

  // 4. Circuit Breaker por cuota externa
  if (Date.now() < quotaExceededUntil) {
    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
      debugError: 'QUOTA_CIRCUIT_BREAKER_OPEN',
    };
  }

  // 5. Verificación de GEMINI_API_KEY (acepta AIzaSy, AQ. y centinela proxy de AI Studio)
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const keyFormat = classifyGeminiApiKeyFormat(apiKey);
  if (!deps?.createAiClient && !isValidGeminiApiKey(apiKey)) {
    const diagCode =
      keyFormat === 'missing'
        ? 'GEMINI_API_KEY_MISSING'
        : `GEMINI_API_KEY_INVALID_FORMAT(${keyFormat})`;
    console.warn(`[Fabi][Gemini] Canal cloud omitido: ${diagCode}`);
    return {
      success: true,
      reply: runLocalFallback(false),
      mode: 'local_fallback',
      keyFormat,
      debugError: diagCode,
    };
  }

  const startedAt = Date.now();
  try {
    const ai = deps?.createAiClient
      ? deps.createAiClient(apiKey)
      : new GoogleGenAI({
          apiKey,
          httpOptions: GEMINI_HTTP_OPTIONS,
        });

    const systemInstruction = buildFabiSystemPrompt(safeRole, currentModule, {
      userContext,
      screenContext,
      liveContext: safeLive,
      verifiedCalculationsBlock,
      userMessage: cleanMessage,
    });

    const interactionInput = buildStructuredConversationSteps(cleanMessage, chatHistory);
    const candidateModels = selectFabiModelsForQuery(cleanMessage);

    let lastErr: unknown = null;
    let responseText = '';
    let usedModel = '';

    for (const modelName of candidateModels) {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const modelTimeoutMs =
        deps?.timeoutMs ??
        (modelName === FABI_PRIMARY_MODEL ? FABI_PRIMARY_TIMEOUT_MS : FABI_BACKUP_TIMEOUT_MS);

      try {
        // gemini-3.5-flash-lite (principal interactivo): thinking_level 'low' (~0.7-1.2 s), timeout 15 s
        // gemini-helium (respaldo analítico): thinking_level 'minimal' (~10 s vs >65 s en 'low'), timeout acotado 13 s
        const modelThinkingLevel = modelName === FABI_PRIMARY_MODEL ? 'low' : 'minimal';
        const interactionPromise = ai.interactions.create({
          model: modelName,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: modelThinkingLevel,
          },
          store: false,
        });

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('GEMINI_API_TIMEOUT')), modelTimeoutMs);
        });

        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        responseText = extractInteractionText(interaction);
        if (responseText) {
          usedModel = modelName;
          lastErr = null;
          break;
        }
      } catch (err: any) {
        lastErr = err;
        const sanitizedErr = summarizeGeminiError(err);
        console.warn(`[Fabi][Gemini] Error en modelo ${modelName}: ${sanitizedErr}`);
        if (
          err?.status === 429 ||
          err?.message?.includes('429') ||
          err?.message?.includes('RESOURCE_EXHAUSTED')
        ) {
          // Si el modelo principal reporta cuota, permitir probar el respaldo antes de abrir el circuit breaker
          continue;
        }
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    }

    if (lastErr || !responseText) {
      throw lastErr || new Error('EMPTY_GEMINI_RESPONSE');
    }

    return {
      success: true,
      reply: responseText,
      mode: 'gemini_cloud',
      modelUsed: usedModel,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error: any) {
    if (
      error?.status === 429 ||
      error?.message?.includes('429') ||
      error?.message?.includes('RESOURCE_EXHAUSTED')
    ) {
      quotaExceededUntil = Date.now() + 15_000;
    }

    const sanitizedErr = summarizeGeminiError(error);
    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
      latencyMs: Date.now() - startedAt,
      debugError: sanitizedErr,
    };
  }
}
