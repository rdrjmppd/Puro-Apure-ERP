/**
 * ============================================================================
 * PURO APURE ERP — BACKEND PROXY: askGeminiAssistant (Asistente Fabi)
 * ============================================================================
 * Canal seguro hacia Google GenAI (@google/genai Interactions API).
 * - Clave GEMINI_API_KEY exclusivamente en servidor (acepta AIzaSy y AQ.).
 * - Sanitización obligatoria en servidor del contexto vivo según rol del JWT.
 * - Cálculos monetarios deterministas pre-verificados con centsRound en servidor.
 * - Historial conversacional multi-turno estructurado (hasta 10 turnos, store: false).
 * - Motor principal verificado: gemini-helium (thinking_level: 'medium');
 *   respaldo rápido verificado: gemini-3.5-flash-lite (thinking_level: 'minimal').
 * - Matriz local (queryFabiKnowledgeMatrix) utilizada ÚNICAMENTE como respaldo
 *   cuando Gemini no está disponible, falla o el usuario está sin conexión.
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
  FABI_BACKEND_TIMEOUT_MS,
  FABI_PRIMARY_MODEL,
  GEMINI_HTTP_OPTIONS,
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
}

export interface FabiStructuredStep {
  type: 'user_input' | 'model_output';
  content: Array<{ type: 'text'; text: string }>;
}

export interface FabiAssistantDeps {
  createAiClient?: (apiKey: string) => {
    interactions: {
      create: (params: any) => Promise<{ output_text?: string }>;
    };
  };
  timeoutMs?: number;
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

  // 2. Comando de autodiagnóstico interno (resuelto en local sin consumir cuota)
  if (
    cleanMessage.toLowerCase() === '/diagnostico' ||
    cleanMessage.toLowerCase() === 'diagnostico'
  ) {
    return {
      success: true,
      reply: runLocalFallback(false),
      mode: 'local_fallback',
    };
  }

  // 3. Rate Limit por usuario autenticado
  const clientKey = payload.userUid ? `uid_${payload.userUid}` : `role_${safeRole}`;
  if (!checkRateLimit(clientKey)) {
    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
    };
  }

  // 4. Circuit Breaker por cuota externa
  if (Date.now() < quotaExceededUntil) {
    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
    };
  }

  // 5. Verificación de GEMINI_API_KEY (acepta formatos oficiales AIzaSy y AQ.)
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!deps?.createAiClient && !isValidGeminiApiKey(apiKey)) {
    return {
      success: true,
      reply: runLocalFallback(false),
      mode: 'local_fallback',
    };
  }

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
    });

    const interactionInput = buildStructuredConversationSteps(cleanMessage, chatHistory);
    const candidateModels = selectFabiModelsForQuery(cleanMessage);
    const effectiveTimeoutMs = deps?.timeoutMs ?? FABI_BACKEND_TIMEOUT_MS;

    let lastErr: unknown = null;
    let responseText = '';
    let usedModel = '';

    for (const modelName of candidateModels) {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        // gemini-helium: thinking_level 'medium' para coherencia contextual profunda (sin temperature/top_p)
        // gemini-3.5-flash-lite: thinking_level 'minimal' como respaldo rápido
        const thinkingLevel = modelName === FABI_PRIMARY_MODEL ? 'medium' : 'minimal';
        const interactionPromise = ai.interactions.create({
          model: modelName,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: thinkingLevel,
          },
          store: false,
        });

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('GEMINI_API_TIMEOUT')), effectiveTimeoutMs);
        });

        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        responseText = (interaction?.output_text || '').trim();
        if (responseText) {
          usedModel = modelName;
          lastErr = null;
          break;
        }
      } catch (err: any) {
        lastErr = err;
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
    };
  } catch (error: any) {
    if (
      error?.status === 429 ||
      error?.message?.includes('429') ||
      error?.message?.includes('RESOURCE_EXHAUSTED')
    ) {
      quotaExceededUntil = Date.now() + 15_000;
    }

    return {
      success: true,
      reply: runLocalFallback(true),
      mode: 'local_fallback',
      debugError: error?.message || String(error),
    };
  }
}
