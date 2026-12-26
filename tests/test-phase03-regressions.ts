/**
 * Suite de Regresión Fase 0.3 — Dinero (IEEE 754), Compresión Offline RLE,
 * Alertas de Arranque por Rol, Claves/Modelos Gemini, Matriz Fabi y pngjs.
 */

import { calculateAvianBatch, calculatePorcineBatch } from '../src/services/inventoryService';
import { compressPayloadRle, decompressPayloadRle } from '../src/services/offlineSyncEngine';
import {
  buildStartupAlertDigest,
  canRoleAccessPayableAlerts,
  shouldAutoOpenStartupAlertsModal,
} from '../src/services/supplyAlertService';
import {
  FABI_CANDIDATE_MODELS,
  isValidGeminiApiKey,
  OCR_VISION_CANDIDATE_MODELS,
} from '../server/geminiConfig';
import { normalizeQuery, queryFabiKnowledgeMatrix } from '../src/services/fabiKnowledgeMatrix';
import type { PurchaseInvoice } from '../src/types/purchasing';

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
    throw new Error(`Fallo en regresión Fase 0.3: ${title}`);
  }
}

async function run() {
  console.log('===================================================================');
  console.log('  REGRESIÓN FASE 0.3 — DINERO, RLE OFFLINE, ALERTAS, AGENTES, PNG  ');
  console.log('===================================================================');

  // 1. Redondeo exacto IEEE 754 en Avícola y Porcino (antes: 8027.92 con toFixed(2))
  const avianCase = calculateAvianBatch({
    daysInCycle: 34,
    grossWeightKg: 1845.5,
    tipoIngreso: 'NACIMIENTO_INTERNO',
    precioFacturableUsdPorKg: 4.35,
  });
  assert(
    avianCase.isValid && avianCase.billableAmountUSD === 8027.93,
    'Avícola 1845.5 kg × $4.35/kg redondea exactamente a $8027.93 (centsRound)',
    `esperado=8027.93, obtenido=${avianCase.billableAmountUSD}`
  );

  // Caso porcino límite .xx5: peso bruto 100.50 - merma 18.00 = 82.50 kg × $6.05/kg = 499.125 -> 499.13
  // Costo alimento: 3 sacos × $40.005 = 120.015 -> 120.02
  const porcineCase = calculatePorcineBatch({
    daysInCycle: 90,
    grossWeightKg: 100.5,
    deduccionMermaKg: 18.0,
    tipoIngreso: 'NACIMIENTO_INTERNO',
    precioFacturableNetoUsdPorKg: 6.05,
    feedSacksConsumed: 3,
    precioSacoAlimentoUsd: 40.005,
  });
  assert(
    porcineCase.isValid &&
      porcineCase.netWeightKg === 82.5 &&
      porcineCase.billableAmountUSD === 499.13 &&
      porcineCase.feedCostUSD === 120.02,
    'Porcino .xx5 redondea exactamente netWeight=82.5, billable=499.13, feedCost=120.02',
    `net=${porcineCase.netWeightKg}, billable=${porcineCase.billableAmountUSD}, feed=${porcineCase.feedCostUSD}`
  );

  // 2. Compresión / Descompresión RLE sin corrupción en tildes (~, ~~, ~~~, ~4~)
  const rleTestPayloads = [
    { note: 'Rango ~~ prueba ~~~ fin' },
    { note: '~', double: '~~', triple: '~~~', markerLike: '~4~ ~9a ~~3~~' },
    { text: 'aaaa~~bbbb~~~cccc~~~~~dddd', amount: 8027.93 },
    { empty: '', single: '~', escaped: '~0~ ~1~ ~2~' },
  ];
  for (const payload of rleTestPayloads) {
    const rawJson = JSON.stringify(payload);
    const compressed = compressPayloadRle(rawJson);
    const decompressed = decompressPayloadRle(compressed);
    assert(
      decompressed === rawJson,
      `RLE round-trip exacto para payload con tildes: ${rawJson}`,
      `compressed=${compressed}`
    );
  }

  // 3. Alertas de Arranque: bloqueo de CxP para USUARIO y OBRERO; apertura con inventario vacío
  assert(
    canRoleAccessPayableAlerts('ADMIN') &&
      canRoleAccessPayableAlerts('SUPERADMIN') &&
      !canRoleAccessPayableAlerts('OBRERO') &&
      !canRoleAccessPayableAlerts('USUARIO') &&
      !canRoleAccessPayableAlerts(undefined),
    'canRoleAccessPayableAlerts autoriza únicamente ADMIN y SUPERADMIN (bloquea USUARIO y OBRERO)',
    'ADMIN=true, SUPERADMIN=true, OBRERO=false, USUARIO=false, undefined=false'
  );

  const overdueInvoice: PurchaseInvoice = {
    id: 'inv-test-overdue',
    numeroFacturaProveedor: 'FAC-001',
    proveedorId: 'prov-1',
    proveedorNombre: 'Alimentos Apure CA',
    proveedorRif: 'J-12345678-9',
    fechaEmision: '2026-11-01',
    fechaVencimiento: '2026-12-01',
    estadoPago: 'PENDIENTE',
    monedaOriginal: 'USD',
    tasaBcv: 50,
    subtotalUSD: 500,
    impuestosUSD: 0,
    totalUSD: 500,
    totalVES: 25000,
    montoPagadoUSD: 0,
    saldoPendienteUSD: 500,
    items: [],
    condicionesAplicadas: {
      diasCalle: 15,
      diasGracia: 0,
      aplicaMora: true,
      tasaMoraPorcentaje: 2,
      periodicidadMora: 'MENSUAL',
      penalizacionFijaUSD: 0,
    },
    creadoEn: Date.now(),
    creadoPor: 'admin',
  };
  const digestEmptyInventory = buildStartupAlertDigest([], new Map(), [overdueInvoice], '2026-12-25');
  const totalAlerts =
    digestEmptyInventory.insumosCriticosRojos.length +
    digestEmptyInventory.insumosAlertaAmarillos.length +
    digestEmptyInventory.facturasVencidasRojas.length +
    digestEmptyInventory.facturasPorVencerAmarillas.length;

  const modalDecision = shouldAutoOpenStartupAlertsModal({
    autoOpenOnStartup: true,
    hasEvaluatedInitial: false,
    initialSyncSettled: true,
    totalAlertCount: totalAlerts,
    isSnoozed: false,
    alreadySeenToday: false,
  });
  assert(
    digestEmptyInventory.facturasVencidasRojas.length === 1 && modalDecision.shouldOpen === true,
    'Modal de alertas se abre automáticamente con factura vencida aunque items.length === 0',
    `facturasVencidas=${digestEmptyInventory.facturasVencidasRojas.length}, shouldOpen=${modalDecision.shouldOpen}`
  );

  // 4. Claves Gemini (AIzaSy y AQ.) y catálogo de modelos sin deprecados
  const fakeAiza = 'AIzaSy' + 'A'.repeat(33);
  const fakeAq = 'AQ.' + 'B'.repeat(32);
  assert(
    isValidGeminiApiKey(fakeAiza) &&
      isValidGeminiApiKey(fakeAq) &&
      !isValidGeminiApiKey('') &&
      !isValidGeminiApiKey('short-key'),
    'isValidGeminiApiKey acepta prefijos AIzaSy y AQ. y rechaza claves vacías/cortas',
    'AIzaSy=true, AQ.=true, empty=false, short=false'
  );

  const allModels = [...FABI_CANDIDATE_MODELS, ...OCR_VISION_CANDIDATE_MODELS];
  const deprecatedFound = allModels.filter(
    (m) => m.includes('1.5') || m.includes('2.0') || m.includes('3.8') || m.includes('flash-latest')
  );
  assert(
    deprecatedFound.length === 0 && allModels.length >= 2,
    'Catálogo de modelos Gemini libre de modelos retirados (1.5/2.0) o inexistentes (3.8)',
    `models=${JSON.stringify([...new Set(allModels)])}`
  );

  // 5. Cobertura Fabi 11/11 en matriz local (incluye los 2 casos antes fallidos)
  const respTareas = queryFabiKnowledgeMatrix('¿Cómo veo mis tareas pendientes?', 'OBRERO', 'PANEL_CONTROL');
  const respCriticos = queryFabiKnowledgeMatrix('¿Cómo calibrar los niveles críticos de insumos?', 'ADMIN', 'COMPRAS_CXP');
  assert(
    normalizeQuery(respTareas).includes('tarea') && normalizeQuery(respCriticos).includes('critico'),
    'Matriz local Fabi resuelve tareas pendientes y calibración de niveles críticos',
    'Ambos casos antes fallidos ahora entregan guía específica.'
  );

  // 6. Dependencia pngjs importable oficialmente
  const { PNG } = await import('pngjs');
  const png = new PNG({ width: 2, height: 2 });
  assert(
    typeof PNG === 'function' && png.width === 2 && png.height === 2,
    'Dependencia pngjs declarada en package.json e importable en tiempo de ejecución',
    `width=${png.width}, height=${png.height}`
  );

  console.log('===================================================================');
  console.log(`  FASE 0.3 CERTIFICADA: ${passed}/${total} PRUEBAS PASS`);
  console.log('===================================================================');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
