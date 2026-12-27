/**
 * Suite de Regresión Fase 0.2 — Reglas Firestore/Storage por Rol, AuthMiddleware y CORS Estricto
 * Verifica:
 * 1. Estructura y cláusulas de firestore.rules y storage.rules por perfil
 *    (SIN_SESION, USUARIO, OBRERO, ADMIN, SUPERADMIN).
 * 2. Presencia de audit_trail, email_verified == true, y cierre RBAC en batches,
 *    farm_controls, notification_queue, whatsapp_*, pagos_reportados_ocr y gastos_operativos.
 * 3. firebase.json incluye bloque storage -> storage.rules.
 * 4. server/authMiddleware.ts rechaza peticiones sin Bearer (401), tokens forjados (401),
 *    y CORS estricto bloquea orígenes no autorizados y jamás emite '*'.
 */

import fs from 'fs';
import path from 'path';
import {
  verifyFirebaseBearerToken,
  verifyRoleAuthorization,
  applyStrictCors,
} from '../server/authMiddleware';

let passed = 0;
let total = 0;

function assert(cond: boolean, title: string, details: string) {
  total++;
  if (cond) {
    passed++;
    console.log(`  ✓ PASS ${title}`);
    console.log(`    → ${details}`);
  } else {
    console.error(`  ✗ FAIL ${title}`);
    console.error(`    → ${details}`);
    throw new Error(`Fallo en regresión Fase 0.2: ${title}`);
  }
}

function extractMatchBlock(source: string, matchHeader: string): string {
  const idx = source.indexOf(matchHeader);
  if (idx === -1) return '';
  const openIdx = source.indexOf('{', idx + matchHeader.length);
  if (openIdx === -1) return '';
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(idx, i + 1);
    }
  }
  return '';
}

async function run() {
  console.log('===================================================================');
  console.log('  REGRESIÓN FASE 0.2 — REGLAS RBAC, AUTH BEARER Y CORS ESTRICTO    ');
  console.log('===================================================================');

  const fsRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const stRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
  const fbJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'));

  // 1. email_verified obligatorio en bypass de SUPERADMIN (Firestore + Storage)
  assert(
    fsRules.includes("request.auth.token.email == 'rdrj.mppd@gmail.com' && request.auth.token.email_verified == true"),
    'firestore.rules exige email_verified == true para el correo SUPERADMIN',
    'Previene escalación de privilegios por correo no verificado.'
  );
  assert(
    stRules.includes("request.auth.token.email == 'rdrj.mppd@gmail.com' && request.auth.token.email_verified == true"),
    'storage.rules exige email_verified == true para el correo SUPERADMIN',
    'Consistente con firestore.rules.'
  );

  // 2. audit_trail presente con permisos mínimos (ADMIN lee y crea; update/delete denegados)
  const auditBlock = extractMatchBlock(fsRules, 'match /audit_trail/{auditId}');
  assert(
    auditBlock.includes('allow read: if isAdmin();') &&
      auditBlock.includes('allow create: if isAdmin() && isValidId(auditId);') &&
      auditBlock.includes('allow update, delete: if false;'),
    'firestore.rules define audit_trail inmutable (read/create ADMIN, update/delete false)',
    'Conciliación atómica OCR desbloqueada sin permisos excesivos.'
  );

  // 3. Cierre RBAC por rol en colecciones críticas
  const usersBlock = extractMatchBlock(fsRules, 'match /users/{userId}');
  assert(
    usersBlock.includes('allow get: if isSignedIn()') &&
      usersBlock.includes('allow list: if isSignedIn() && isAdmin();') &&
      usersBlock.includes("incoming().role == 'USUARIO'") &&
      usersBlock.includes('allow delete: if isSignedIn() && isValidId(userId) && isSuperAdmin();'),
    'users: bloqueado a SIN_SESION, autoasignación restringida a USUARIO, list solo ADMIN',
    'Matriz RBAC users verificada.'
  );

  const batchesBlock = extractMatchBlock(fsRules, 'match /batches/{batchId}');
  assert(
    batchesBlock.includes('isObrero() &&') && batchesBlock.includes('affectedKeys().hasOnly'),
    'batches: update operativo exige isObrero() explícitamente (USUARIO bloqueado)',
    'Brecha de mutación por USUARIO cerrada.'
  );

  const farmControlsBlock = extractMatchBlock(fsRules, 'match /farm_controls/{controlId}');
  assert(
    farmControlsBlock.includes('allow read: if isAdmin() || isObrero();') &&
      farmControlsBlock.includes('allow create: if (isAdmin() || isObrero())') &&
      farmControlsBlock.includes('allow update: if isAdmin() || (isObrero()'),
    'farm_controls: restringido a OBRERO/ADMIN/SUPERADMIN (SIN_SESION y USUARIO bloqueados)',
    'Matriz RBAC farm_controls verificada.'
  );

  const notifBlock = extractMatchBlock(fsRules, 'match /notification_queue/{noteId}');
  assert(
    notifBlock.includes('allow read, create, update: if isAdmin() || isObrero();') &&
      notifBlock.includes('allow delete: if isAdmin();'),
    'notification_queue: USUARIO bloqueado; delete exclusivo ADMIN/SUPERADMIN',
    'Matriz RBAC notification_queue verificada.'
  );

  const adminOnlyCols = [
    'match /whatsapp_lineas/{lineaId}',
    'match /whatsapp_mensajes/{msgId}',
    'match /whatsapp_plantillas/{plantillaId}',
    'match /whatsapp_sesiones/{sesionId}',
    'match /whatsapp_auditoria/{auditId}',
    'match /pagos_reportados_ocr/{pagoId}',
    'match /gastos_operativos/{expenseId}',
  ];
  for (const header of adminOnlyCols) {
    const block = extractMatchBlock(fsRules, header);
    const hasOpenSignedIn = /allow\s+(read|create|update|write)\s*:\s*if\s+isSignedIn\(\)/.test(block);
    assert(
      block.length > 0 && !hasOpenSignedIn && block.includes('isAdmin()'),
      `${header}: exclusivo ADMIN/SUPERADMIN (SIN_SESION, USUARIO y OBRERO bloqueados)`,
      'Cero ramas abiertas a isSignedIn().'
    );
  }

  // 4. system_config solo branding público y storage.rules solo /system_branding público
  const brandingBlock = extractMatchBlock(fsRules, 'match /system_config/branding');
  const sysCfgBlock = extractMatchBlock(fsRules, 'match /system_config/{configId}');
  assert(
    brandingBlock.includes('allow read: if true;') &&
      brandingBlock.includes('allow write: if isSuperAdmin();') &&
      sysCfgBlock.includes('allow read, write: if isSuperAdmin();'),
    'system_config: únicamente branding es público; resto exclusivo SUPERADMIN',
    'Aislamiento de configuración verificado.'
  );

  assert(
    stRules.includes('match /system_branding/{imageId}') &&
      stRules.includes('allow read: if true;') &&
      stRules.includes('match /{allPaths=**}') &&
      stRules.includes('allow read, write: if false;'),
    'storage.rules: solo /system_branding lectura pública; resto default-deny',
    'Aislamiento de Storage verificado.'
  );

  // 5. firebase.json declara storage.rules
  assert(
    fbJson?.storage?.rules === 'storage.rules' && fbJson?.firestore?.rules === 'firestore.rules',
    'firebase.json incluye bloques firestore y storage apuntando a sus archivos de reglas',
    JSON.stringify(fbJson)
  );

  // 6. Verificación de server/authMiddleware.ts (sin bypass local!)
  const noHeaderRes = await verifyFirebaseBearerToken(undefined);
  assert(
    !noHeaderRes.authorized && noHeaderRes.status === 401,
    'authMiddleware rechaza petición sin Authorization con HTTP 401 (sin bypass)',
    `status=${noHeaderRes.status}`
  );

  const forgedRes = await verifyRoleAuthorization('Bearer SUPERADMIN:fake_uid', ['SUPERADMIN']);
  assert(
    !forgedRes.authorized && forgedRes.status === 401,
    'authMiddleware rechaza token Bearer falso/forjado con HTTP 401',
    `status=${forgedRes.status}`
  );

  // 7. CORS estricto (bloquea origen externo, permite same-host, nunca '*')
  const mockHeadersBad: Record<string, string> = {};
  const badOriginAllowed = applyStrictCors(
    { method: 'POST', headers: { origin: 'https://evil.example.com', host: 'localhost:3000' } },
    { setHeader: (k: string, v: any) => { mockHeadersBad[k] = String(v); } } as any
  );
  assert(
    !badOriginAllowed && mockHeadersBad['Access-Control-Allow-Origin'] !== '*',
    'CORS estricto rechaza origen externo no autorizado y jamás emite *',
    `allowed=${badOriginAllowed}, ACAO=${mockHeadersBad['Access-Control-Allow-Origin'] || 'unset'}`
  );

  const mockHeadersGood: Record<string, string> = {};
  const goodOriginAllowed = applyStrictCors(
    { method: 'POST', headers: { origin: 'http://localhost:3000', host: 'localhost:3000' } },
    { setHeader: (k: string, v: any) => { mockHeadersGood[k] = String(v); } } as any
  );
  assert(
    goodOriginAllowed && mockHeadersGood['Access-Control-Allow-Origin'] === 'http://localhost:3000',
    'CORS estricto permite origen local autorizado reflejando origen exacto',
    `ACAO=${mockHeadersGood['Access-Control-Allow-Origin']}`
  );

  const mockHeadersProxy: Record<string, string> = {};
  const proxyOriginAllowed = applyStrictCors(
    {
      method: 'POST',
      headers: {
        origin: 'https://ais-dev-example.us-east1.run.app',
        host: 'localhost:3000',
        'x-forwarded-host': 'ais-dev-example.us-east1.run.app',
      },
    },
    { setHeader: (k: string, v: any) => { mockHeadersProxy[k] = String(v); } } as any
  );
  assert(
    proxyOriginAllowed &&
      mockHeadersProxy['Access-Control-Allow-Origin'] === 'https://ais-dev-example.us-east1.run.app',
    'CORS estricto permite origen same-site detrás de proxy inverso (X-Forwarded-Host)',
    `ACAO=${mockHeadersProxy['Access-Control-Allow-Origin']}`
  );

  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = 'https://app-prod.example.run.app/path';
  const mockHeadersAppUrl: Record<string, string> = {};
  const appUrlAllowed = applyStrictCors(
    {
      method: 'POST',
      headers: { origin: 'https://app-prod.example.run.app', host: 'localhost:3000' },
    },
    { setHeader: (k: string, v: any) => { mockHeadersAppUrl[k] = String(v); } } as any
  );
  const mockHeadersStillBlocked: Record<string, string> = {};
  const evilWithProxyAllowed = applyStrictCors(
    {
      method: 'POST',
      headers: {
        origin: 'https://evil.example.com',
        host: 'localhost:3000',
        'x-forwarded-host': 'ais-dev-example.us-east1.run.app',
      },
    },
    { setHeader: (k: string, v: any) => { mockHeadersStillBlocked[k] = String(v); } } as any
  );
  if (prevAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = prevAppUrl;
  assert(
    appUrlAllowed &&
      mockHeadersAppUrl['Access-Control-Allow-Origin'] === 'https://app-prod.example.run.app' &&
      !evilWithProxyAllowed &&
      mockHeadersStillBlocked['Access-Control-Allow-Origin'] === undefined,
    'CORS estricto acepta APP_URL configurado y continúa bloqueando orígenes externos',
    `appUrlAllowed=${appUrlAllowed}, evilWithProxyAllowed=${evilWithProxyAllowed}`
  );

  // 8. Pruebas HTTP reales contra createApiRouter() (puerto efímero local, sin credenciales Google/ADC)
  const { default: express } = await import('express');
  const { createApiRouter } = await import('../server/apiRouter');
  const {
    admin,
    FieldValue,
    resolveFirestoreDatabaseId,
    targetFirestoreDatabaseId,
  } = await import('../server/firebaseAdmin');

  assert(
    resolveFirestoreDatabaseId({}) === '(default)' &&
      resolveFirestoreDatabaseId({ NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID: '  (default)  ' }) === '(default)' &&
      resolveFirestoreDatabaseId({ NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID: 'custom-db' }) === 'custom-db' &&
      targetFirestoreDatabaseId === '(default)',
    'Backend unificado en (default) (Opción A) con precedencia NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID',
    `targetFirestoreDatabaseId=${targetFirestoreDatabaseId}`
  );

  const authMwSource = fs.readFileSync(path.resolve(process.cwd(), 'server/authMiddleware.ts'), 'utf8');
  assert(
    authMwSource.includes('resolveFirestoreDatabaseId()') &&
      !authMwSource.includes('FIREBASE_APPLET_CONFIG.firestoreDatabaseId'),
    'server/authMiddleware.ts usa resolveFirestoreDatabaseId() unificado en lugar de la base nombrada',
    'Sin split-brain en consultas REST de respaldo.'
  );

  const originalFirestore = admin.firestore;
  admin.firestore = Object.assign(
    () =>
      ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: false, data: () => undefined }),
          }),
        }),
      }) as any,
    { FieldValue }
  );

  const app = express();
  app.use('/api', createApiRouter());
  try {
    await new Promise<void>((resolve, reject) => {
      const srv = app.listen(0, '127.0.0.1', async () => {
        try {
          const addr = srv.address() as { port: number };
          const baseUrl = `http://127.0.0.1:${addr.port}`;
          const privateEndpoints: Array<[string, string]> = [
            ['GET', '/api/listUsers'],
            ['GET', '/api/backup-zip'],
            ['POST', '/api/ocr-analyze'],
            ['POST', '/api/askGeminiAssistant'],
            ['POST', '/api/verifyAdminPin'],
            ['POST', '/api/createUserAccount'],
            ['POST', '/api/admin/setMustChangePassword'],
            ['POST', '/api/uploadLogo'],
            ['POST', '/api/resetLogo'],
            ['GET', '/api/whatsapp/status'],
            ['GET', '/api/whatsapp/qr'],
            ['GET', '/api/whatsapp/offline-queue'],
            ['GET', '/api/whatsapp/contacts'],
            ['POST', '/api/whatsapp/send'],
          ];
          for (const [method, ep] of privateEndpoints) {
            const resp = await fetch(`${baseUrl}${ep}`, {
              method,
              headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
              body: method === 'POST' ? '{}' : undefined,
            });
            assert(
              resp.status === 401,
              `HTTP ${method} ${ep} sin Authorization retorna 401`,
              `status=${resp.status}`
            );
          }

          const brandingResp = await fetch(`${baseUrl}/api/getBranding`);
          const brandingJson = (await brandingResp.json()) as { success?: boolean; logoUrl?: string };
          assert(
            brandingResp.status === 200 && brandingJson.success === true && Boolean(brandingJson.logoUrl),
            'HTTP GET /api/getBranding público justificado retorna 200 sin depender de ADC',
            `status=${brandingResp.status}, logoUrl=${brandingJson.logoUrl}`
          );

          const corsBadResp = await fetch(`${baseUrl}/api/listUsers`, {
            method: 'OPTIONS',
            headers: { Origin: 'https://evil.example.com' },
          });
          assert(
            corsBadResp.status === 403 && corsBadResp.headers.get('access-control-allow-origin') === null,
            'HTTP OPTIONS con origen no autorizado retorna 403 y sin cabecera ACAO *',
            `status=${corsBadResp.status}, ACAO=${corsBadResp.headers.get('access-control-allow-origin') || 'null'}`
          );

          srv.close(() => resolve());
        } catch (err) {
          srv.close(() => reject(err));
        }
      });
    });
  } finally {
    admin.firestore = originalFirestore;
  }

  console.log('===================================================================');
  console.log(`  FASE 0.2 CERTIFICADA: ${passed}/${total} PRUEBAS PASS`);
  console.log('===================================================================');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
