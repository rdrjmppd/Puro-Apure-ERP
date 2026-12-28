import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import admin, { hasAdminCredentials, resolveFirestoreDatabaseId } from './firebaseAdmin';

function loadFirebaseAppletProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed?.projectId === 'string' ? parsed.projectId : '';
  } catch {
    return '';
  }
}

const FIREBASE_APPLET_PROJECT_ID = loadFirebaseAppletProjectId();
const VALID_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

async function fetchUserRoleViaFirestoreRest(uid: string, bearerToken: string): Promise<AppRole | null> {
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    FIREBASE_APPLET_PROJECT_ID;
  if (!projectId || !VALID_UID_PATTERN.test(uid)) {
    return null;
  }
  const dbId = resolveFirestoreDatabaseId();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}`;

  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    const docData = (await resp.json()) as { fields?: { role?: { stringValue?: string } } };
    const dbRole = String(docData?.fields?.role?.stringValue || '').toUpperCase();
    if (dbRole === 'SUPERADMIN' || dbRole === 'ADMIN' || dbRole === 'VENDEDOR' || dbRole === 'OBRERO') {
      return dbRole;
    }
  } catch {
    // Mantiene el rol mínimo determinado por el token
  }
  return null;
}

export type AppRole = 'SUPERADMIN' | 'ADMIN' | 'VENDEDOR' | 'OBRERO' | 'USUARIO';

export interface AuthVerificationResult {
  authorized: boolean;
  status: number;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  role?: AppRole;
  error?: string;
}

const ROOT_SUPERADMIN_EMAIL = 'rdrj.mppd@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

function base64UrlDecodeToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!resp.ok) {
    throw new Error(`No se pudieron obtener certificados públicos de Firebase (${resp.status})`);
  }
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const ttlMs = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) * 1000 : 300_000;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = Date.now() + ttlMs;
  return cachedCerts;
}

function resolveRoleFromClaims(decoded: Record<string, any>): AppRole {
  const email = String(decoded.email || '').toLowerCase();
  const emailVerified = decoded.email_verified === true;
  const claimRole = String(decoded.role || '').toUpperCase();

  if (
    (email === ROOT_SUPERADMIN_EMAIL && emailVerified) ||
    claimRole === 'SUPERADMIN' ||
    decoded.isSuperAdmin === true
  ) {
    return 'SUPERADMIN';
  }
  if (claimRole === 'ADMIN' || decoded.isAdmin === true) {
    return 'ADMIN';
  }
  if (claimRole === 'VENDEDOR' || decoded.isVendedor === true) {
    return 'VENDEDOR';
  }
  if (claimRole === 'OBRERO' || decoded.isObrero === true) {
    return 'OBRERO';
  }
  return 'USUARIO';
}

async function verifyJwtWithPublicCerts(token: string): Promise<Record<string, any>> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Formato JWT inválido');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecodeToBuffer(headerB64).toString('utf8'));
  const payload = JSON.parse(base64UrlDecodeToBuffer(payloadB64).toString('utf8'));

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritmo o kid JWT inválido');
  }

  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    FIREBASE_APPLET_PROJECT_ID ||
    '';

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Token sin identificador sub');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expirado');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token con iat inválido');
  }
  if (projectId) {
    if (payload.aud !== projectId) {
      throw new Error('Audiencia de token no coincide con el proyecto');
    }
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
      throw new Error('Emisor de token inválido');
    }
  }

  const certs = await getGoogleSecureTokenCerts();
  const pem = certs[header.kid];
  if (!pem) {
    throw new Error('Certificado público no encontrado para kid');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = base64UrlDecodeToBuffer(sigB64);
  if (!verifier.verify(pem, signature)) {
    throw new Error('Firma criptográfica JWT inválida');
  }

  return { ...payload, uid: payload.user_id || payload.sub };
}

/**
 * Verifica criptográficamente un Firebase ID Token en cabecera Authorization: Bearer <token>.
 * NUNCA permite bypass cuando faltan credenciales Admin SDK; siempre exige token válido.
 */
export async function verifyFirebaseBearerToken(
  authHeader?: string
): Promise<AuthVerificationResult> {
  const match = /^Bearer\s+(.+)$/i.exec(authHeader || '');
  if (!match || !match[1].trim()) {
    return {
      authorized: false,
      status: 401,
      error: 'AUTENTICACION_REQUERIDA: Token Bearer de Firebase obligatorio.',
    };
  }

  const token = match[1].trim();
  let decoded: Record<string, any>;

  try {
    if (hasAdminCredentials) {
      try {
        decoded = (await admin.auth().verifyIdToken(token)) as Record<string, any>;
      } catch (adminErr: any) {
        const code = String(adminErr?.code || '');
        const msg = String(adminErr?.message || '');
        const isDefinitiveTokenRejection =
          code === 'auth/id-token-expired' ||
          code === 'auth/id-token-revoked' ||
          code === 'auth/argument-error' ||
          msg.includes('expired') ||
          msg.includes('revoked');
        if (isDefinitiveTokenRejection) {
          throw adminErr;
        }
        // Fallback criptográfico equivalente (RS256 + x509 Google + exp/aud/iss) si ADC/Admin SDK falla por IAM/metadatos
        decoded = await verifyJwtWithPublicCerts(token);
      }
    } else {
      decoded = await verifyJwtWithPublicCerts(token);
    }
  } catch (err: any) {
    return {
      authorized: false,
      status: 401,
      error: `TOKEN_INVALIDO: ${err?.message || 'No se pudo verificar el token.'}`,
    };
  }

  let role = resolveRoleFromClaims(decoded);
  const uid = String(decoded.uid || decoded.sub || '');

  // Enriquecer rol desde Firestore /users/{uid} (Admin SDK o REST autenticado con el propio token verificado)
  if (role === 'USUARIO' && uid) {
    let resolvedFromAdmin = false;
    if (hasAdminCredentials) {
      try {
        const profileSnap = await admin.firestore().collection('users').doc(uid).get();
        resolvedFromAdmin = true;
        if (profileSnap.exists) {
          const dbRole = String(profileSnap.data()?.role || '').toUpperCase();
          if (dbRole === 'SUPERADMIN' || dbRole === 'ADMIN' || dbRole === 'VENDEDOR' || dbRole === 'OBRERO') {
            role = dbRole;
          }
        }
      } catch {
        // Admin SDK sin permisos IAM aún: consultar /users/{uid} bajo firestore.rules con el ID Token verificado
      }
    }
    if (!resolvedFromAdmin) {
      const restRole = await fetchUserRoleViaFirestoreRest(uid, token);
      if (restRole) {
        role = restRole;
      }
    }
  }

  return {
    authorized: true,
    status: 200,
    uid,
    email: String(decoded.email || '').toLowerCase(),
    emailVerified: decoded.email_verified === true,
    role,
  };
}

/**
 * Verifica autenticación y exige que el rol del usuario esté dentro de allowedRoles.
 * Retorna 401 si no hay token válido y 403 si el rol no está autorizado.
 */
export async function verifyRoleAuthorization(
  authHeader: string | undefined,
  allowedRoles: readonly AppRole[]
): Promise<AuthVerificationResult> {
  const authResult = await verifyFirebaseBearerToken(authHeader);
  if (!authResult.authorized) {
    return authResult;
  }
  if (!authResult.role || !allowedRoles.includes(authResult.role)) {
    return {
      authorized: false,
      status: 403,
      uid: authResult.uid,
      email: authResult.email,
      role: authResult.role,
      error: `ACCESO_DENEGADO: Rol ${authResult.role || 'DESCONOCIDO'} no autorizado para este recurso.`,
    };
  }
  return authResult;
}

const VALID_HOST_PATTERN = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

function extractSafeOrigin(rawUrl?: string): string | null {
  const value = (rawUrl || '').trim();
  if (!value || value === '*') return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignorar entradas malformadas
  }
  return null;
}

function addHostOrigins(allowed: Set<string>, rawHost?: string): void {
  if (!rawHost) return;
  const firstHost = rawHost.split(',')[0].trim();
  if (!firstHost || !VALID_HOST_PATTERN.test(firstHost)) return;
  allowed.add(`https://${firstHost}`);
  allowed.add(`http://${firstHost}`);
}

/**
 * Resuelve la lista de orígenes permitidos para CORS estricto (NUNCA '*').
 * Incluye localhost, Host, X-Forwarded-Host (detrás de proxy inverso), APP_URL,
 * SHARED_APP_URL y ALLOWED_ORIGINS validados estrictamente por formato.
 */
export function resolveAllowedOrigins(
  hostHeader?: string,
  forwardedHostHeader?: string
): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  addHostOrigins(allowed, hostHeader);
  addHostOrigins(allowed, forwardedHostHeader);

  for (const runtimeUrl of [process.env.APP_URL, process.env.SHARED_APP_URL]) {
    const origin = extractSafeOrigin(runtimeUrl);
    if (origin) {
      allowed.add(origin);
    }
  }

  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const o of envOrigins) {
    const origin = extractSafeOrigin(o);
    if (origin) {
      allowed.add(origin);
    }
  }

  return allowed;
}

/**
 * Aplica cabeceras CORS estrictas sin comodín '*'.
 * Retorna true si el origen es permitido (o petición same-origin sin cabecera Origin).
 */
export function applyStrictCors(
  req: Pick<IncomingMessage, 'headers' | 'method'>,
  res: Pick<ServerResponse, 'setHeader'>
): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : Array.isArray(req.headers['x-forwarded-host'])
      ? req.headers['x-forwarded-host'][0]
      : undefined;
  const allowed = resolveAllowedOrigins(host, forwardedHost);

  res.setHeader('Vary', 'Origin');

  if (!origin) {
    return true;
  }

  if (allowed.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    return true;
  }

  return false;
}
