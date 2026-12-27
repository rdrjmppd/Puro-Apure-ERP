/**
 * Política Compartida de Contraseñas Seguras (Cliente + Servidor)
 * Elimina por completo cualquier contraseña predeterminada en código.
 * Requisitos mínimos:
 * - Longitud mínima de 10 caracteres (máximo 128)
 * - Al menos 1 letra mayúscula (A-Z)
 * - Al menos 1 letra minúscula (a-z)
 * - Al menos 1 dígito numérico (0-9)
 * - Al menos 1 carácter especial (!@#$%^&*()-_=+[]{}.,?)
 * - Sin espacios en blanco
 */

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
  strengthScore: number; // 0..5
}

export function validateStrongPassword(rawPassword: unknown): PasswordValidationResult {
  const password = typeof rawPassword === 'string' ? rawPassword : '';
  const errors: string[] = [];

  if (!password) {
    return {
      valid: false,
      errors: ['La contraseña temporal es obligatoria. No existen contraseñas predeterminadas.'],
      strengthScore: 0,
    };
  }

  let score = 0;

  if (password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH) {
    score++;
  } else if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`Debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`);
  } else {
    errors.push(`No puede exceder ${PASSWORD_MAX_LENGTH} caracteres.`);
  }

  if (/\s/.test(password)) {
    errors.push('No debe contener espacios en blanco.');
  }

  if (/[A-Z]/.test(password)) {
    score++;
  } else {
    errors.push('Debe incluir al menos una letra mayúscula (A-Z).');
  }

  if (/[a-z]/.test(password)) {
    score++;
  } else {
    errors.push('Debe incluir al menos una letra minúscula (a-z).');
  }

  if (/[0-9]/.test(password)) {
    score++;
  } else {
    errors.push('Debe incluir al menos un número (0-9).');
  }

  if (/[^A-Za-z0-9\s]/.test(password)) {
    score++;
  } else {
    errors.push('Debe incluir al menos un símbolo especial (ej. !@#$%&*-_).');
  }

  return {
    valid: errors.length === 0,
    errors,
    strengthScore: score,
  };
}

const UPPERCASE_POOL = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWERCASE_POOL = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS_POOL = '23456789';
const SYMBOLS_POOL = '!@#$%&*-_=+?';
const ALL_POOLS = UPPERCASE_POOL + LOWERCASE_POOL + DIGITS_POOL + SYMBOLS_POOL;

function secureRandomIndex(maxExclusive: number): number {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('CSPRNG_UNAVAILABLE: No hay generador criptográfico disponible en este entorno.');
  }
  const maxUint32 = 0xffffffff;
  const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
  const buf = new Uint32Array(1);
  let value = 0;
  do {
    cryptoObj.getRandomValues(buf);
    value = buf[0];
  } while (value > limit);
  return value % maxExclusive;
}

function pickFrom(pool: string): string {
  return pool[secureRandomIndex(pool.length)];
}

/**
 * Genera una contraseña temporal aleatoria criptográficamente segura (CSPRNG)
 * para mostrarla una sola vez al SUPERADMIN y entregarla al usuario.
 */
export function generateSecureTemporaryPassword(length = 14): string {
  const targetLen = Math.max(PASSWORD_MIN_LENGTH + 2, Math.min(32, Math.floor(length)));
  const chars: string[] = [
    pickFrom(UPPERCASE_POOL),
    pickFrom(UPPERCASE_POOL),
    pickFrom(LOWERCASE_POOL),
    pickFrom(LOWERCASE_POOL),
    pickFrom(DIGITS_POOL),
    pickFrom(DIGITS_POOL),
    pickFrom(SYMBOLS_POOL),
    pickFrom(SYMBOLS_POOL),
  ];

  while (chars.length < targetLen) {
    chars.push(pickFrom(ALL_POOLS));
  }

  // Fisher-Yates shuffle usando CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomIndex(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}
