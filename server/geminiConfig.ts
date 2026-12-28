/**
 * ============================================================================
 * PURO APURE ERP — CATÁLOGO DE MODELOS Y VALIDACIÓN DE CLAVES GEMINI (SERVIDOR)
 * ============================================================================
 * Fuentes oficiales verificadas el 2026-12-27:
 * - Modelos vigentes: https://ai.google.dev/gemini-api/docs/models
 * - Formatos de API key: https://ai.google.dev/gemini-api/docs/api-key
 * - Credenciales Google Cloud: https://cloud.google.com/docs/authentication/api-keys
 * ============================================================================
 */

export const FABI_PRIMARY_MODEL = 'gemini-3.5-flash-lite' as const;
export const FABI_BACKUP_MODEL = 'gemini-helium' as const;
/** Alias mantenido por compatibilidad con imports existentes; apunta al modelo interactivo principal. */
export const FABI_FAST_MODEL = FABI_PRIMARY_MODEL;

/** Timeouts acotados por intento en servidor (12–15 s) para evitar bloqueos de Cloud Run / cliente. */
export const FABI_PRIMARY_TIMEOUT_MS = 15_000;
export const FABI_BACKUP_TIMEOUT_MS = 13_000;
export const FABI_DIAGNOSTIC_TIMEOUT_MS = 12_000;
export const FABI_BACKEND_TIMEOUT_MS = FABI_PRIMARY_TIMEOUT_MS;
export const FABI_FRONTEND_TIMEOUT_MS = 35_000;

export type FabiVerifiedModelId = typeof FABI_PRIMARY_MODEL | typeof FABI_BACKUP_MODEL;

export interface FabiModelMetadata {
  id: FabiVerifiedModelId;
  tier: 'free_verified';
  role: 'primary_interactive' | 'analytical_backup';
  status: 'active';
  thinkingLevel: 'medium' | 'low' | 'minimal';
  timeoutMs: number;
  sourceUrl: string;
  verifiedDate: string;
  notes: string;
}

export const FABI_MODEL_CATALOG_METADATA: readonly FabiModelMetadata[] = [
  {
    id: FABI_PRIMARY_MODEL,
    tier: 'free_verified',
    role: 'primary_interactive',
    status: 'active',
    thinkingLevel: 'low',
    timeoutMs: FABI_PRIMARY_TIMEOUT_MS,
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-27',
    notes:
      'Modelo interactivo principal de nivel gratuito: baja latencia (~1-2 s) para respuestas contextuales, seguimiento multi-turno y lectura de cifras verificadas del ERP.',
  },
  {
    id: FABI_BACKUP_MODEL,
    tier: 'free_verified',
    role: 'analytical_backup',
    status: 'active',
    thinkingLevel: 'minimal',
    timeoutMs: FABI_BACKUP_TIMEOUT_MS,
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-27',
    notes:
      'Modelo analítico de respaldo automático de nivel gratuito con thinking_level minimal y timeout acotado (13 s) para evitar bloqueos de >60 s ante indisponibilidad del modelo principal.',
  },
] as const;

export type GeminiApiKeyFormat =
  | 'aizasy'
  | 'aq'
  | 'aistudio_proxy'
  | 'missing'
  | 'invalid';

/**
 * Clasifica el formato de GEMINI_API_KEY sin exponer jamás su valor:
 * - 'aizasy': clave estándar Google AI Studio / Cloud (prefijo "AIzaSy", >= 35 chars)
 * - 'aq': clave moderna Google AI Studio / Cloud Authorization Key (prefijo "AQ.", >= 30 chars)
 * - 'aistudio_proxy': token centinela inyectado por el proxy administrado de AI Studio / Cloud Run
 *   (formato "__[A-Z0-9_]{16,}__", sustituido en tránsito por HTTPS_PROXY)
 */
export function classifyGeminiApiKeyFormat(rawKey?: string): GeminiApiKeyFormat {
  const key = (rawKey || '').trim();
  if (!key) return 'missing';
  if (key.startsWith('AIzaSy') && key.length >= 35) return 'aizasy';
  if (key.startsWith('AQ.') && key.length >= 30) return 'aq';
  if (/^__[A-Z0-9_]{16,}__$/.test(key)) return 'aistudio_proxy';
  return 'invalid';
}

/**
 * Valida si la clave de servidor GEMINI_API_KEY tiene un formato oficial o
 * centinela de proxy administrado de AI Studio válido.
 */
export function isValidGeminiApiKey(rawKey?: string): boolean {
  const fmt = classifyGeminiApiKeyFormat(rawKey);
  return fmt === 'aizasy' || fmt === 'aq' || fmt === 'aistudio_proxy';
}

/**
 * Modelos vigentes y verificados de nivel gratuito para el Asistente Fabi.
 * Excluye modelos retirados/deprecados (gemini-1.5-*, gemini-2.0-*, gemini-2.5-pro, gemini-2.5-flash)
 * y cualquier identificador no verificado en documentación oficial.
 */
export const FABI_CANDIDATE_MODELS: readonly FabiVerifiedModelId[] = [
  FABI_PRIMARY_MODEL,
  FABI_BACKUP_MODEL,
] as const;

/**
 * Prioriza disponibilidad interactiva y baja latencia en producción:
 * SIEMPRE intenta primero gemini-3.5-flash-lite (principal interactivo, timeout 15 s)
 * y reserva gemini-helium estrictamente como respaldo analítico (timeout acotado 13 s).
 */
export function selectFabiModelsForQuery(_userMessage?: string): FabiVerifiedModelId[] {
  return [FABI_PRIMARY_MODEL, FABI_BACKUP_MODEL];
}

/**
 * Modelos vigentes y verificados con soporte multimodal para lectura OCR de comprobantes.
 */
export const OCR_VISION_CANDIDATE_MODELS: readonly FabiVerifiedModelId[] = [
  FABI_PRIMARY_MODEL,
  FABI_BACKUP_MODEL,
] as const;

export const GEMINI_HTTP_OPTIONS = {
  headers: { 'User-Agent': 'aistudio-build' },
} as const;
