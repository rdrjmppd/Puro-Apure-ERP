/**
 * Suite de Regresión Fase 0.1 — Contención de Secretos y Cero Fallback Hardcodeado
 * Verifica:
 * 1. Sin WHATSAPP_SESSION_SECRET (o < 16 chars), encryptSessionData/decryptSessionData
 *    se niegan a operar (jamás usan una cadena fija embebida).
 * 2. Con WHATSAPP_SESSION_SECRET válido, el cifrado/descifrado AES-256-GCM funciona ida y vuelta.
 * 3. Ningún archivo del repositorio ni de dist/ contiene VITE_GEMINI_API_KEY,
 *    credenciales embebidas (AQ., sk-, ghp_, claves privadas) ni residuos eliminados.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { encryptSessionData, decryptSessionData, requireSessionEncryptionKey } from '../server/sessionCrypto';
import { sanitizeGoogleApplicationCredentialsEnv } from '../server/firebaseAdmin';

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
    throw new Error(`Fallo en regresión Fase 0.1: ${title}`);
  }
}

console.log('===================================================================');
console.log('  REGRESIÓN FASE 0.1 — CONTENCIÓN DE SECRETOS Y CERO FALLBACK      ');
console.log('===================================================================');

// 1. Sin WHATSAPP_SESSION_SECRET debe lanzar error explícito
{
  const prev = process.env.WHATSAPP_SESSION_SECRET;
  delete process.env.WHATSAPP_SESSION_SECRET;
  let threwMissing = false;
  try {
    encryptSessionData('{"creds":true}');
  } catch (err: any) {
    threwMissing = String(err?.message || '').includes('WHATSAPP_SESSION_SECRET_MISSING');
  }

  let threwShort = false;
  try {
    requireSessionEncryptionKey('short_123');
  } catch (err: any) {
    threwShort = String(err?.message || '').includes('WHATSAPP_SESSION_SECRET_MISSING');
  }

  if (prev !== undefined) process.env.WHATSAPP_SESSION_SECRET = prev;

  assert(threwMissing, 'Rechaza cifrar sesión si WHATSAPP_SESSION_SECRET no está definido', 'Error WHATSAPP_SESSION_SECRET_MISSING lanzado.');
  assert(threwShort, 'Rechaza secreto débil (< 16 caracteres)', 'Validación de longitud mínima activa.');
}

// 2. Con secreto válido (>= 16 chars) cifra y descifra byte-a-byte
{
  const ephemeralSecret = crypto.randomBytes(24).toString('hex');
  const sample = JSON.stringify({ creds: { registered: true }, keys: [1, 2, 3] });
  const encrypted = encryptSessionData(sample, ephemeralSecret);
  const decrypted = decryptSessionData(encrypted, ephemeralSecret);
  assert(
    encrypted.iv.length === 24 && encrypted.tag.length === 32 && decrypted === sample,
    'Cifrado y descifrado AES-256-GCM operativo con secreto por entorno',
    'Round-trip verificado con secreto efímero.'
  );
}

// 3. Archivos eliminados ausentes
{
  const forbiddenPaths = [
    'public/assets/aistudio',
    'dist/assets/aistudio',
    'init-root-user.js',
    'purge-test-users.js',
    'bun.lock',
  ];
  const existing = forbiddenPaths.filter((p) => fs.existsSync(path.resolve(process.cwd(), p)));
  assert(
    existing.length === 0,
    'Residuos con secretos y duplicados eliminados del repo y de dist/',
    `Rutas verificadas ausentes: ${forbiddenPaths.join(', ')}`
  );
}

// 4. Escaneo de secretos en repo + dist/ (excluyendo node_modules, .git, backups, .aistudio)
{
  const ignoreDirs = new Set(['node_modules', '.git', 'backups', '.aistudio', 'dev-dist']);
  const findings: string[] = [];
  const rules = [
    { name: 'VITE_GEMINI_API_KEY', re: /VITE_GEMINI_API_KEY/ },
    { name: 'GOOGLE_AQ_CREDENTIAL', re: /AQ\.[A-Za-z0-9_-]{20,}/ },
    { name: 'OPENAI_SK_KEY', re: /sk-[A-Za-z0-9]{20,}/ },
    { name: 'GITHUB_TOKEN', re: /gh[pousr]_[A-Za-z0-9]{20,}/ },
    { name: 'PRIVATE_KEY_PEM', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
    { name: 'OLD_HARDCODED_FALLBACK', re: /puro-apure-erp-baileys-secret-key-2026-ar-group/ },
  ];

  // Excepciones sintéticas de pruebas unitarias explícitas
  const syntheticAllowed = new Set([
    'tests/test-stress-crm-ocr-master.ts',
    'tests/test-security-secrets.ts',
  ]);

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignoreDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(process.cwd(), full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        walk(full);
      } else {
        if (/\.(png|jpg|jpeg|gif|ico|webp|woff2?|ttf|gz|zip|wasm|mp3|ogg|pdf|traineddata)$/i.test(entry.name)) continue;
        const stat = fs.statSync(full);
        if (stat.size > 5 * 1024 * 1024) continue;
        let content: string;
        try {
          content = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        const lines = content.split(/\r?\n/);
        lines.forEach((line, idx) => {
          for (const r of rules) {
            if (r.re.test(line)) {
              if (syntheticAllowed.has(rel) && (r.name === 'GOOGLE_AQ_CREDENTIAL' || r.name === 'VITE_GEMINI_API_KEY' || r.name === 'OLD_HARDCODED_FALLBACK')) {
                continue;
              }
              findings.push(`${r.name} @ ${rel}:${idx + 1}`);
            }
          }
        });
      }
    }
  }

  walk(process.cwd());
  assert(
    findings.length === 0,
    'Escaneo global de secretos en repo y dist/ limpio (0 hallazgos)',
    findings.length === 0 ? '0 coincidencias reales en todo el árbol y dist/.' : findings.join('; ')
  );
}

// 5. Regresión: GOOGLE_APPLICATION_CREDENTIALS con JSON crudo no derriba el servidor ni filtra secretos
{
  const fakeEnv: NodeJS.ProcessEnv = {
    GOOGLE_APPLICATION_CREDENTIALS: '{"type":"service_account","project_id":"demo"}',
  };
  const sanitized = sanitizeGoogleApplicationCredentialsEnv(fakeEnv);
  assert(
    sanitized === true && fakeEnv.GOOGLE_APPLICATION_CREDENTIALS === undefined,
    'GOOGLE_APPLICATION_CREDENTIALS con JSON crudo se limpia en memoria para usar ADC sin caída del servidor',
    'Variable inválida depurada de forma segura antes de initializeApp().'
  );
}

console.log(`===================================================================`);
console.log(`  FASE 0.1 CERTIFICADA: ${passed}/${total} PRUEBAS PASS`);
console.log(`===================================================================`);
