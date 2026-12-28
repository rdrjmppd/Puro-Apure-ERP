/**
 * Utility: sanitizeFirestorePayload
 * Puro Apure ERP — Blindaje DevSecOps contra valores 'undefined', 'NaN' e 'Infinity' en Cloud Firestore e IndexedDB.
 * Cumple con el estándar de Firebase SDK Web:
 * Prohibido enviar propiedades con valor 'undefined' (causa runtime exception invalid-argument en setDoc, updateDoc, writeBatch).
 */

export function sanitizeFirestorePayload<T = any>(data: T): T {
  if (data === null || data === undefined) {
    return data;
  }

  // Si es un número NaN o no finito, normalizarlo determinísticamente a 0
  if (typeof data === 'number') {
    return (!Number.isFinite(data) ? 0 : data) as unknown as T;
  }

  // Preservar primitivos inalterados
  if (typeof data !== 'object') {
    return data;
  }

  // Preservar instancias de Date
  if (data instanceof Date) {
    return data;
  }

  // Preservar FieldValues de Firestore (tienen métodos internos como isEqual o _methodName)
  if (
    typeof (data as any).isEqual === 'function' ||
    (data as any)._methodName ||
    (data as any).constructor?.name === 'FieldValue' ||
    (data as any).constructor?.name === 'ServerTimestampTransform'
  ) {
    return data;
  }

  // Manejar Arrays recursivamente
  if (Array.isArray(data)) {
    return data
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestorePayload(item)) as unknown as T;
  }

  // Manejar Objetos planos recursivamente eliminando claves con valor undefined
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val === undefined) {
      continue;
    }
    if (typeof val === 'number' && !Number.isFinite(val)) {
      cleaned[key] = 0;
      continue;
    }
    cleaned[key] = sanitizeFirestorePayload(val);
  }

  return cleaned as T;
}

const NON_RETRYABLE_FIRESTORE_CODES = new Set([
  'invalid-argument',
  'permission-denied',
  'unauthenticated',
  'failed-precondition',
  'out-of-range',
  'already-exists',
  'not-found',
  'unimplemented',
  'data-loss',
]);

function extractErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const raw = (err as any).code;
  if (typeof raw !== 'string') return '';
  return raw.toLowerCase().replace(/^firestore\//, '').trim();
}

function extractErrorMessage(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'object' && typeof (err as any).message === 'string') {
    return (err as any).message;
  }
  return String(err);
}

/**
 * Determina si un error de Firestore es de permisos (permission-denied).
 */
export function isFirestorePermissionError(err: unknown): boolean {
  const code = extractErrorCode(err);
  if (code === 'permission-denied') return true;
  const msg = extractErrorMessage(err).toLowerCase();
  return (
    msg.includes('permission-denied') ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

/**
 * Determina si un error de Firestore es determinista / no reintentable
 * (p. ej. invalid-argument, permission-denied, unauthenticated, failed-precondition).
 * Estos errores NUNCA deben encolarse en offlineSyncEngine ni reportarse como guardado exitoso.
 */
export function isNonRetryableFirestoreError(err: unknown): boolean {
  if (!err) return false;
  const code = extractErrorCode(err);
  if (NON_RETRYABLE_FIRESTORE_CODES.has(code)) {
    return true;
  }
  const msg = extractErrorMessage(err).toLowerCase();
  return (
    msg.includes('unsupported field value') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission-denied') ||
    msg.includes('permission_denied') ||
    msg.includes('invalid-argument') ||
    msg.includes('called with invalid data') ||
    msg.includes('unauthenticated') ||
    msg.includes('failed-precondition')
  );
}

/**
 * Genera un mensaje visible claro en español cuando falla una escritura en Firestore.
 */
export function formatFirestoreWriteError(err: unknown, contextLabel = 'el registro'): string {
  const code = extractErrorCode(err);
  const rawMessage = extractErrorMessage(err).trim();

  if (isFirestorePermissionError(err)) {
    return `Permiso denegado en Firestore al guardar ${contextLabel} (permission-denied). Verifique su rol o las reglas de seguridad publicadas.`;
  }

  if (
    code === 'invalid-argument' ||
    rawMessage.toLowerCase().includes('unsupported field value') ||
    rawMessage.toLowerCase().includes('called with invalid data')
  ) {
    return `Datos inválidos rechazados por Firestore al guardar ${contextLabel}: ${rawMessage || 'invalid-argument'}`;
  }

  if (code === 'unauthenticated' || rawMessage.toLowerCase().includes('unauthenticated')) {
    return `Sesión no autenticada al guardar ${contextLabel}. Inicie sesión nuevamente e inténtelo otra vez.`;
  }

  return rawMessage || `No se pudo guardar ${contextLabel} en la base de datos.`;
}

export default sanitizeFirestorePayload;

