/**
 * Servicio de Verificación de PIN Administrativo en Servidor (scrypt salado + fail-closed)
 *
 * Reglas de seguridad:
 * - Jamás guarda PINes en texto plano ni hashes en el código fuente.
 * - Acepta PINes numéricos de 4 a 8 dígitos (^\d{4,8}$).
 * - Verifica exclusivamente contra la variable de entorno ADMIN_PIN_HASH
 *   en formato: scrypt$<salt_hex>$<derived_key_hex> (N=16384, r=8, p=1, keylen=64).
 * - Comportamiento fail-closed: si ADMIN_PIN_HASH no está definido o es inválido,
 *   rechaza todas las autorizaciones con HTTP 503.
 * - Comparación en tiempo constante con crypto.timingSafeEqual y límite de intentos por actor.
 */

import crypto from 'crypto';

export const ADMIN_PIN_REGEX = /^\d{4,8}$/;
const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutos
const MAX_FAILED_ATTEMPTS = 5;

interface RateEntry {
  failedCount: number;
  windowStart: number;
}

const failedAttemptsByActor = new Map<string, RateEntry>();

export interface VerifyAdminPinResult {
  success: boolean;
  authorized: boolean;
  status: number;
  code:
    | 'AUTHORIZED'
    | 'ADMIN_PIN_NOT_CONFIGURED'
    | 'INVALID_PIN_FORMAT'
    | 'INVALID_PIN'
    | 'PIN_RATE_LIMITED';
  error?: string;
  retryAfterSeconds?: number;
}

export function isValidAdminPinFormat(rawPin: unknown): boolean {
  if (typeof rawPin !== 'string') return false;
  return ADMIN_PIN_REGEX.test(rawPin.trim());
}

/**
 * Genera un hash scrypt salado para configurar la variable de entorno ADMIN_PIN_HASH.
 * Formato resultante: scrypt$<32-hex-salt>$<128-hex-derived-key>
 */
export function hashAdminPinScrypt(pin: string, customSaltHex?: string): string {
  const clean = typeof pin === 'string' ? pin.trim() : '';
  if (!ADMIN_PIN_REGEX.test(clean)) {
    throw new Error('INVALID_PIN_FORMAT: El PIN administrativo debe tener entre 4 y 8 dígitos numéricos.');
  }
  const saltHex = customSaltHex && /^[0-9a-f]{32,}$/i.test(customSaltHex)
    ? customSaltHex.toLowerCase()
    : crypto.randomBytes(16).toString('hex');

  const derived = crypto.scryptSync(clean, Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export function parseAdminPinHash(rawHash: string | undefined): {
  valid: boolean;
  salt?: Buffer;
  expectedKey?: Buffer;
} {
  if (!rawHash || typeof rawHash !== 'string') {
    return { valid: false };
  }
  const parts = rawHash.trim().split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return { valid: false };
  }
  const [, saltHex, keyHex] = parts;
  if (!/^[0-9a-f]{32,128}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(keyHex)) {
    return { valid: false };
  }
  return {
    valid: true,
    salt: Buffer.from(saltHex, 'hex'),
    expectedKey: Buffer.from(keyHex, 'hex'),
  };
}

/**
 * Verificación criptográfica pura contra un hash scrypt salado.
 * Siempre retorna false si el hash está vacío o mal formado (fail-closed).
 */
export function verifyAdminPinAgainstHash(pin: string, configuredHash: string | undefined): boolean {
  const clean = typeof pin === 'string' ? pin.trim() : '';
  if (!ADMIN_PIN_REGEX.test(clean)) {
    return false;
  }
  const parsed = parseAdminPinHash(configuredHash);
  if (!parsed.valid || !parsed.salt || !parsed.expectedKey) {
    return false;
  }
  const derived = crypto.scryptSync(clean, parsed.salt, parsed.expectedKey.length, SCRYPT_PARAMS);
  if (derived.length !== parsed.expectedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, parsed.expectedKey);
}

/**
 * Verificación de PIN administrativo con fail-closed y límite de intentos por usuario.
 */
export function verifyAdminPinForActor(
  actorKey: string,
  rawPin: unknown,
  overrideHash?: string
): VerifyAdminPinResult {
  const configuredHash = overrideHash !== undefined ? overrideHash : process.env.ADMIN_PIN_HASH;
  const parsedHash = parseAdminPinHash(configuredHash);

  if (!parsedHash.valid) {
    return {
      success: false,
      authorized: false,
      status: 503,
      code: 'ADMIN_PIN_NOT_CONFIGURED',
      error:
        'PIN administrativo no configurado en el servidor (ADMIN_PIN_HASH ausente o inválido). Las operaciones protegidas permanecen bloqueadas por seguridad.',
    };
  }

  const normalizedActor = (actorKey || 'anonymous').trim().toLowerCase();
  const now = Date.now();
  const existing = failedAttemptsByActor.get(normalizedActor);
  if (existing) {
    if (now - existing.windowStart > RATE_WINDOW_MS) {
      failedAttemptsByActor.delete(normalizedActor);
    } else if (existing.failedCount >= MAX_FAILED_ATTEMPTS) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((RATE_WINDOW_MS - (now - existing.windowStart)) / 1000)
      );
      return {
        success: false,
        authorized: false,
        status: 429,
        code: 'PIN_RATE_LIMITED',
        retryAfterSeconds,
        error: `Demasiados intentos fallidos de PIN. Intente nuevamente en ${Math.ceil(retryAfterSeconds / 60)} minuto(s).`,
      };
    }
  }

  const cleanPin = typeof rawPin === 'string' ? rawPin.trim() : '';
  if (!ADMIN_PIN_REGEX.test(cleanPin)) {
    return {
      success: false,
      authorized: false,
      status: 400,
      code: 'INVALID_PIN_FORMAT',
      error: 'El PIN administrativo debe contener únicamente entre 4 y 8 dígitos numéricos.',
    };
  }

  const matched = verifyAdminPinAgainstHash(cleanPin, configuredHash);
  if (!matched) {
    const current = failedAttemptsByActor.get(normalizedActor);
    if (!current || now - current.windowStart > RATE_WINDOW_MS) {
      failedAttemptsByActor.set(normalizedActor, { failedCount: 1, windowStart: now });
    } else {
      current.failedCount += 1;
    }
    return {
      success: false,
      authorized: false,
      status: 401,
      code: 'INVALID_PIN',
      error: 'PIN administrativo incorrecto. Operación no autorizada.',
    };
  }

  failedAttemptsByActor.delete(normalizedActor);
  return {
    success: true,
    authorized: true,
    status: 200,
    code: 'AUTHORIZED',
  };
}

export function clearAdminPinRateLimitForTest(): void {
  failedAttemptsByActor.clear();
}
