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

export const FABI_PRIMARY_MODEL = 'gemini-helium' as const;
export const FABI_FAST_MODEL = 'gemini-3.5-flash-lite' as const;

export const FABI_BACKEND_TIMEOUT_MS = 45_000;
export const FABI_FRONTEND_TIMEOUT_MS = 55_000;

export type FabiVerifiedModelId = typeof FABI_PRIMARY_MODEL | typeof FABI_FAST_MODEL;

export interface FabiModelMetadata {
  id: FabiVerifiedModelId;
  tier: 'free_verified';
  role: 'primary' | 'fast_backup';
  status: 'active';
  thinkingLevel: 'medium' | 'low' | 'minimal';
  sourceUrl: string;
  verifiedDate: string;
  notes: string;
}

export const FABI_MODEL_CATALOG_METADATA: readonly FabiModelMetadata[] = [
  {
    id: FABI_PRIMARY_MODEL,
    tier: 'free_verified',
    role: 'primary',
    status: 'active',
    thinkingLevel: 'medium',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-27',
    notes:
      'Modelo principal activo de nivel gratuito (ventana 1M tokens) para respuestas contextuales, seguimiento multi-turno y análisis preciso con datos reales del ERP.',
  },
  {
    id: FABI_FAST_MODEL,
    tier: 'free_verified',
    role: 'fast_backup',
    status: 'active',
    thinkingLevel: 'minimal',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-27',
    notes:
      'Modelo rápido de respaldo automático de nivel gratuito ante indisponibilidad o cuota del modelo principal.',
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
  FABI_FAST_MODEL,
] as const;

/**
 * Prioriza coherencia y lectura contextual sobre velocidad:
 * SIEMPRE intenta primero gemini-helium (principal) y deja gemini-3.5-flash-lite
 * estrictamente como respaldo automático.
 */
export function selectFabiModelsForQuery(_userMessage?: string): FabiVerifiedModelId[] {
  return [FABI_PRIMARY_MODEL, FABI_FAST_MODEL];
}

/**
 * Modelos vigentes y verificados con soporte multimodal para lectura OCR de comprobantes.
 */
export const OCR_VISION_CANDIDATE_MODELS: readonly FabiVerifiedModelId[] = [
  FABI_PRIMARY_MODEL,
  FABI_FAST_MODEL,
] as const;

export const GEMINI_HTTP_OPTIONS = {
  headers: { 'User-Agent': 'aistudio-build' },
} as const;
