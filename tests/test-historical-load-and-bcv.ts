/**
 * ============================================================================
 * SUITE DE PRUEBAS: Carga Histórica, Reglas ADMIN sin PIN y Caché BcvFeeder
 * ============================================================================
 * Cubre los 3 casos críticos verificados en producción:
 * 1. Ningún campo opcional se envía como undefined a Firestore (lotes históricos y formularios operativos)
 *    + mensaje de éxito solo tras confirmación real, error visible y cero encolado offline en
 *    invalid-argument / permission-denied.
 * 2. Reglas de Firestore: ADMIN y SUPERADMIN pueden leer/crear/actualizar lotes_historicos y
 *    colecciones operativas de carga (ventas, cobros, gastos, insumos, compras) sin PIN;
 *    el PIN permanece exclusivo para gobernanza IAM.
 * 3. BcvFeederService no intenta escribir caché en Firestore donde no tiene permiso,
 *    no encola permission-denied en offlineSyncEngine y no repite errores en consola.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeFirestorePayload,
  isNonRetryableFirestoreError,
  isFirestorePermissionError,
  formatFirestoreWriteError,
} from '../src/utils/sanitizeFirestorePayload';
import { BcvFeederService } from '../src/services/bcvFeederService';
import { offlineSyncEngine } from '../src/services/offlineSyncEngine';

let passed = 0;
let failed = 0;

function check(condition: boolean, label: string, detail?: string) {
  if (condition) {
    console.log(`  [PASS] ${label}${detail ? ` -> ${detail}` : ''}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
    failed++;
  }
}

function hasAnyUndefinedDeep(value: unknown): boolean {
  if (value === undefined) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasAnyUndefinedDeep(item));
  }
  return Object.values(value as Record<string, unknown>).some((v) => hasAnyUndefinedDeep(v));
}

function extractRuleBlock(rules: string, matchHeader: string): string {
  const start = rules.indexOf(matchHeader);
  if (start === -1) return '';
  let depth = 0;
  let started = false;
  for (let i = start + matchHeader.length; i < rules.length; i++) {
    if (rules[i] === '{') {
      depth++;
      started = true;
    } else if (rules[i] === '}') {
      depth--;
      if (started && depth === 0) {
        return rules.slice(start, i + 1);
      }
    }
  }
  return '';
}

async function runSuite() {
  console.log('====================================================================');
  console.log('SUITE: CARGA HISTÓRICA, REGLAS ADMIN SIN PIN Y CACHÉ BCVFEEDER');
  console.log('====================================================================');

  const root = process.cwd();

  // --------------------------------------------------------------------------
  // CASO 1: Cero undefined en Firestore + Honestidad de éxito/error
  // --------------------------------------------------------------------------
  console.log('\n[CASO 1] Cero undefined a Firestore y manejo honesto de errores no reintentables');

  const rawHistoricalWithDefaults = {
    id: 'HIST-20261228-TEST1',
    codigoLoteHistorico: 'CAM-2026-01',
    especie: 'AVICOLA',
    tipoOrigenHistorico: 'POLLITO_BB_COMPRADO',
    sexoParvadaPiara: 'MIXTO',
    lineaGeneticaRaza: undefined,
    fechaInicioLote: '2026-01-10',
    fechaBeneficioCierre: '2026-02-22',
    cantidadAnimalesInicial: 1000,
    diasNacidosInicio: 1,
    pesoGlobalInicialKg: 42,
    montoPagadoCompraUsd: 900,
    costoAlimentosUsd: 2100,
    cantidadSacosOKilosAlimento: undefined,
    costoVacunasUsd: 120,
    costoOtrosInsumosUsd: 80,
    costoManoObraCuidadoresUsd: 250,
    costoVeterinarioCertificacionesUsd: 90,
    mortalidadTotalAnimales: 25,
    edadBeneficioDias: 42,
    pesoGlobalBrutoCierreKg: 2300,
    mermaTotalBeneficioKg: 0,
    pesoGlobalNetoVendibleKg: 2300,
    precioVentaPorKgUsd: 2.8,
    montoTotalVentaUsd: 6440,
    notas: undefined,
    nestedOptional: {
      extra: undefined,
      badNaN: Number.NaN,
      badInf: Number.POSITIVE_INFINITY,
      ok: 'valido',
    },
    arrWithUndefined: [1, undefined, { a: undefined, b: 2 }],
    createdTimestamp: 1735300000000,
    updatedTimestamp: 1735300000000,
    createdBy: 'RTg5LwuHgegZfvxCAfdeRnypzMG2',
  };

  const sanitizedHistorical = sanitizeFirestorePayload(rawHistoricalWithDefaults);
  check(
    !hasAnyUndefinedDeep(sanitizedHistorical),
    'sanitizeFirestorePayload elimina profundamente toda propiedad undefined (raíz, objetos anidados y arrays)'
  );
  check(
    !('cantidadSacosOKilosAlimento' in sanitizedHistorical) &&
      !('notas' in sanitizedHistorical) &&
      !('lineaGeneticaRaza' in sanitizedHistorical),
    'Claves opcionales vacías de lote histórico (cantidadSacosOKilosAlimento, notas, lineaGeneticaRaza) son omitidas'
  );
  check(
    sanitizedHistorical.nestedOptional.badNaN === 0 &&
      sanitizedHistorical.nestedOptional.badInf === 0 &&
      sanitizedHistorical.nestedOptional.ok === 'valido',
    'Valores NaN e Infinity se normalizan determinísticamente a 0 sin perder campos válidos'
  );

  const invalidArgErr = Object.assign(
    new Error('Function setDoc() called with invalid data. Unsupported field value: undefined (found in field notas)'),
    { code: 'invalid-argument' }
  );
  const permDeniedErr = Object.assign(
    new Error('Missing or insufficient permissions.'),
    { code: 'permission-denied' }
  );
  const networkErr = Object.assign(
    new Error('Failed to fetch: network unavailable'),
    { code: 'unavailable' }
  );

  check(
    isNonRetryableFirestoreError(invalidArgErr) === true &&
      isNonRetryableFirestoreError(permDeniedErr) === true &&
      isNonRetryableFirestoreError(networkErr) === false,
    'isNonRetryableFirestoreError clasifica invalid-argument y permission-denied como no reintentables y red como reintentable'
  );
  check(
    isFirestorePermissionError(permDeniedErr) === true &&
      isFirestorePermissionError(invalidArgErr) === false,
    'isFirestorePermissionError distingue permission-denied con precisión'
  );
  check(
    formatFirestoreWriteError(permDeniedErr, 'el lote histórico').includes('permission-denied') &&
      formatFirestoreWriteError(invalidArgErr, 'el lote histórico').includes('Datos inválidos'),
    'formatFirestoreWriteError entrega mensajes visibles claros para el operador'
  );

  // Verificación estática en formularios y servicios críticos
  const historicalModalSrc = fs.readFileSync(path.resolve(root, 'src/components/HistoricalBatchModal.tsx'), 'utf8');
  check(
    !historicalModalSrc.includes('cantidadSacosOKilosAlimento ? Number(cantidadSacosOKilosAlimento) : undefined') &&
      !historicalModalSrc.includes('notas.trim() || undefined') &&
      !historicalModalSrc.includes('lineaGeneticaRaza.trim() || undefined'),
    'HistoricalBatchModal ya no asigna undefined en cantidadSacosOKilosAlimento, notas ni lineaGeneticaRaza'
  );
  check(
    historicalModalSrc.includes('if (result.success)') &&
      historicalModalSrc.includes('onSaved({ offlineQueued: result.offlineQueued })') &&
      historicalModalSrc.includes('setErrorMsg(result.error'),
    'HistoricalBatchModal solo cierra y notifica éxito cuando result.success === true; muestra error visible si falla'
  );

  const inventoryMgmtSrc = fs.readFileSync(path.resolve(root, 'src/pages/InventoryManagement.tsx'), 'utf8');
  check(
    inventoryMgmtSrc.includes('meta?.offlineQueued') &&
      inventoryMgmtSrc.includes('Lote histórico persistido correctamente.'),
    'InventoryManagement diferencia guardado confirmado en línea vs cola offline para lotes históricos'
  );
  check(
    !inventoryMgmtSrc.includes('productOrVaccineName: controlProduct.trim() || undefined') &&
      !inventoryMgmtSrc.includes('customFields: Object.keys(insumoCustomFields).length > 0 ? insumoCustomFields : undefined'),
    'InventoryManagement omite campos opcionales vacíos en insumos, lotes y controles biológicos'
  );

  const inventorySvcSrc = fs.readFileSync(path.resolve(root, 'src/services/inventoryService.ts'), 'utf8');
  const saveHistIdx = inventorySvcSrc.indexOf('static async saveHistoricalBatch');
  const saveHistEnd = inventorySvcSrc.indexOf('static async getHistoricalBatches', saveHistIdx);
  const saveHistBlock = inventorySvcSrc.slice(saveHistIdx, saveHistEnd);
  check(
    saveHistBlock.includes('sanitizeFirestorePayload<HistoricalBatchRecord>') &&
      saveHistBlock.includes('if (isNonRetryableFirestoreError(err))') &&
      saveHistBlock.includes('success: false') &&
      saveHistBlock.includes('formatFirestoreWriteError(err, \'el lote histórico\')'),
    'InventoryService.saveHistoricalBatch sanitiza antes de setDoc y devuelve success: false sin encolar en errores no reintentables'
  );

  const expensesSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/expensesService.ts'), 'utf8');
  const expenseModalSrc = fs.readFileSync(
    path.resolve(root, 'src/components/finance/purchasing/OperatingExpenseModal.tsx'),
    'utf8'
  );
  check(
    expensesSvcSrc.includes('sanitizeFirestorePayload<OperatingExpense>') &&
      expensesSvcSrc.includes('if (isNonRetryableFirestoreError(err))') &&
      expenseModalSrc.includes('if (!result.success)'),
    'ExpensesService y OperatingExpenseModal sanitizan payloads y muestran error visible si Firestore rechaza la escritura'
  );

  const purchasingSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/purchasingService.ts'), 'utf8');
  const financeSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/financeService.ts'), 'utf8');
  const hrSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/humanResourcesService.ts'), 'utf8');
  const salesSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/salesCollectionsService.ts'), 'utf8');
  check(
    purchasingSvcSrc.includes('sanitizeFirestorePayload<PurchaseInvoice>') &&
      purchasingSvcSrc.includes('isNonRetryableFirestoreError(err)') &&
      financeSvcSrc.includes('sanitizeFirestorePayload<PaymentRecord>') &&
      financeSvcSrc.includes('isNonRetryableFirestoreError(e)') &&
      hrSvcSrc.includes('sanitizeFirestorePayload<HumanResourceRecord>') &&
      hrSvcSrc.includes('isNonRetryableFirestoreError(err)') &&
      salesSvcSrc.includes('isNonRetryableFirestoreError(err)'),
    'PurchasingService, FinanceService, HumanResourcesService y SalesCollectionsService aplican sanitización y corte ante errores no reintentables'
  );

  // --------------------------------------------------------------------------
  // CASO 2: firestore.rules para ADMIN y SUPERADMIN sin PIN
  // --------------------------------------------------------------------------
  console.log('\n[CASO 2] Reglas de Firestore: ADMIN y SUPERADMIN en lotes_historicos y colecciones operativas sin PIN');

  const rules = fs.readFileSync(path.resolve(root, 'firestore.rules'), 'utf8');

  let braceDepth = 0;
  for (const ch of rules) {
    if (ch === '{') braceDepth++;
    if (ch === '}') braceDepth--;
  }
  check(braceDepth === 0, 'firestore.rules tiene llaves perfectamente balanceadas');

  const isSuperAdminBlock = rules.slice(rules.indexOf('function isSuperAdmin()'), rules.indexOf('function isAdmin()'));
  const isAdminBlock = rules.slice(rules.indexOf('function isAdmin()'), rules.indexOf('function isVendedor()'));
  check(
    isSuperAdminBlock.includes("request.auth.token.keys().hasAll(['email', 'email_verified'])") &&
      isSuperAdminBlock.includes("data.keys().hasAny(['role'])"),
    'isSuperAdmin() protege acceso a claims email/email_verified y al campo role en /users/{uid}'
  );
  check(
    isAdminBlock.includes('isSuperAdmin()') &&
      isAdminBlock.includes("request.auth.token.role in ['ADMIN', 'SUPERADMIN']") &&
      isAdminBlock.includes("data.role in ['ADMIN', 'SUPERADMIN']"),
    'isAdmin() reconoce tanto a ADMIN como a SUPERADMIN por claims o documento /users/{uid}'
  );

  const lotesHistBlock = extractRuleBlock(rules, 'match /lotes_historicos/{loteId}');
  check(
    lotesHistBlock.includes('allow read: if isAdmin() || isObrero();') &&
      lotesHistBlock.includes('allow create, update: if isAdmin()') &&
      lotesHistBlock.includes('allow delete: if isSuperAdmin();') &&
      !lotesHistBlock.toLowerCase().includes('pin'),
    'lotes_historicos permite read/create/update a ADMIN y SUPERADMIN sin PIN (delete solo SUPERADMIN)'
  );

  const operationalCollections = [
    'match /inventory/{itemId}',
    'match /batches/{batchId}',
    'match /farm_controls/{controlId}',
    'match /ventas_comerciales/{ventaId}',
    'match /cobros_comerciales/{cobroId}',
    'match /gastos_operativos/{expenseId}',
    'match /purchase_invoices/{invoiceId}',
    'match /payments/{paymentId}',
    'match /dual_entities/{entityId}',
    'match /agenda_cobranza/{actividadId}',
  ];

  for (const header of operationalCollections) {
    const block = extractRuleBlock(rules, header);
    check(
      block.length > 0 && block.includes('isAdmin()') && !block.toLowerCase().includes('pin'),
      `Colección operativa ${header} habilitada para ADMIN/SUPERADMIN sin PIN`
    );
  }

  const purchaseInvoicesBlock = extractRuleBlock(rules, 'match /purchase_invoices/{invoiceId}');
  check(
    purchaseInvoicesBlock.includes('incoming().saldoPendienteUSD >= 0') &&
      purchaseInvoicesBlock.includes('incoming().saldoPendienteUSD <= incoming().totalUSD'),
    'purchase_invoices permite compras de CONTADO (saldoPendienteUSD == 0) y CREDITO (<= totalUSD)'
  );

  const supplierTermsBlock = extractRuleBlock(rules, 'match /supplier_terms/{entityId}');
  check(
    supplierTermsBlock.includes("!incoming().keys().hasAny(['notaRiesgoManual'])"),
    'supplier_terms acepta omisión del campo opcional notaRiesgoManual'
  );

  // Confirmar que AdminPinModal solo existe en GovernanceIAM.tsx (gobernanza) y no en módulos operativos
  const govSrc = fs.readFileSync(path.resolve(root, 'src/pages/GovernanceIAM.tsx'), 'utf8');
  const finLedgerSrc = fs.readFileSync(path.resolve(root, 'src/pages/FinancialLedger.tsx'), 'utf8');
  const ventasViewSrc = fs.readFileSync(path.resolve(root, 'src/components/sales/VentasCobranzaView.tsx'), 'utf8');
  check(
    govSrc.includes('AdminPinModal') &&
      !inventoryMgmtSrc.includes('AdminPinModal') &&
      !historicalModalSrc.includes('AdminPinModal') &&
      !finLedgerSrc.includes('AdminPinModal') &&
      !ventasViewSrc.includes('AdminPinModal'),
    'PIN administrativo permanece aislado exclusivamente en Gobernanza IAM (no bloquea cargas operativas)'
  );

  // --------------------------------------------------------------------------
  // CASO 3: BcvFeederService sin escrituras Firestore no autorizadas ni spam
  // --------------------------------------------------------------------------
  console.log('\n[CASO 3] BcvFeederService: caché local IndexedDB sin permission-denied repetido');

  const bcvSvcSrc = fs.readFileSync(path.resolve(root, 'src/services/bcvFeederService.ts'), 'utf8');
  const syncStart = bcvSvcSrc.indexOf('static async syncLatestRate');
  const syncEnd = bcvSvcSrc.indexOf('static async fetchRateForDate', syncStart);
  const syncBlock = bcvSvcSrc.slice(syncStart, syncEnd);
  check(
    !syncBlock.includes('setDoc('),
    'BcvFeederService.syncLatestRate NO intenta escribir en Firestore (cero setDoc cliente)'
  );

  // Prueba en vivo controlada de syncLatestRate y recordHistoricalRate
  BcvFeederService.resetPermissionGuards();

  const cacheMap = new Map<string, unknown>();
  let enqueueCalls = 0;
  const origGetCachedItem = offlineSyncEngine.getCachedItem.bind(offlineSyncEngine);
  const origSetCachedItem = offlineSyncEngine.setCachedItem.bind(offlineSyncEngine);
  const origEnqueueMutation = offlineSyncEngine.enqueueMutation.bind(offlineSyncEngine);
  const origFetch = globalThis.fetch;
  const origWarn = console.warn;
  const origError = console.error;
  const capturedPermLogs: string[] = [];

  try {
    (offlineSyncEngine as any).getCachedItem = async (key: string) => cacheMap.get(key) ?? null;
    (offlineSyncEngine as any).setCachedItem = async (key: string, val: unknown) => {
      cacheMap.set(key, val);
    };
    (offlineSyncEngine as any).enqueueMutation = async () => {
      enqueueCalls++;
      return 'mock-mut';
    };

    globalThis.fetch = (async () =>
      ({
        ok: true,
        json: async () => ({
          success: true,
          rate: 56.7891,
          date: '2026-12-28',
          source: 'BCV Oficial Test Mock',
        }),
      }) as unknown as Response) as typeof fetch;

    console.warn = (...args: unknown[]) => {
      const text = args.map(String).join(' ');
      if (text.toLowerCase().includes('permission')) capturedPermLogs.push(text);
    };
    console.error = (...args: unknown[]) => {
      const text = args.map(String).join(' ');
      if (text.toLowerCase().includes('permission')) capturedPermLogs.push(text);
    };

    const r1 = await BcvFeederService.syncLatestRate(true);
    const r2 = await BcvFeederService.syncLatestRate(false);

    check(
      r1.success === true && r1.rate === 56.7891 && r2.success === true && r2.rate === 56.7891,
      'BcvFeederService.syncLatestRate obtiene tasa de /api/fetchBCVRate y responde desde caché local IndexedDB',
      `r1=${r1.rate}, r2=${r2.rate}`
    );
    check(
      enqueueCalls === 0 && capturedPermLogs.length === 0,
      'BcvFeederService.syncLatestRate genera 0 encolados offline y 0 errores permission-denied en consola'
    );
    check(
      bcvSvcSrc.includes('if (isFirestorePermissionError(err) || isNonRetryableFirestoreError(err))') &&
        bcvSvcSrc.includes('this.firestoreHistoryWriteDenied = true;'),
      'BcvFeederService.recordHistoricalRate corta de inmediato ante permission-denied sin encolar ni spamear consola'
    );
  } finally {
    (offlineSyncEngine as any).getCachedItem = origGetCachedItem;
    (offlineSyncEngine as any).setCachedItem = origSetCachedItem;
    (offlineSyncEngine as any).enqueueMutation = origEnqueueMutation;
    globalThis.fetch = origFetch;
    console.warn = origWarn;
    console.error = origError;
    BcvFeederService.resetPermissionGuards();
  }

  console.log('\n====================================================================');
  console.log(`RESULTADO SUITE CARGA HISTÓRICA & BCV: ${passed} PASS / ${failed} FAIL`);
  console.log('====================================================================');
  assert.equal(failed, 0, `${failed} verificaciones fallaron en test-historical-load-and-bcv.ts`);
}

runSuite().catch((err) => {
  console.error('Fallo fatal en test-historical-load-and-bcv:', err);
  process.exit(1);
});
