/**
 * ============================================================================
 * PURO APURE ERP — CATÁLOGO DE MODELOS Y VALIDACIÓN DE CLAVES GEMINI (SERVIDOR)
 * ============================================================================
 * Fuentes oficiales verificadas el 2026-12-25:
 * - Modelos vigentes: https://ai.google.dev/gemini-api/docs/models
 * - Formatos de API key: https://ai.google.dev/gemini-api/docs/api-key
 * - Credenciales Google Cloud: https://cloud.google.com/docs/authentication/api-keys
 * ============================================================================
 */

export const FABI_PRIMARY_MODEL = 'gemini-helium' as const;
export const FABI_FAST_MODEL = 'gemini-3.5-flash-lite' as const;

export type FabiVerifiedModelId = typeof FABI_PRIMARY_MODEL | typeof FABI_FAST_MODEL;

export interface FabiModelMetadata {
  id: FabiVerifiedModelId;
  tier: 'free_verified';
  role: 'primary' | 'fast_backup';
  status: 'active';
  thinkingLevel: 'low' | 'minimal';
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
    thinkingLevel: 'low',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-25',
    notes:
      'Modelo principal activo para diagnóstico de errores, respuestas personalizadas con contexto operativo vivo y consultas complejas.',
  },
  {
    id: FABI_FAST_MODEL,
    tier: 'free_verified',
    role: 'fast_backup',
    status: 'active',
    thinkingLevel: 'minimal',
    sourceUrl: 'https://ai.google.dev/gemini-api/docs/models',
    verifiedDate: '2026-12-25',
    notes:
      'Modelo rápido y económico para consultas breves, orientación directa y respaldo automático ante fallo o cuota del modelo principal.',
  },
] as const;

/**
 * Valida si la clave de servidor GEMINI_API_KEY tiene un formato oficial válido:
 * - Claves estándar Google AI Studio / Cloud: prefijo "AIzaSy" (>= 35 caracteres)
 *   Fuente: https://ai.google.dev/gemini-api/docs/api-key (verificado 2026-12-25)
 * - Claves modernas Google AI Studio / Cloud Authorization Keys: prefijo "AQ." (>= 30 caracteres)
 *   Fuente: https://cloud.google.com/docs/authentication/api-keys (verificado 2026-12-25)
 */
export function isValidGeminiApiKey(rawKey?: string): boolean {
  const key = (rawKey || '').trim();
  if (!key) return false;
  if (key.startsWith('AIzaSy') && key.length >= 35) return true;
  if (key.startsWith('AQ.') && key.length >= 30) return true;
  return false;
}

/**
 * Modelos vigentes y verificados de nivel gratuito para el Asistente Fabi.
 * Excluye modelos retirados/deprecados (gemini-1.5-*, gemini-2.0-*, gemini-2.5-flash)
 * y cualquier identificador no verificado en documentación oficial.
 */
export const FABI_CANDIDATE_MODELS: readonly FabiVerifiedModelId[] = [
  FABI_PRIMARY_MODEL,
  FABI_FAST_MODEL,
] as const;

/**
 * Selecciona el orden de modelos según la complejidad de la consulta:
 * - Consultas diagnósticas, de error, multi-paso o de análisis operativo -> primario primero, rápido como respaldo.
 * - Consultas cortas y directas -> rápido primero, primario como respaldo.
 */
export function selectFabiModelsForQuery(userMessage: string): FabiVerifiedModelId[] {
  const clean = (userMessage || '').toLowerCase().trim();
  const isComplexOrDiagnostic =
    clean.length >= 90 ||
    /\b(error|falla|por qu[eé]|problema|conflicto|no funciona|no carga|no lee|concili|ebitda|balance|merma|delta|compar|analiz|diagnost|factura|vencid|lote)\b/.test(
      clean
    );

  return isComplexOrDiagnostic
    ? [FABI_PRIMARY_MODEL, FABI_FAST_MODEL]
    : [FABI_FAST_MODEL, FABI_PRIMARY_MODEL];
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
