/**
 * ============================================================================
 * PURO APURE ERP — SUITE DE CONOCIMIENTO FABI (28 DIC 2026) Y ANTI-REGRESIÓN
 * ============================================================================
 * Valida con evidencia literal:
 * 1. Conocimiento de Mensajería Interna (chat grupal, privados, inmutabilidad
 *    con autor y fecha/hora, límite 500 por chat, @Fabi solo bajo mención,
 *    y solo mensajes de texto sin adjuntos porque no hay plan Blaze).
 * 2. Registrar Lote Pasado en Historial y Rentabilidad (campos vacíos y
 *    cuenta ADMIN sin PIN — corrección 28 dic 2026; PIN solo gobernanza).
 * 3. Los 7 criterios oficiales de carga histórica (HISTÓRICO LIBRETA,
 *    S/N-HISTORICO, fechas estimadas marcadas, ceros declarados, cerdos
 *    CUENTA APARTE, descripción libre consistente hasta catálogo oficial,
 *    saldos como cuentas por cobrar con cliente y fecha, monto del libro manda).
 * 4. Cero falsos positivos de código de lote ("Registrar Lote Pasado" jamás
 *    se interpreta como lote "PASADO" ni pide código de lote ante preguntas de uso).
 * 5. Resiliencia cloud: gemini-helium respaldo usa thinking_level 'minimal'
 *    para no exceder el timeout de 13 s, y preguntas de uso no son bloqueadas
 *    por evaluateFabiSafetyAndBoundary (entran limpias a Gemini).
 * ============================================================================
 */

import {
  FABI_VAULT_MODULES,
  FABI_VAULT_VERSION,
  resolveVaultModuleId,
} from '../src/services/fabiVaultData';
import {
  buildFabiSystemPrompt,
  evaluateFabiSafetyAndBoundary,
  normalizeQuery,
  queryFabiKnowledgeMatrix,
} from '../src/services/fabiKnowledgeMatrix';
import {
  buildScreenContext,
  buildUserContext,
} from '../src/services/fabiContextBuilder';
import {
  askGeminiAssistantHandler,
  clearFabiRateLimitForTest,
} from '../server/askGeminiAssistant';
import {
  FABI_BACKUP_MODEL,
  FABI_MODEL_CATALOG_METADATA,
  FABI_PRIMARY_MODEL,
} from '../server/geminiConfig';

let passed = 0;
let failed = 0;

function assert(condition: boolean, title: string, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  ✅ PASS: ${title}`);
  } else {
    failed++;
    console.error(`  ❌ FAIL: ${title}${detail ? ` — ${detail}` : ''}`);
  }
}

async function run() {
  console.log('\n======================================================================');
  console.log('  SUITE FABI 28 DIC 2026 — MEMORIA REAL, ANTI-FALSO-POSITIVO Y CLOUD  ');
  console.log(`  Vault Version: ${FABI_VAULT_VERSION}`);
  console.log('======================================================================\n');

  // -------------------------------------------------------------------------
  // 1. Mensajería Interna (Chat Interno + sin adjuntos por falta de plan Blaze)
  // -------------------------------------------------------------------------
  console.log('--- [1] Conocimiento de Mensajería Interna (Chat Interno) ---');
  assert(
    Boolean(FABI_VAULT_MODULES.MENSAJERIA) &&
      resolveVaultModuleId('MENSAJERIA') === 'MENSAJERIA' &&
      resolveVaultModuleId('CHAT_INTERNO') === 'MENSAJERIA',
    'Módulo MENSAJERIA registrado en el Vault y mapeado en resolveVaultModuleId'
  );

  for (const role of ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'] as const) {
    const q = '¿Existe el chat interno en Puro Apure ERP y se pueden subir adjuntos?';
    const localReply = queryFabiKnowledgeMatrix(q, role, 'PANEL_CONTROL', 'Panel');
    const norm = normalizeQuery(localReply);
    assert(
      norm.includes('chat grupal') &&
        norm.includes('privado') &&
        (norm.includes('no se puede borrar') || norm.includes('inmutab')) &&
        norm.includes('500') &&
        norm.includes('@fabi') &&
        norm.includes('sin adjuntos') &&
        norm.includes('blaze'),
      `[${role}] Matriz local responde correctamente sobre chat interno (grupal, privados, inmutable, 500, @Fabi, sin adjuntos por Blaze)`,
      localReply.slice(0, 180)
    );

    const sysPrompt = buildFabiSystemPrompt(role, 'PANEL_CONTROL', {
      userContext: buildUserContext(role, 'UsuarioPrueba'),
      screenContext: buildScreenContext('PANEL_CONTROL', '/panel'),
      userMessage: q,
    });
    assert(
      sysPrompt.includes('Mensajería Interna') &&
        sysPrompt.includes('500') &&
        sysPrompt.includes('@Fabi') &&
        sysPrompt.includes('Blaze'),
      `[${role}] System prompt incluye estado real de Mensajería Interna sin adjuntos por falta de Blaze`
    );
  }

  // -------------------------------------------------------------------------
  // 2. Registrar Lote Pasado (Historial y Rentabilidad — campos vacíos + ADMIN sin PIN)
  // -------------------------------------------------------------------------
  console.log('\n--- [2] Registrar Lote Pasado (Historial y Rentabilidad) ---');
  const lotePasadoQuestions = [
    '¿Cómo funciona Registrar Lote Pasado en Historial y Rentabilidad?',
    '¿Puedo guardar un lote pasado dejando notas y sacos vacíos con cuenta ADMIN sin PIN?',
    '¿Registrar Lote Pasado pide PIN administrativo?',
  ];

  for (const q of lotePasadoQuestions) {
    const reply = queryFabiKnowledgeMatrix(q, 'ADMIN', 'INVENTARIOS', 'Historial y Rentabilidad', {
      userContext: buildUserContext('ADMIN', 'Norellys'),
      liveContext: {
        capturedAt: Date.now(),
        isOnline: true,
        pendingOfflineMutations: 0,
        activeBatches: [],
      },
    });
    const norm = normalizeQuery(reply);
    assert(
      !norm.includes('no encuentro el lote') &&
        !norm.includes('lote pasado en los datos') &&
        !norm.includes('codigo exacto del lote') &&
        norm.includes('historial y rentabilidad') &&
        norm.includes('admin') &&
        norm.includes('sin pin') &&
        norm.includes('gobernanza') &&
        (norm.includes('vacios') || norm.includes('opcionales')),
      `[ADMIN] "${q}" responde estado real del 28 dic 2026 sin confundir "PASADO" con un código de lote`,
      reply.slice(0, 220)
    );
  }

  // -------------------------------------------------------------------------
  // 3. Los 7 Criterios Oficiales de Carga Histórica (28 dic 2026)
  // -------------------------------------------------------------------------
  console.log('\n--- [3] Convenciones Oficiales de Carga Histórica ---');
  const historicalQuestions = [
    '¿Cuáles son las reglas de carga histórica?',
    '¿Cómo cargo un gasto sin factura de la libreta en la carga histórica?',
    '¿Qué pasa con las fichas que no cuadran y los cerdos en la carga histórica?',
  ];

  for (const q of historicalQuestions) {
    const reply = queryFabiKnowledgeMatrix(q, 'ADMIN', 'INVENTARIOS', 'Historial y Rentabilidad', {
      userContext: buildUserContext('ADMIN', 'Norellys'),
    });
    const norm = normalizeQuery(reply);
    assert(
      norm.includes('historico libreta') &&
        norm.includes('s/n-historico') &&
        norm.includes('fechas estimadas') &&
        norm.includes('ceros') &&
        norm.includes('cuenta aparte') &&
        norm.includes('descripcion libre consistente') &&
        norm.includes('cuentas por cobrar') &&
        norm.includes('cliente y fecha') &&
        norm.includes('monto del libro manda'),
      `[ADMIN] "${q}" entrega los 7 criterios oficiales completos de carga histórica`,
      reply.slice(0, 220)
    );
  }

  // Verificar aislamiento RBAC: OBRERO no recibe criterios contables en su system prompt
  const obreroPrompt = buildFabiSystemPrompt('OBRERO', 'INVENTARIOS', {
    userContext: buildUserContext('OBRERO', 'Luis'),
    screenContext: buildScreenContext('INVENTARIOS', '/inventarios'),
    userMessage: '¿Cómo peso mis lotes?',
  });
  assert(
    !obreroPrompt.includes('HISTÓRICO LIBRETA') &&
      !obreroPrompt.includes('S/N-HISTORICO') &&
      obreroPrompt.includes('Mensajería Interna'),
    'RBAC preservado: OBRERO conoce Mensajería Interna pero no recibe criterios contables de carga histórica en el prompt'
  );

  // Verificar que el prompt compacto de SUPERADMIN sigue dentro del umbral < 9500 chars
  const superAdminPrompt = buildFabiSystemPrompt('SUPERADMIN', 'PANEL_CONTROL', {
    userContext: buildUserContext('SUPERADMIN', 'Ruben'),
    screenContext: buildScreenContext('PANEL_CONTROL', '/panel'),
    userMessage: '¿Cómo funciona Registrar Lote Pasado y la carga histórica?',
  });
  assert(
    superAdminPrompt.length < 9500 &&
      superAdminPrompt.includes('HISTÓRICO LIBRETA') &&
      superAdminPrompt.includes('S/N-HISTORICO') &&
      superAdminPrompt.includes('CUENTA APARTE') &&
      superAdminPrompt.includes('monto del libro manda'),
    `Prompt compacto de SUPERADMIN mantiene tamaño acotado (${superAdminPrompt.length} < 9500 chars) con todo el estado al 28 dic 2026`
  );

  // -------------------------------------------------------------------------
  // 4. Anti-Falso-Positivo de Código de Lote (Preguntas de uso vs Código real)
  // -------------------------------------------------------------------------
  console.log('\n--- [4] Anti-Falso-Positivo de Código de Lote ---');
  const usageQuestionsWithWordLote = [
    '¿Dónde encuentro Registrar Lote Pasado?',
    '¿Cómo puedo guardar un lote pasado sin notas?',
    '¿Un lote anterior con campos vacíos falla al guardar?',
    '¿Cómo se crea un lote biologico para pollos?',
    '¿Qué hago si un lote finalizado no cuadra con el libro?',
  ];

  for (const q of usageQuestionsWithWordLote) {
    const reply = queryFabiKnowledgeMatrix(q, 'ADMIN', 'INVENTARIOS', 'Inventarios', {
      userContext: buildUserContext('ADMIN', 'Norellys'),
      liveContext: {
        capturedAt: Date.now(),
        isOnline: true,
        pendingOfflineMutations: 0,
        activeBatches: [],
      },
    });
    const norm = normalizeQuery(reply);
    assert(
      !norm.includes('no encuentro el lote') && !norm.includes('indica me el codigo') && !norm.includes('indicame el codigo exacto del lote'),
      `Sin falso positivo de lote para pregunta de uso: "${q}"`,
      reply.slice(0, 160)
    );
  }

  // Un código real con dígito (ej. AV-999) SÍ debe seguir detectándose con honestidad
  const realCodeReply = queryFabiKnowledgeMatrix('¿Cuánto pesa el lote AV-999?', 'ADMIN', 'INVENTARIOS', 'Inventarios', {
    userContext: buildUserContext('ADMIN', 'Norellys'),
    liveContext: {
      capturedAt: Date.now(),
      isOnline: true,
      pendingOfflineMutations: 0,
      activeBatches: [],
    },
  });
  assert(
    realCodeReply.includes('no encuentro el lote **AV-999**'),
    'Código real de lote con dígitos (AV-999) sí mantiene la validación honesta de lote inexistente'
  );

  // -------------------------------------------------------------------------
  // 5. Resiliencia Cloud (Sin bloqueos indebidos y thinking_level óptimo en respaldo)
  // -------------------------------------------------------------------------
  console.log('\n--- [5] Resiliencia Cloud y Modelo de Respaldo ---');
  const backupMeta = FABI_MODEL_CATALOG_METADATA.find((m) => m.id === FABI_BACKUP_MODEL);
  assert(
    backupMeta?.thinkingLevel === 'minimal',
    'Catálogo configura gemini-helium respaldo con thinkingLevel=minimal para responder bajo el timeout de 13 s'
  );

  const dec28CloudQuestions = [
    '¿El chat interno permite adjuntos o solo texto?',
    '¿Cómo uso Registrar Lote Pasado en Historial y Rentabilidad con cuenta ADMIN?',
    '¿Cómo registro gastos sin factura de la libreta y cerdos en la carga histórica?',
  ];

  for (let i = 0; i < dec28CloudQuestions.length; i++) {
    const q = dec28CloudQuestions[i];
    const boundary = evaluateFabiSafetyAndBoundary(q, 'ADMIN', 'INVENTARIOS');
    assert(
      boundary.blocked === false,
      `evaluateFabiSafetyAndBoundary NO bloquea indebidamente: "${q}"`
    );

    clearFabiRateLimitForTest();
    const capturedCalls: Array<{ model: string; thinking: string; sys: string }> = [];
    const res = await askGeminiAssistantHandler(
      {
        userMessage: q,
        userRole: 'ADMIN',
        userName: 'Norellys',
        userUid: `dec28_admin_${i}`,
        currentModule: 'INVENTARIOS',
        pantalla_actual: 'Historial y Rentabilidad',
        liveContext: { capturedAt: Date.now(), isOnline: true, pendingOfflineMutations: 0 },
      },
      {
        createAiClient: () => ({
          interactions: {
            create: async (params: any) => {
              capturedCalls.push({
                model: params.model,
                thinking: params.generation_config?.thinking_level,
                sys: params.system_instruction,
              });
              // Simular fallo en el primer caso sobre el modelo primario para verificar thinking_level del respaldo
              if (i === 0 && params.model === FABI_PRIMARY_MODEL) {
                const err: any = new Error('TRANSIENT_503');
                err.status = 503;
                throw err;
              }
              return { output_text: `Respuesta cloud verificada (${params.model}) para: ${q}` };
            },
          },
        }),
      }
    );

    if (i === 0) {
      assert(
        res.mode === 'gemini_cloud' &&
          res.modelUsed === FABI_BACKUP_MODEL &&
          capturedCalls.length === 2 &&
          capturedCalls[0].thinking === 'low' &&
          capturedCalls[1].model === FABI_BACKUP_MODEL &&
          capturedCalls[1].thinking === 'minimal',
        'Ante fallo transitorio de gemini-3.5-flash-lite, gemini-helium respalda con thinking_level=minimal y entrega mode=gemini_cloud',
        `calls=${JSON.stringify(capturedCalls.map((c) => ({ m: c.model, t: c.thinking })))}`
      );
    } else {
      assert(
        res.mode === 'gemini_cloud' &&
          res.modelUsed === FABI_PRIMARY_MODEL &&
          capturedCalls.length === 1 &&
          capturedCalls[0].sys.includes('ESTADO REAL DE LA PLATAFORMA (ACTUALIZADO 28 DIC 2026'),
        `Consulta "${q}" llega a Gemini cloud (${FABI_PRIMARY_MODEL}) con el bloque de estado 28 dic 2026 inyectado`
      );
    }
  }

  console.log('\n======================================================================');
  console.log(`  RESUMEN SUITE FABI 28 DIC 2026: ${passed} PASS / ${failed} FAIL`);
  console.log('======================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Error fatal en suite Fabi 28 dic 2026:', err);
  process.exit(1);
});
