import crypto from 'crypto';
import zlib from 'zlib';

const MIN_SECRET_LENGTH = 16;

export interface EncryptedSessionPayload {
  iv: string;
  tag: string;
  encrypted: string;
}

/**
 * Deriva una clave AES-256 estrictamente desde process.env.WHATSAPP_SESSION_SECRET.
 * Sin la variable configurada (mínimo 16 caracteres), se niega a cifrar o descifrar sesiones
 * y nunca recurre a cadenas fijas embebidas en código.
 */
export function requireSessionEncryptionKey(
  rawSecret: string | undefined = process.env.WHATSAPP_SESSION_SECRET
): Buffer {
  const secret = (rawSecret || '').trim();
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      'WHATSAPP_SESSION_SECRET_MISSING: Configure WHATSAPP_SESSION_SECRET (>= 16 caracteres) en el servidor para cifrar o descifrar sesiones.'
    );
  }
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSessionData(
  text: string,
  rawSecret?: string
): EncryptedSessionPayload {
  const key = requireSessionEncryptionKey(rawSecret);
  const inputBuffer = zlib.gzipSync(Buffer.from(text, 'utf-8'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encryptedBuf = Buffer.concat([cipher.update(inputBuffer), cipher.final()]);
  const tag = cipher.getAuthTag().toString('hex');
  return {
    iv: iv.toString('hex'),
    tag,
    encrypted: encryptedBuf.toString('hex'),
  };
}

export function decryptSessionData(
  payload: EncryptedSessionPayload,
  rawSecret?: string
): string {
  const key = requireSessionEncryptionKey(rawSecret);
  const iv = Buffer.from(payload.iv, 'hex');
  const tag = Buffer.from(payload.tag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decryptedBuf = Buffer.concat([
    decipher.update(Buffer.from(payload.encrypted, 'hex')),
    decipher.final(),
  ]);
  if (decryptedBuf.length >= 2 && decryptedBuf[0] === 0x1f && decryptedBuf[1] === 0x8b) {
    return zlib.gunzipSync(decryptedBuf).toString('utf-8');
  }
  return decryptedBuf.toString('utf-8');
}
