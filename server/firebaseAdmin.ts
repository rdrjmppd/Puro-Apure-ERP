/**
 * Backend Core: Firebase Admin SDK Initializer
 * Proporciona autoridad administrativa Root para Firebase Authentication y Cloud Firestore en el servidor.
 */

import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import fs from 'fs';
import path from 'path';

/**
 * Evita que un valor inválido en GOOGLE_APPLICATION_CREDENTIALS (por ejemplo JSON crudo
 * pegado como secreto en lugar de una ruta de archivo existente) haga caer el servidor
 * o filtre el contenido de la variable en una traza de error de google-auth-library.
 */
export function sanitizeGoogleApplicationCredentialsEnv(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const rawGac = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (!rawGac) {
    return false;
  }

  let isValidExistingFile = false;
  try {
    isValidExistingFile =
      !rawGac.startsWith('{') &&
      fs.existsSync(rawGac) &&
      fs.statSync(rawGac).isFile();
  } catch {
    isValidExistingFile = false;
  }

  if (!isValidExistingFile) {
    delete env.GOOGLE_APPLICATION_CREDENTIALS;
    console.warn(
      '[Firebase Admin] GOOGLE_APPLICATION_CREDENTIALS no apunta a un archivo válido; usando Application Default Credentials (ADC) del entorno.'
    );
    return true;
  }

  return false;
}

sanitizeGoogleApplicationCredentialsEnv();

let configJson: { projectId?: string; firestoreDatabaseId?: string } | null = null;
try {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    configJson = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  }
} catch {}

const targetProjectId =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
  configJson?.projectId ||
  'puro-apure-erp';

/**
 * Resuelve el ID de base de datos Firestore con la misma precedencia que el frontend
 * (NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID primero) y unificado en '(default)' (Opción A),
 * evitando split-brain con la base nombrada sin uso en firebase-applet-config.json.
 */
export function resolveFirestoreDatabaseId(
  env: NodeJS.ProcessEnv = process.env
): string {
  const envDbId = env.NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID?.trim();
  if (envDbId) {
    return envDbId;
  }
  return '(default)';
}

// Enruta la cuota de Identity Toolkit / Firebase Admin hacia el proyecto Firebase objetivo (puro-apure-erp)
// en lugar del proyecto anfitrión del entorno de ejecución.
if (!process.env.GOOGLE_CLOUD_QUOTA_PROJECT && targetProjectId) {
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = targetProjectId;
}

// Application Default Credentials (ADC) provistas por el runtime sin archivos de clave privada
export const hasAdminCredentials = true;

export function isPermissionDeniedError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown; errorInfo?: { code?: string; message?: string } } | null;
  const code = String(e?.code ?? e?.errorInfo?.code ?? '');
  const msg = String(e?.message ?? e?.errorInfo?.message ?? err ?? '');
  return (
    code === '7' ||
    code === 'PERMISSION_DENIED' ||
    code === 'auth/insufficient-permission' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('USER_PROJECT_DENIED') ||
    msg.includes('insufficient permissions') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('insufficient-permission') ||
    msg.includes('Caller does not have required permission') ||
    msg.includes('serviceUsageConsumer') ||
    msg.includes('iam-admin/iam') ||
    msg.includes('identitytoolkit.googleapis.com/overview')
  );
}

export const adminApp =
  getApps().length > 0
    ? getApp()
    : initializeApp({
        projectId: targetProjectId,
      });

export const adminAuth = getAuth(adminApp);

export const targetFirestoreDatabaseId = resolveFirestoreDatabaseId();

export const adminDb =
  targetFirestoreDatabaseId && targetFirestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, targetFirestoreDatabaseId)
    : getFirestore(adminApp);

// Configuración DevSecOps: ignorar propiedades undefined en escrituras del servidor
adminDb.settings({ ignoreUndefinedProperties: true });

export { FieldValue };

// Fachada administrativa universal para endpoints y handlers del servidor
export const admin = {
  app: adminApp,
  auth: () => adminAuth,
  firestore: Object.assign(
    () => adminDb,
    { FieldValue }
  ),
};

export default admin;
