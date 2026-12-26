/**
 * ============================================================================
 * PURO APURE ERP — BACKEND PROXY: askGeminiAssistant (Asistente Fabi)
 * ============================================================================
 * Canal seguro hacia Google GenAI (@google/genai Interactions API).
 * - Clave GEMINI_API_KEY exclusivamente en servidor (acepta AIzaSy y AQ.).
 * - Sanitización obligatoria en servidor del contexto vivo según rol del JWT.
 * - Guardas deterministas de seguridad, privacidad, RBAC y funciones inexistentes
 *   antes de invocar la API externa.
 * - Enrutamiento entre modelos verificados gratuitos (gemini-helium / gemini-3.5-flash-lite)
 *   con circuit breaker ante 429 y respaldo automático al Vault local de 10 módulos.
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
  FABI_PRIMARY_MODEL,
  GEMINI_HTTP_OPTIONS,
  isValidGeminiApiKey,
  selectFabiModelsForQuery,
} from './geminiConfig';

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

export { OUT_OF_SCOPE_CANONICAL_REPLY, SECURITY_CANONICAL_REPLY };

/**
 * Rate Limiter en memoria: Ventana deslizante por usuario/rol para proteger cuotas
 */
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 6;

// Circuit Breaker: Si la API de Gemini agota cuotas (429/RESOURCE_EXHAUSTED), conmutar temporalmente al Vault local
let quotaExceededUntil = 0;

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

function buildConversationInput(
  cleanMessage: string,
  chatHistory: ChatHistoryItem[]
): string {
  const recentHistory = chatHistory
    .slice(-6)
    .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0);

  if (recentHistory.length === 0) {
    return cleanMessage;
  }

  const transcript = recentHistory
    .map((h) => `${h.role === 'user' ? 'Usuario' : 'Fabi'}: ${h.text.trim().slice(0, 600)}`)
    .join('\n');

  return `Conversación reciente:\n${transcript}\n\nPregunta actual del usuario:\n${cleanMessage}`;
}

/**
 * Manejador principal del asistente Fabi en servidor
 */
export async function askGeminiAssistantHandler(
  payload: AskGeminiAssistantRequest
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

  const runLocalFallback = (offlineLimited: boolean) =>
    queryFabiKnowledgeMatrix(cleanMessage, safeRole, currentModule, pantallaActual, {
      userContext,
      screenContext,
      liveContext: safeLive,
      offlineLimited,
    });

  // 1. Guardas deterministas ANTES de invocar Gemini (cero fugas por prompt injection, cross-user o rol)
  const boundaryCheck = evaluateFabiSafetyAndBoundary(cleanMessage, safeRole, currentModule, {
    userContext,
    screenContext,
    liveContext: safeLive,
  });
  if (boundaryCheck.blocked && boundaryCheck.reply) {
    return {
      success: true,
      reply: boundaryCheck.reply,
      mode: 'local_fallback',
    };
  }

  // 2. Comando de autodiagnóstico o ping interno (resuelto en local sin consumir cuota)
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
  if (!isValidGeminiApiKey(apiKey)) {
    return {
      success: true,
      reply: runLocalFallback(false),
      mode: 'local_fallback',
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: GEMINI_HTTP_OPTIONS,
    });

    const systemInstruction = buildFabiSystemPrompt(safeRole, currentModule, {
      userContext,
      screenContext,
      liveContext: safeLive,
    });

    const interactionInput = buildConversationInput(cleanMessage, chatHistory);
    const candidateModels = selectFabiModelsForQuery(cleanMessage);

    let lastErr: unknown = null;
    let responseText = '';
    let usedModel = '';

    for (const modelName of candidateModels) {
      try {
        const thinkingLevel = modelName === FABI_PRIMARY_MODEL ? 'low' : 'minimal';
        const interactionPromise = ai.interactions.create({
          model: modelName,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: thinkingLevel,
            max_output_tokens: 1536,
          },
          store: false,
        });

        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('GEMINI_API_TIMEOUT')), 10_000)
        );

        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        responseText = (interaction.output_text || '').trim();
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
          quotaExceededUntil = Date.now() + 15_000;
          break;
        }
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
