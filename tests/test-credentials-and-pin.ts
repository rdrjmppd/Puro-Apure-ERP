/**
 * Suite de Regresión — Credenciales Seguras, PIN Administrativo scrypt en Servidor y mustChangePassword
 * Corre en entorno 100% limpio sin GOOGLE_APPLICATION_CREDENTIALS ni secretos embebidos.
 */

import fs from 'fs';
import path from 'path';
import express from 'express';
import {
  validateStrongPassword,
  generateSecureTemporaryPassword,
  PASSWORD_MIN_LENGTH,
} from '../src/utils/passwordPolicy';
import { validateCreateUserInput } from '../server/createUserAccount';
import {
  hashAdminPinScrypt,
  verifyAdminPinAgainstHash,
  verifyAdminPinForActor,
  clearAdminPinRateLimitForTest,
} from '../server/adminPinService';
import { shouldBlockModulesForPasswordChange } from '../src/components/AuthGuard';
import { createApiRouter } from '../server/apiRouter';

let passed = 0;
let total = 0;

function assert(cond: boolean, title: string, detail: string) {
  total++;
  if (cond) {
    passed++;
    console.log(`  ✓ PASS ${title}`);
    console.log(`    → ${detail}`);
  } else {
    console.error(`  ✗ FAIL ${title}`);
    console.error(`    → ${detail}`);
    throw new Error(`Fallo en suite credenciales/PIN: ${title}`);
  }
}

async function run() {
  console.log('===================================================================');
  console.log('  SUITE CREDENCIALES, PIN SCRYPT EN SERVIDOR Y mustChangePassword  ');
  console.log('===================================================================');

  // -------------------------------------------------------------------------
  // 1. Creación de usuario sin contraseña fuerte es rechazada (HTTP 400)
  // -------------------------------------------------------------------------
  {
    const noPassword = validateCreateUserInput({
      email: 'vendedor.nuevo@puroapure.test',
      displayName: 'Carlos Vendedor',
      role: 'VENDEDOR',
      telefono: '+58 414-5550101',
    });
    assert(
      !noPassword.valid && noPassword.status === 400 && String(noPassword.error).includes('PASSWORD_POLICY_VIOLATION'),
      'Rechaza creación de usuario sin contraseña temporal (cero clave por defecto)',
      `status=${noPassword.status}, error=${noPassword.error}`
    );

    const weakCases = ['123456', 'solominusculas1!', 'SOLOMAYUSCULAS1!', 'SinNumero!abc', 'SinSimbolo1234', 'Con Espacio1!'];
    for (const weak of weakCases) {
      const res = validateStrongPassword(weak);
      assert(
        !res.valid && res.errors.length > 0,
        `Rechaza contraseña débil (${weak.length} chars)`,
        res.errors[0]
      );
    }
  }

  // -------------------------------------------------------------------------
  // 2. Generador CSPRNG seguro produce contraseñas únicas y fuertes
  // -------------------------------------------------------------------------
  {
    const generatedSet = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const pwd = generateSecureTemporaryPassword(14);
      const check = validateStrongPassword(pwd);
      if (!check.valid || pwd.length < PASSWORD_MIN_LENGTH) {
        throw new Error('Generador CSPRNG produjo una contraseña inválida');
      }
      generatedSet.add(pwd);
    }
    assert(
      generatedSet.size === 25,
      'Generador CSPRNG produce 25/25 contraseñas únicas de alta entropía que cumplen política fuerte',
      'Longitud >= 14 con mayúsculas, minúsculas, dígitos y símbolos.'
    );

    const validCreate = validateCreateUserInput({
      email: 'obrero.nuevo@puroapure.test',
      displayName: 'Luis Obrero',
      role: 'OBRERO',
      password: generateSecureTemporaryPassword(14),
    });
    assert(
      validCreate.valid === true && Boolean(validCreate.validatedPassword),
      'Acepta creación de usuario con contraseña aleatoria CSPRNG válida',
      `email=${validCreate.cleanEmail}`
    );

    const superAdminSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/SuperAdminDashboard.tsx'), 'utf8');
    const createAccountSrc = fs.readFileSync(path.resolve(process.cwd(), 'server/createUserAccount.ts'), 'utf8');
    assert(
      !/(?:reqBody\.password|password)\s*\|\|\s*['"`]/.test(superAdminSrc) &&
        !/(?:reqBody\.password|password)\s*\|\|\s*['"`]/.test(createAccountSrc) &&
        superAdminSrc.includes('mustChangePassword: true') &&
        createAccountSrc.includes('mustChangePassword: true'),
      'Cero contraseñas por defecto en cliente y servidor; mustChangePassword: true obligatorio al crear cuenta',
      'Verificado en SuperAdminDashboard.tsx y server/createUserAccount.ts.'
    );
  }

  // -------------------------------------------------------------------------
  // 3. PIN administrativo: scrypt salado exclusivamente en servidor (fail-closed)
  // -------------------------------------------------------------------------
  {
    clearAdminPinRateLimitForTest();

    // 3A. Fail-closed cuando ADMIN_PIN_HASH está vacío o mal formado
    const prevHash = process.env.ADMIN_PIN_HASH;
    delete process.env.ADMIN_PIN_HASH;
    const unsetRes = verifyAdminPinForActor('admin_uid_1', '739152');
    const malformedRes = verifyAdminPinForActor('admin_uid_1', '739152', 'sha256$invalido');
    if (prevHash !== undefined) process.env.ADMIN_PIN_HASH = prevHash;

    assert(
      !unsetRes.authorized && unsetRes.status === 503 && unsetRes.code === 'ADMIN_PIN_NOT_CONFIGURED' &&
        !malformedRes.authorized && malformedRes.status === 503,
      'Verificación de PIN es estrictamente fail-closed (HTTP 503) cuando ADMIN_PIN_HASH no está configurado o es inválido',
      `unset=${unsetRes.code}, malformed=${malformedRes.code}`
    );

    // 3B. Soporta 4 a 8 dígitos con sal aleatoria única por hash
    for (const pinLength of [4, 6, 8] as const) {
      const ephemeralPin = Array.from({ length: pinLength }, (_, i) => String((i * 3 + pinLength + 2) % 10)).join('');
      const hashA = hashAdminPinScrypt(ephemeralPin);
      const hashB = hashAdminPinScrypt(ephemeralPin);
      assert(
        hashA !== hashB &&
          hashA.startsWith('scrypt$') &&
          verifyAdminPinAgainstHash(ephemeralPin, hashA) === true &&
          verifyAdminPinAgainstHash(ephemeralPin, hashB) === true,
        `PIN de ${pinLength} dígitos valida con hash scrypt salado único (sales distintas cada vez)`,
        `formato=${hashA.split('$')[0]}$<salt:${hashA.split('$')[1].length}hex>$<key:${hashA.split('$')[2].length}hex>`
      );
    }

    // 3C. Rechaza formatos inválidos (3 dígitos, 9 dígitos, alfanumérico) y PIN incorrecto + rate-limit
    const activePin = '847291';
    const activeHash = hashAdminPinScrypt(activePin);
    const shortPinRes = verifyAdminPinForActor('admin_uid_2', '123', activeHash);
    const longPinRes = verifyAdminPinForActor('admin_uid_2', '123456789', activeHash);
    const alphaPinRes = verifyAdminPinForActor('admin_uid_2', '12ab', activeHash);
    assert(
      shortPinRes.status === 400 && longPinRes.status === 400 && alphaPinRes.status === 400,
      'Rechaza PIN fuera de formato 4-8 dígitos numéricos con HTTP 400',
      `3digits=${shortPinRes.status}, 9digits=${longPinRes.status}, alpha=${alphaPinRes.status}`
    );

    // PIN distinto al configurado falla con 401; al 5to intento fallido aplica HTTP 429
    clearAdminPinRateLimitForTest();
    const wrongProbes = ['0000', '1111', '9999', '4321', '5678'];
    let allWrongRejected = true;
    for (const probe of wrongProbes) {
      const r = verifyAdminPinForActor('admin_uid_lock', probe, activeHash);
      if (r.authorized || r.status !== 401) allWrongRejected = false;
    }
    const lockedRes = verifyAdminPinForActor('admin_uid_lock', activePin, activeHash);
    assert(
      allWrongRejected && !lockedRes.authorized && lockedRes.status === 429 && lockedRes.code === 'PIN_RATE_LIMITED',
      'Rechaza PINes incorrectos (HTTP 401) y activa bloqueo temporal tras 5 fallos (HTTP 429)',
      `lockedStatus=${lockedRes.status}, retryAfterSeconds=${lockedRes.retryAfterSeconds}`
    );

    clearAdminPinRateLimitForTest();
    const okRes = verifyAdminPinForActor('admin_uid_ok', activePin, activeHash);
    assert(
      okRes.authorized === true && okRes.status === 200 && okRes.code === 'AUTHORIZED',
      'Autoriza PIN válido contra ADMIN_PIN_HASH en servidor con HTTP 200',
      `code=${okRes.code}`
    );

    // 3D. Cero lógica de PIN o SHA-256 en el navegador
    const notifSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/notificationService.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminPinModal.tsx'), 'utf8');
    const govSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/GovernanceIAM.tsx'), 'utf8');
    assert(
      !notifSrc.includes('verifyAdminPinSha256') &&
        !notifSrc.includes('VALID_PIN_HASHES') &&
        notifSrc.includes('/api/verifyAdminPin') &&
        modalSrc.includes('verifyAdminPinOnServer') &&
        !/PIN:\s*\d{4,8}/.test(govSrc),
      'Cliente delega validación de PIN exclusivamente a POST /api/verifyAdminPin (cero hashes/PINes en frontend)',
      'Verificado en notificationService.ts, AdminPinModal.tsx y GovernanceIAM.tsx.'
    );
  }

  // -------------------------------------------------------------------------
  // 4. Bloqueo obligatorio de módulos con mustChangePassword: true
  // -------------------------------------------------------------------------
  {
    assert(
      shouldBlockModulesForPasswordChange({ mustChangePassword: true }) === true &&
        shouldBlockModulesForPasswordChange({ mustChangePassword: false }) === false &&
        shouldBlockModulesForPasswordChange({}) === false &&
        shouldBlockModulesForPasswordChange(null) === false,
      'Predicado AuthGuard bloquea todos los módulos exclusivamente cuando mustChangePassword === true',
      'true -> bloqueado; false/undefined/null -> acceso según rol.'
    );

    const authGuardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AuthGuard.tsx'), 'utf8');
    const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert(
      authGuardSrc.includes('shouldBlockModulesForPasswordChange(userProfile)') &&
        authGuardSrc.includes('<ForcePasswordChangeModal />') &&
        rulesSrc.includes('existing().mustChangePassword == true') &&
        rulesSrc.includes('incoming().mustChangePassword == false') &&
        rulesSrc.includes("affectedKeys().hasOnly(['mustChangePassword', 'passwordChangedAt', 'updatedAt'])"),
      'AuthGuard renderiza ForcePasswordChangeModal y firestore.rules permite solo transición true -> false sin tocar role/claims',
      'Bloqueo integral de módulos y regla de Firestore verificados.'
    );
  }

  // -------------------------------------------------------------------------
  // 5. Endpoints HTTP nuevos exigen autenticación Bearer estricta (HTTP 401)
  // -------------------------------------------------------------------------
  {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve, reject) => {
      const srv = app.listen(0, '127.0.0.1', async () => {
        try {
          const addr = srv.address() as { port: number };
          const base = `http://127.0.0.1:${addr.port}`;
          const r1 = await fetch(`${base}/api/verifyAdminPin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: '847291' }),
          });
          const r2 = await fetch(`${base}/api/admin/setMustChangePassword`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: 'u1', mustChangePassword: true }),
          });
          assert(
            r1.status === 401 && r2.status === 401,
            'POST /api/verifyAdminPin y POST /api/admin/setMustChangePassword rechazan peticiones sin Bearer con HTTP 401',
            `verifyAdminPin=${r1.status}, setMustChangePassword=${r2.status}`
          );
          srv.close(() => resolve());
        } catch (err) {
          srv.close(() => reject(err));
        }
      });
    });
  }

  console.log('===================================================================');
  console.log(`  SUITE CREDENCIALES Y PIN CERTIFICADA: ${passed}/${total} PRUEBAS PASS`);
  console.log('===================================================================');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
