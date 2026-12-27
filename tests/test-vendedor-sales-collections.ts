/**
 * Suite de Pruebas de Integración y Seguridad — Rol VENDEDOR y Módulo Ventas y Cobranza
 * Valida:
 * 1. Cliente nuevo (PRIMERA_VEZ), segunda venta (RECURRENTE) y cliente antiguo desde dual_entities (RECURRENTE).
 * 2. Visitas, llamadas y pagos planificados: cálculo automático de atraso (ATRASADO vs COBRADO_AL_DIA)
 *    y generación automática de plan de pagos (CONTADO, CREDITO, CUOTAS con inicial) con centsRound.
 * 3. Aislamiento estricto RBAC/ABAC en firestore.rules y storage.rules: VENDEDOR bloqueado de
 *    Finanzas BCV, Biomasa/Lotes, Inventario, Compras/CxP, RRHH, CRM WhatsApp, OCR, IAM,
 *    campos inmutables de ventas y registros/comprobantes de otros vendedores.
 * 4. Consolidación de evolución por vendedor para CRM (nombre, teléfono, condición cliente,
 *    recuperación %, cobros al día/atrasados, cuotas vencidas y visitas/llamadas).
 * 5. Validación obligatoria del campo teléfono al crear usuarios con rol VENDEDOR (HTTP 400 si falta).
 * 6. Deduplicación offline y fusión live/pending sin duplicados al reconectar.
 * 7. Aislamiento estricto del asistente Fabi para VENDEDOR (contexto sanitizado + barreras RBAC).
 */

import fs from 'fs';
import path from 'path';
import {
  COLLECTIONS_COLLECTION,
  SALES_COLLECTION,
  SalesCollectionsService,
  applyPaymentToSale,
  buildSellerEvolutionSummaries,
  computeInstallmentDelayStatus,
  deduplicateOfflineOperations,
  determineClientCondition,
  evaluateSaleCollectionStatus,
  generatePaymentSchedule,
  mergeLiveAndPendingRecords,
  normalizeRifCedula,
} from '../src/services/salesCollectionsService';
import { offlineSyncEngine } from '../src/services/offlineSyncEngine';
import { centsRound } from '../src/services/financialAnalyticsService';
import { validateCreateUserInput, validatePhoneField } from '../server/createUserAccount';
import { generateSecureTemporaryPassword } from '../src/utils/passwordPolicy';
import {
  FabiLiveOperationalSnapshot,
  buildScreenContext,
  buildUserContext,
  sanitizeLiveContextByRole,
} from '../src/services/fabiContextBuilder';
import {
  buildFabiSystemPrompt,
  evaluateFabiSafetyAndBoundary,
} from '../src/services/fabiKnowledgeMatrix';
import { generateFabiLocalResponse } from '../src/services/fabiOfflineEngine';
import {
  AgendaCobranzaItem,
  ClienteBasico,
  CobroComercial,
  VentaComercial,
} from '../src/types/salesCollections';
import { DualEntity } from '../src/types/finance';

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
    throw new Error(`Fallo en suite VENDEDOR/Ventas: ${title}`);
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
  console.log('  SUITE VENDEDOR & VENTAS/COBRANZA — DOMINIO, OFFLINE, RBAC Y CRM  ');
  console.log('===================================================================');

  // =========================================================================
  // CASO 1: Cliente nuevo (PRIMERA_VEZ), segunda venta (RECURRENTE) y cliente antiguo dual_entities (RECURRENTE)
  // =========================================================================
  console.log('\n--- [Caso 1] Detección automática PRIMERA_VEZ vs RECURRENTE ---');

  const legacyDualEntities: DualEntity[] = [
    {
      id: 'ent_antiguo_01',
      name: 'Distribuidora Llano Viejo C.A.',
      rifCedula: 'J-30123456-7',
      roles: ['CLIENTE'],
      city: 'San Fernando de Apure',
      address: 'Av. Carabobo',
      phone: '+58 414-0001122',
      balanceUSD: 850,
      balanceVES: 44540,
      lastUpdatedTimestamp: Date.now(),
    },
  ];

  const basicDirectoryFromLegacy: ClienteBasico[] = [
    {
      id: 'ent_antiguo_01',
      name: 'Distribuidora Llano Viejo C.A.',
      rifCedula: 'J-30123456-7',
      city: 'San Fernando de Apure',
      phone: '+58 414-0001122',
      source: 'DUAL_ENTITY',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
  ];

  // 1A. Cliente totalmente nuevo => PRIMERA_VEZ
  const condNuevo = determineClientCondition({
    clienteId: 'cli_nuevo_01',
    rifCedula: 'V-19888777',
    isNewClient: true,
    existingDirectory: basicDirectoryFromLegacy,
    existingSales: [],
    existingDualEntities: legacyDualEntities,
  });
  assert(
    condNuevo === 'PRIMERA_VEZ',
    'Cliente nuevo sin ventas previas ni presencia en dual_entities se marca PRIMERA_VEZ',
    `condicion=${condNuevo}`
  );

  // 1B. Segunda venta al mismo cliente => RECURRENTE
  const condSegundaVenta = determineClientCondition({
    clienteId: 'cli_nuevo_01',
    rifCedula: 'v19888777',
    isNewClient: false,
    existingDirectory: [
      ...basicDirectoryFromLegacy,
      {
        id: 'cli_nuevo_01',
        name: 'Carnicería El Paso',
        rifCedula: 'V-19888777',
        source: 'VENDEDOR',
        createdAt: '2026-12-26T09:00:00.000Z',
        updatedAt: '2026-12-26T09:00:00.000Z',
      },
    ],
    existingSales: [{ clienteId: 'cli_nuevo_01', clienteRifCedula: 'V-19888777' }],
  });
  assert(
    condSegundaVenta === 'RECURRENTE' && normalizeRifCedula('v-19888777') === 'V19888777',
    'Segunda venta al mismo cliente se marca automáticamente RECURRENTE',
    `condicion=${condSegundaVenta}`
  );

  // 1C. Cliente antiguo existente en dual_entities (poblamiento inicial) => RECURRENTE desde su primera venta
  const condAntiguo = determineClientCondition({
    clienteId: 'ent_antiguo_01',
    rifCedula: 'J-30123456-7',
    isNewClient: false,
    existingDirectory: basicDirectoryFromLegacy,
    existingSales: [],
    existingDualEntities: legacyDualEntities,
  });
  const condAntiguoByRifEvenIfFlagNew = determineClientCondition({
    rifCedula: 'j301234567',
    isNewClient: true,
    existingDirectory: basicDirectoryFromLegacy,
    existingSales: [],
    existingDualEntities: legacyDualEntities,
  });
  assert(
    condAntiguo === 'RECURRENTE' && condAntiguoByRifEvenIfFlagNew === 'RECURRENTE',
    'Cliente preexistente en dual_entities / clientes_directorio_basico NUNCA se marca PRIMERA_VEZ',
    `desdeDirectorio=${condAntiguo}, porRifLegacy=${condAntiguoByRifEvenIfFlagNew}`
  );

  // =========================================================================
  // CASO 2: Plan de pagos automático, cálculo de atrasos y aplicación de cobros
  // =========================================================================
  console.log('\n--- [Caso 2] Plan de pagos automático, atrasos y cobros ---');

  // 2A. Atraso calculado automáticamente comparando fecha planificada vs fecha real
  const cobroAlDia = computeInstallmentDelayStatus('2026-12-20', '2026-12-20', '2026-12-26');
  const cobroAnticipado = computeInstallmentDelayStatus('2026-12-20', '2026-12-18', '2026-12-26');
  const cobroAtrasado = computeInstallmentDelayStatus('2026-12-20', '2026-12-25', '2026-12-26');
  const cuotaVencidaSinCobro = computeInstallmentDelayStatus('2026-12-20', undefined, '2026-12-26');
  const cuotaPendienteFutura = computeInstallmentDelayStatus('2026-12-30', undefined, '2026-12-26');

  assert(
    cobroAlDia.estado === 'COBRADO_AL_DIA' &&
      cobroAlDia.diasAtraso === 0 &&
      cobroAnticipado.estado === 'COBRADO_AL_DIA' &&
      cobroAnticipado.diasAtraso === 0,
    'Cobro en o antes de la fecha planificada queda COBRADO_AL_DIA (0 días atraso)',
    `enFecha=${cobroAlDia.estado}/${cobroAlDia.diasAtraso}d, anticipado=${cobroAnticipado.estado}/${cobroAnticipado.diasAtraso}d`
  );
  assert(
    cobroAtrasado.estado === 'ATRASADO' &&
      cobroAtrasado.diasAtraso === 5 &&
      cuotaVencidaSinCobro.estado === 'ATRASADO' &&
      cuotaVencidaSinCobro.diasAtraso === 6 &&
      cuotaPendienteFutura.estado === 'PENDIENTE' &&
      cuotaPendienteFutura.diasAtraso === 0,
    'Cobro posterior o cuota vencida se marca ATRASADO con días exactos; futura queda PENDIENTE',
    `cobroAtrasado=${cobroAtrasado.diasAtraso}d, vencidaSinCobro=${cuotaVencidaSinCobro.diasAtraso}d, futura=${cuotaPendienteFutura.estado}`
  );

  // 2B. Generación automática de plan de pagos para CUOTAS con inicial (suma exacta centsRound)
  const planCuotas = generatePaymentSchedule({
    modalidadVenta: 'CUOTAS',
    montoTotalUSD: 1000,
    fechaVenta: '2026-12-01',
    montoInicialUSD: 250,
    numeroCuotas: 3,
    fechasCuotas: ['2026-12-10', '2026-12-20', '2027-01-05'],
  });
  const sumaPlan = centsRound(planCuotas.reduce((acc, c) => acc + c.montoPlanificadoUSD, 0));
  assert(
    planCuotas.length === 4 &&
      planCuotas[0].numero === 0 &&
      planCuotas[0].montoPlanificadoUSD === 250 &&
      sumaPlan === 1000 &&
      planCuotas[1].fechaPlanificada === '2026-12-10' &&
      planCuotas[3].fechaPlanificada === '2027-01-05',
    'Venta por CUOTAS con inicial genera plan automático exacto al centavo (Inicial + 3 cuotas = $1000.00)',
    `items=${planCuotas.length}, suma=$${sumaPlan.toFixed(2)}`
  );

  // 2C. Venta de CONTADO y CREDITO
  const planContado = generatePaymentSchedule({
    modalidadVenta: 'CONTADO',
    montoTotalUSD: 350.55,
    fechaVenta: '2026-12-26',
  });
  const planCredito = generatePaymentSchedule({
    modalidadVenta: 'CREDITO',
    montoTotalUSD: 500,
    fechaVenta: '2026-12-01',
    fechaVencimiento: '2026-12-31',
  });
  assert(
    planContado.length === 1 &&
      planContado[0].montoPlanificadoUSD === 350.55 &&
      planCredito.length === 1 &&
      planCredito[0].fechaPlanificada === '2026-12-31',
    'Modalidades CONTADO y CREDITO generan su plan de pagos automático exacto',
    `contado=$${planContado[0].montoPlanificadoUSD}, creditoVence=${planCredito[0].fechaPlanificada}`
  );

  // 2D. Aplicación de cobros reales (al día y atrasado) actualizando saldo y puntualidad
  const saleBase: VentaComercial = {
    id: 'vta_test_001',
    vendedorUid: 'uid_vend_1',
    vendedorNombre: 'Luis Vendedor',
    vendedorTelefono: '+58 414-5551122',
    registradoEn: '2026-12-01T08:30:00.000Z',
    clienteId: 'cli_nuevo_01',
    clienteNombre: 'Carnicería El Paso',
    clienteRifCedula: 'V-19888777',
    condicionCliente: 'PRIMERA_VEZ',
    productoNombre: 'Cerdo en canal (catálogo pendiente)',
    cantidad: 200,
    unidad: 'kg',
    precioUnitarioUSD: 5,
    montoTotalUSD: 1000,
    fechaVenta: '2026-12-01',
    modalidadVenta: 'CUOTAS',
    montoInicialUSD: 250,
    numeroCuotas: 3,
    planPagos: planCuotas,
    montoCobradoUSD: 0,
    saldoPendienteUSD: 1000,
    estadoCobranza: evaluateSaleCollectionStatus(planCuotas, 0, 1000, '2026-12-01'),
  };

  // Pago 1: Inicial al día (2026-12-01)
  const step1 = applyPaymentToSale(saleBase, {
    montoCobradoUSD: 250,
    fechaCobro: '2026-12-01',
    horaCobro: '09:15',
    metodoPago: 'EFECTIVO_USD',
    cuotaNumero: 0,
    referencia: 'REC-001',
  });
  assert(
    step1.cobroRecord.estadoPuntualidad === 'COBRADO_AL_DIA' &&
      step1.cobroRecord.diasAtraso === 0 &&
      step1.updatedSale.montoCobradoUSD === 250 &&
      step1.updatedSale.saldoPendienteUSD === 750 &&
      step1.updatedSale.estadoCobranza === 'PARCIAL',
    'Cobro de inicial en fecha actualiza saldo a $750.00 y marca COBRADO_AL_DIA',
    `puntualidad=${step1.cobroRecord.estadoPuntualidad}, saldo=$${step1.updatedSale.saldoPendienteUSD}`
  );

  // Pago 2: Cuota 1 (planificada 2026-12-10) cobrada tarde el 2026-12-14 (+4 días atraso)
  const step2 = applyPaymentToSale(step1.updatedSale, {
    montoCobradoUSD: 250,
    fechaCobro: '2026-12-14',
    horaCobro: '14:40',
    metodoPago: 'PAGO_MOVIL',
    cuotaNumero: 1,
    referencia: 'PM-998877',
    comprobanteUrl: 'https://storage.googleapis.com/puro-apure-erp/ventas_comprobantes/uid_vend_1/vta_test_001/comp_1.jpg',
    comprobanteNombre: 'comp_1.jpg',
  });
  assert(
    step2.cobroRecord.estadoPuntualidad === 'ATRASADO' &&
      step2.cobroRecord.diasAtraso === 4 &&
      step2.cobroRecord.horaCobro === '14:40' &&
      step2.cobroRecord.metodoPago === 'PAGO_MOVIL' &&
      step2.updatedSale.montoCobradoUSD === 500 &&
      step2.updatedSale.saldoPendienteUSD === 500,
    'Cobro posterior a fecha planificada registra atraso automático (+4 días), hora, método y comprobante',
    `puntualidad=${step2.cobroRecord.estadoPuntualidad} (${step2.cobroRecord.diasAtraso}d), saldo=$${step2.updatedSale.saldoPendienteUSD}`
  );

  // Venta de contado cobrada completa => SALDADO
  const saleContado: VentaComercial = {
    ...saleBase,
    id: 'vta_contado_002',
    clienteId: 'ent_antiguo_01',
    clienteNombre: 'Distribuidora Llano Viejo C.A.',
    clienteRifCedula: 'J-30123456-7',
    condicionCliente: 'RECURRENTE',
    montoTotalUSD: 350.55,
    modalidadVenta: 'CONTADO',
    planPagos: planContado,
    montoCobradoUSD: 0,
    saldoPendienteUSD: 350.55,
    estadoCobranza: 'PENDIENTE',
  };
  const stepContado = applyPaymentToSale(saleContado, {
    montoCobradoUSD: 350.55,
    fechaCobro: '2026-12-26',
    horaCobro: '11:00',
    metodoPago: 'ZELLE',
  });
  assert(
    stepContado.updatedSale.estadoCobranza === 'SALDADO' &&
      stepContado.updatedSale.saldoPendienteUSD === 0 &&
      stepContado.cobroRecord.estadoPuntualidad === 'COBRADO_AL_DIA',
    'Venta de CONTADO cobrada íntegramente transiciona a estado SALDADO ($0.00 pendiente)',
    `estado=${stepContado.updatedSale.estadoCobranza}, saldo=$${stepContado.updatedSale.saldoPendienteUSD}`
  );

  // =========================================================================
  // CASO 3: Aislamiento estricto RBAC/ABAC en firestore.rules y storage.rules
  // =========================================================================
  console.log('\n--- [Caso 3] Reglas de Seguridad Firestore y Storage para VENDEDOR ---');

  const fsRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const stRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');

  assert(
    fsRules.includes('function isVendedor()') &&
      fsRules.includes("incoming().role != 'VENDEDOR' ||") &&
      fsRules.includes('isValidPhone(incoming().telefono)'),
    'firestore.rules define isVendedor() y exige teléfono válido obligatorio para usuarios VENDEDOR',
    'Jerarquía USUARIO < OBRERO < VENDEDOR < ADMIN < SUPERADMIN aplicada en reglas.'
  );

  // Colecciones PROHIBIDAS para lectura de VENDEDOR
  const forbiddenForVendedorRead = [
    'match /payments/{paymentId}',
    'match /batches/{batchId}',
    'match /lotes_historicos/{loteId}',
    'match /farm_controls/{controlId}',
    'match /inventory/{itemId}',
    'match /supply_alert_configs/{itemId}',
    'match /purchase_invoices/{invoiceId}',
    'match /supplier_terms/{entityId}',
    'match /dual_entities/{entityId}',
    'match /human_resources/{employeeId}',
    'match /whatsapp_lineas/{lineaId}',
    'match /whatsapp_mensajes/{msgId}',
    'match /pagos_reportados_ocr/{pagoId}',
    'match /gastos_operativos/{expenseId}',
    'match /system_schemas/{schemaId}',
  ];
  for (const header of forbiddenForVendedorRead) {
    const block = extractMatchBlock(fsRules, header);
    const readLineMatch = block.match(/allow\s+(?:read|get|list)[^;]*;/g) || [];
    const allowsVendedorOrSignedIn = readLineMatch.some(
      (line) => line.includes('isVendedor()') || line.includes('isSignedIn()')
    );
    assert(
      block.length > 0 && readLineMatch.length > 0 && !allowsVendedorOrSignedIn,
      `firestore.rules BLOQUEA lectura de ${header} para rol VENDEDOR`,
      readLineMatch.join(' ').trim()
    );
  }

  // Aislamiento entre vendedores en ventas_comerciales, cobros_comerciales y agenda_cobranza
  const ventasBlock = extractMatchBlock(fsRules, 'match /ventas_comerciales/{ventaId}');
  assert(
    ventasBlock.includes('allow get, list: if isAdmin() || (isVendedor() && resource.data.vendedorUid == request.auth.uid);') &&
      ventasBlock.includes('incoming().vendedorUid == existing().vendedorUid') &&
      ventasBlock.includes('incoming().productoNombre == existing().productoNombre') &&
      ventasBlock.includes('incoming().montoTotalUSD == existing().montoTotalUSD') &&
      ventasBlock.includes('incoming().modalidadVenta == existing().modalidadVenta') &&
      ventasBlock.includes('incoming().condicionCliente == existing().condicionCliente') &&
      ventasBlock.includes('affectedKeys().hasOnly(['),
    'ventas_comerciales aísla por vendedorUid y bloquea edición de campos núcleo inmutables por VENDEDOR',
    'Solo planPagos/cobranza actualizable; vendedor/fecha/cliente/producto/modalidad inmutables.'
  );

  const cobrosBlock = extractMatchBlock(fsRules, 'match /cobros_comerciales/{cobroId}');
  assert(
    cobrosBlock.includes('allow get, list: if isAdmin() || (isVendedor() && resource.data.vendedorUid == request.auth.uid);') &&
      cobrosBlock.includes('allow update: if isAdmin();'),
    'cobros_comerciales restringe lectura/creación al propio vendedorUid y bloquea edición por VENDEDOR',
    'Aislamiento de cobros entre vendedores verificado.'
  );

  const agendaBlock = extractMatchBlock(fsRules, 'match /agenda_cobranza/{actividadId}');
  assert(
    agendaBlock.includes('allow get, list: if isAdmin() || (isVendedor() && resource.data.vendedorUid == request.auth.uid);') &&
      agendaBlock.includes('existing().vendedorUid == request.auth.uid'),
    'agenda_cobranza restringe visitas/llamadas estrictamente al propio vendedorUid',
    'Aislamiento de agenda entre vendedores verificado.'
  );

  const dirBasicoBlock = extractMatchBlock(fsRules, 'match /clientes_directorio_basico/{clienteId}');
  assert(
    dirBasicoBlock.includes('allow read: if isAdmin() || isVendedor();') &&
      dirBasicoBlock.includes("!incoming().keys().hasAny(['balanceUSD', 'balanceVES', 'balancePorCobrarUSD', 'balancePorPagarUSD'])"),
    'clientes_directorio_basico permite consulta básica al VENDEDOR prohibiendo campos de saldos financieros',
    'Cero exposición de saldos/deudas en directorio básico.'
  );

  // Storage rules: comprobantes aislados por vendedorUid y <= 5MB imagen/PDF
  const stComprobantesBlock = extractMatchBlock(
    stRules,
    'match /ventas_comprobantes/{vendedorUid}/{ventaId}/{fileId}'
  );
  assert(
    stComprobantesBlock.includes('isRootOrAdmin() ||') &&
      stComprobantesBlock.includes('request.auth.uid == vendedorUid') &&
      stComprobantesBlock.includes('request.resource.size <= 5 * 1024 * 1024') &&
      stComprobantesBlock.includes("request.resource.contentType == 'application/pdf'"),
    'storage.rules aísla comprobantes por /{vendedorUid}/ con límite 5 MB (imagen/PDF) y lectura ADMIN',
    'Ningún vendedor accede a comprobantes de otro vendedor.'
  );

  // =========================================================================
  // CASO 4: Consolidación CRM de evolución de cobranza por vendedor
  // =========================================================================
  console.log('\n--- [Caso 4] Seguimiento consolidado por vendedor para CRM (ADMIN) ---');

  const agendaItems: AgendaCobranzaItem[] = [
    {
      id: 'agd_1',
      vendedorUid: 'uid_vend_1',
      vendedorNombre: 'Luis Vendedor',
      clienteId: 'cli_nuevo_01',
      clienteNombre: 'Carnicería El Paso',
      ventaId: 'vta_test_001',
      tipo: 'VISITA',
      fechaPlanificada: '2026-12-10',
      estado: 'REALIZADA',
      resultado: 'Cliente prometió pago cuota 1 el lunes',
      registradoEn: '2026-12-09T10:00:00.000Z',
    },
    {
      id: 'agd_2',
      vendedorUid: 'uid_vend_1',
      vendedorNombre: 'Luis Vendedor',
      clienteId: 'cli_nuevo_01',
      clienteNombre: 'Carnicería El Paso',
      ventaId: 'vta_test_001',
      tipo: 'LLAMADA',
      fechaPlanificada: '2026-12-21',
      estado: 'PLANIFICADA',
      registradoEn: '2026-12-20T09:00:00.000Z',
    },
  ];

  const summaries = buildSellerEvolutionSummaries(
    [
      {
        uid: 'uid_vend_1',
        displayName: 'Luis Vendedor',
        email: 'luis@puroapure.test',
        telefono: '+58 414-5551122',
        role: 'VENDEDOR',
      },
      {
        uid: 'uid_vend_2',
        displayName: 'Ana Ventas',
        email: 'ana@puroapure.test',
        telefono: '+58 424-7778899',
        role: 'VENDEDOR',
      },
    ],
    [step2.updatedSale, stepContado.updatedSale],
    [step1.cobroRecord, step2.cobroRecord, stepContado.cobroRecord],
    agendaItems,
    '2026-12-26'
  );

  const luisSummary = summaries.find((s) => s.vendedorUid === 'uid_vend_1');
  const anaSummary = summaries.find((s) => s.vendedorUid === 'uid_vend_2');

  assert(
    Boolean(luisSummary) &&
      luisSummary!.vendedorTelefono === '+58 414-5551122' &&
      luisSummary!.totalVentasCount === 2 &&
      luisSummary!.montoVendidoUSD === 1350.55 &&
      luisSummary!.montoCobradoUSD === 850.55 &&
      luisSummary!.saldoPendienteUSD === 500 &&
      luisSummary!.clientesPrimeraVez === 1 &&
      luisSummary!.clientesRecurrentes === 1 &&
      luisSummary!.cobrosAlDia === 2 &&
      luisSummary!.cobrosAtrasados === 1 &&
      luisSummary!.cuotasPendientesVencidas === 1 &&
      luisSummary!.visitasPlanificadas === 1 &&
      luisSummary!.visitasRealizadas === 1 &&
      luisSummary!.llamadasPlanificadas === 1 &&
      Boolean(anaSummary) &&
      anaSummary!.vendedorTelefono === '+58 424-7778899' &&
      anaSummary!.totalVentasCount === 0,
    'CRM consolida evolución exacta por vendedor (teléfono, ventas, cobros al día/atrasados, cuotas vencidas y agenda)',
    `Luis: vendido=$${luisSummary?.montoVendidoUSD}, cobrado=$${luisSummary?.montoCobradoUSD} (${luisSummary?.porcentajeRecuperacion}%), vencidas=${luisSummary?.cuotasPendientesVencidas}`
  );

  // =========================================================================
  // CASO 5: Validación obligatoria de teléfono al crear VENDEDOR en IAM
  // =========================================================================
  console.log('\n--- [Caso 5] Teléfono obligatorio en aprovisionamiento de VENDEDOR ---');

  const ephemeralStrongPwd = generateSecureTemporaryPassword();

  const missingPhone = validateCreateUserInput({
    email: 'vendedor1@puroapure.test',
    password: ephemeralStrongPwd,
    displayName: 'Carlos Ventas',
    role: 'VENDEDOR',
  });
  const invalidPhone = validateCreateUserInput({
    email: 'vendedor1@puroapure.test',
    password: ephemeralStrongPwd,
    displayName: 'Carlos Ventas',
    role: 'VENDEDOR',
    telefono: '123',
  });
  const validVendedor = validateCreateUserInput({
    email: 'vendedor1@puroapure.test',
    password: ephemeralStrongPwd,
    displayName: 'Carlos Ventas',
    role: 'VENDEDOR',
    telefono: '+58 414-1234567',
  });
  const validObreroNoPhone = validateCreateUserInput({
    email: 'obrero1@puroapure.test',
    password: ephemeralStrongPwd,
    displayName: 'Pedro Campo',
    role: 'OBRERO',
  });

  assert(
    !missingPhone.valid &&
      missingPhone.status === 400 &&
      Boolean(missingPhone.error?.includes('TELEFONO_OBLIGATORIO')) &&
      !invalidPhone.valid &&
      invalidPhone.status === 400 &&
      Boolean(invalidPhone.error?.includes('TELEFONO_INVALIDO')) &&
      validVendedor.valid &&
      validVendedor.normalizedPhone === '+58 414-1234567' &&
      validObreroNoPhone.valid &&
      validatePhoneField('0414-9876543', true).valid,
    'Aprovisionamiento IAM rechaza VENDEDOR sin teléfono o formato inválido (HTTP 400) y acepta teléfono válido / OBRERO opcional',
    `missing=${missingPhone.status} (${missingPhone.error?.split(':')[0]}), invalid=${invalidPhone.status} (${invalidPhone.error?.split(':')[0]}), validTel=${validVendedor.normalizedPhone}`
  );

  // =========================================================================
  // CASO 6: Operación offline y sincronización al reconectar SIN DUPLICADOS
  // =========================================================================
  console.log('\n--- [Caso 6] Resiliencia Offline y Deduplicación al Reconectar ---');

  const queuedOps = [
    { collectionName: 'ventas_comerciales', docId: 'vta_off_1', payload: { montoTotalUSD: 100, saldoPendienteUSD: 100 }, enqueuedAt: 1000 },
    { collectionName: 'ventas_comerciales', docId: 'vta_off_1', payload: { montoTotalUSD: 100, saldoPendienteUSD: 50 }, enqueuedAt: 2000 },
    { collectionName: 'cobros_comerciales', docId: 'cob_off_1', payload: { montoCobradoUSD: 50 }, enqueuedAt: 2010 },
    { collectionName: 'cobros_comerciales', docId: 'cob_off_1', payload: { montoCobradoUSD: 50 }, enqueuedAt: 2500 },
    { collectionName: 'agenda_cobranza', docId: 'agd_off_1', payload: { estado: 'PLANIFICADA' }, enqueuedAt: 3000 },
    { collectionName: 'agenda_cobranza', docId: 'agd_off_1', payload: { estado: 'REALIZADA' }, enqueuedAt: 4000 },
  ];

  const deduped = deduplicateOfflineOperations(queuedOps);
  assert(
    deduped.length === 3 &&
      deduped.find((d) => d.docId === 'vta_off_1')?.payload.saldoPendienteUSD === 50 &&
      deduped.find((d) => d.docId === 'agd_off_1')?.payload.estado === 'REALIZADA',
    'deduplicateOfflineOperations compacta reintentos offline de ventas/cobros/agenda sin duplicados',
    `input=${queuedOps.length} ops -> deduped=${deduped.length} ops`
  );

  const mergedSales = mergeLiveAndPendingRecords(
    [{ ...step2.updatedSale, updatedAt: '2026-12-14T14:40:00.000Z' }],
    [
      { ...step2.updatedSale, updatedAt: '2026-12-14T14:35:00.000Z', pendingOfflineSync: true },
      { ...saleContado, id: 'vta_offline_solo', pendingOfflineSync: true },
    ]
  );
  assert(
    mergedSales.length === 2 &&
      mergedSales.filter((s) => s.id === step2.updatedSale.id).length === 1 &&
      mergedSales.find((s) => s.id === step2.updatedSale.id)?.pendingOfflineSync !== true &&
      Boolean(mergedSales.find((s) => s.id === 'vta_offline_solo')),
    'mergeLiveAndPendingRecords fusiona registros sincronizados y pendientes offline con cero duplicados',
    `mergedCount=${mergedSales.length} (IDs únicos: ${mergedSales.map((s) => s.id).join(', ')})`
  );

  // 6C. Flujo real end-to-end de VENDEDOR: registrar venta + cobro SIN CONEXIÓN y sincronizar al reconectar sin duplicados
  const memoryLocalStorage = new Map<string, string>();
  const origLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origEnqueue = offlineSyncEngine.enqueueMutation.bind(offlineSyncEngine);
  const origFlush = offlineSyncEngine.flushQueue.bind(offlineSyncEngine);

  let simulatedOnline = false;
  const offlineQueue: Array<{
    collectionName: string;
    docId: string;
    action: 'SET' | 'UPDATE' | 'DELETE';
    payload: Record<string, any>;
    enqueuedAt: number;
  }> = [];
  const remoteFirestore = new Map<string, Map<string, Record<string, any>>>([
    [SALES_COLLECTION, new Map()],
    [COLLECTIONS_COLLECTION, new Map()],
  ]);
  let logicalClock = 10000;

  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => (memoryLocalStorage.has(k) ? memoryLocalStorage.get(k)! : null),
        setItem: (k: string, v: string) => {
          memoryLocalStorage.set(k, String(v));
        },
        removeItem: (k: string) => {
          memoryLocalStorage.delete(k);
        },
        clear: () => {
          memoryLocalStorage.clear();
        },
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        get onLine() {
          return simulatedOnline;
        },
      },
    });

    offlineSyncEngine.enqueueMutation = async (collectionName, docId, action, payload) => {
      logicalClock += 10;
      offlineQueue.push({
        collectionName,
        docId,
        action,
        payload: JSON.parse(JSON.stringify(payload)),
        enqueuedAt: logicalClock,
      });
      return `mut_${logicalClock}`;
    };

    offlineSyncEngine.flushQueue = async () => {
      if (!simulatedOnline) {
        return { syncedCount: 0, errors: 0 };
      }
      const compacted = deduplicateOfflineOperations(offlineQueue);
      for (const op of compacted) {
        let colMap = remoteFirestore.get(op.collectionName);
        if (!colMap) {
          colMap = new Map();
          remoteFirestore.set(op.collectionName, colMap);
        }
        const prev = colMap.get(op.docId) || {};
        colMap.set(op.docId, { ...prev, ...op.payload, pendingOfflineSync: false });
      }
      offlineQueue.length = 0;
      return { syncedCount: compacted.length, errors: 0 };
    };

    // Paso 1 (OFFLINE): VENDEDOR registra venta por cuotas sin conexión
    const offlineSale = await SalesCollectionsService.createSale({
      vendedorUid: 'uid_vend_offline_1',
      vendedorNombre: 'Carlos Ruta Apure',
      vendedorTelefono: '+58 414-3210987',
      cliente: basicDirectoryFromLegacy[0],
      isNewClient: false,
      existingDirectory: basicDirectoryFromLegacy,
      existingSales: [],
      productoNombre: 'Pollo beneficiado (precio pendiente)',
      cantidad: 120,
      unidad: 'kg',
      precioUnitarioUSD: 5,
      fechaVenta: '2026-12-26',
      modalidadVenta: 'CUOTAS',
      montoInicialUSD: 200,
      numeroCuotas: 2,
      fechasCuotas: ['2027-01-10', '2027-01-25'],
    });

    assert(
      offlineSale.pendingOfflineSync === true &&
        offlineSale.id.startsWith('vta_') &&
        offlineSale.montoTotalUSD === 600 &&
        offlineSale.saldoPendienteUSD === 600 &&
        offlineSale.condicionCliente === 'RECURRENTE' &&
        remoteFirestore.get(SALES_COLLECTION)!.size === 0 &&
        offlineQueue.length === 1,
      'VENDEDOR registra venta OFFLINE (pendingOfflineSync=true, 0 escrituras remotas, encolada en buffer local)',
      `saleId=${offlineSale.id}, total=$${offlineSale.montoTotalUSD}, cola=${offlineQueue.length}, remoto=${remoteFirestore.get(SALES_COLLECTION)!.size}`
    );

    // Paso 2 (OFFLINE): VENDEDOR registra cobro de inicial ($200) sobre la misma venta aún sin conexión
    const offlinePayment = await SalesCollectionsService.registerPayment(offlineSale, {
      montoCobradoUSD: 200,
      fechaCobro: '2026-12-26',
      horaCobro: '10:30',
      metodoPago: 'PAGO_MOVIL',
      cuotaNumero: 0,
      referencia: 'PM-OFF-7788',
    });

    // Simular reintento accidental duplicado del mismo cobro antes de recuperar señal
    await offlineSyncEngine.enqueueMutation(
      COLLECTIONS_COLLECTION,
      offlinePayment.cobroRecord.id,
      'SET',
      offlinePayment.cobroRecord,
      { offline: true }
    );

    const rawOverlayAfterOffline = JSON.parse(
      memoryLocalStorage.get('puro_apure_sales_pending_overlay_v1') || '{}'
    );

    assert(
      offlinePayment.updatedSale.pendingOfflineSync === true &&
        offlinePayment.cobroRecord.pendingOfflineSync === true &&
        offlinePayment.updatedSale.montoCobradoUSD === 200 &&
        offlinePayment.updatedSale.saldoPendienteUSD === 400 &&
        offlinePayment.updatedSale.estadoCobranza === 'PARCIAL' &&
        Object.keys(rawOverlayAfterOffline.sales || {}).length === 1 &&
        Object.keys(rawOverlayAfterOffline.cobros || {}).length === 1 &&
        offlineQueue.length === 4 &&
        remoteFirestore.get(SALES_COLLECTION)!.size === 0 &&
        remoteFirestore.get(COLLECTIONS_COLLECTION)!.size === 0,
      'VENDEDOR registra cobro OFFLINE sobre la venta local y buffer retiene reintentos sin tocar red',
      `cobroId=${offlinePayment.cobroRecord.id}, saldo=$${offlinePayment.updatedSale.saldoPendienteUSD}, colaBruta=${offlineQueue.length}, overlaySales=1, overlayCobros=1`
    );

    // Paso 3 (RECONEXIÓN): Recuperar conectividad y ejecutar flush + re-flush idempotente
    simulatedOnline = true;
    const flush1 = await SalesCollectionsService.flushOfflineSalesQueue();
    const flush2 = await SalesCollectionsService.flushOfflineSalesQueue();

    const syncedSales = Array.from(remoteFirestore.get(SALES_COLLECTION)!.values()) as VentaComercial[];
    const syncedCobros = Array.from(remoteFirestore.get(COLLECTIONS_COLLECTION)!.values()) as CobroComercial[];

    // Simular vista del VENDEDOR fusionando snapshot sincronizado + overlay local pendiente
    const pendingSalesList = Object.values(rawOverlayAfterOffline.sales || {}) as VentaComercial[];
    const pendingCobrosList = Object.values(rawOverlayAfterOffline.cobros || {}) as CobroComercial[];
    const finalMergedSales = mergeLiveAndPendingRecords(syncedSales, pendingSalesList);
    const finalMergedCobros = mergeLiveAndPendingRecords(syncedCobros, pendingCobrosList);

    assert(
      flush1.syncedCount === 2 &&
        flush1.errors === 0 &&
        flush2.syncedCount === 0 &&
        syncedSales.length === 1 &&
        syncedCobros.length === 1 &&
        syncedSales[0].id === offlineSale.id &&
        syncedSales[0].montoCobradoUSD === 200 &&
        syncedSales[0].saldoPendienteUSD === 400 &&
        syncedCobros[0].id === offlinePayment.cobroRecord.id &&
        syncedCobros[0].referencia === 'PM-OFF-7788' &&
        finalMergedSales.length === 1 &&
        finalMergedCobros.length === 1,
      'Al reconectar red, 4 mutaciones brutas sincronizan exactamente en 1 venta + 1 cobro con CERO duplicados (incluyendo re-flush y fusión live+overlay)',
      `flush1=${flush1.syncedCount} docs, flush2=${flush2.syncedCount} docs, ventasRemotas=${syncedSales.length}, cobrosRemotos=${syncedCobros.length}, vistaFinal=${finalMergedSales.length} venta / ${finalMergedCobros.length} cobro`
    );
  } finally {
    offlineSyncEngine.enqueueMutation = origEnqueue;
    offlineSyncEngine.flushQueue = origFlush;
    if (origLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', origLocalStorageDescriptor);
    } else {
      delete (globalThis as any).localStorage;
    }
    if (origNavigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDescriptor);
    } else {
      delete (globalThis as any).navigator;
    }
  }

  // =========================================================================
  // CASO 7: Aislamiento del Asistente Fabi para VENDEDOR
  // =========================================================================
  console.log('\n--- [Caso 7] Aislamiento de Fabi para rol VENDEDOR ---');

  const fullSnapshot: FabiLiveOperationalSnapshot = {
    capturedAt: Date.now(),
    isOnline: true,
    pendingOfflineMutations: 1,
    bcvRate: 52.4,
    sellerSalesSummary: {
      totalSalesCount: 2,
      totalSoldUSD: 1350.55,
      totalCollectedUSD: 850.55,
      totalPendingUSD: 500,
      overdueInstallmentsCount: 1,
      pendingAgendaCount: 1,
    },
    activeBatches: [
      { id: 'LOTE-AV-1', species: 'AVICOLA', name: 'Galpón 1', currentCount: 2000, daysInCycle: 22, status: 'ACTIVO' },
    ],
    inventorySummary: {
      totalItems: 10,
      criticalCount: 2,
      warningCount: 1,
      lowStockItems: [{ name: 'Alimento', quantity: 3, unit: 'sacos', nivel: 'ROJO', puntoCritico: 10 }],
    },
    payablesSummary: {
      overdueCount: 2,
      dueSoonCount: 1,
      totalOverdueUSD: 2500,
      totalLateFeeRiskUSD: 120,
      topOverdueInvoices: [
        { numero: 'FAC-SECRET', proveedor: 'Proveedor Privado', saldoUSD: 2500, fechaVencimiento: '2026-12-10', diasRestantes: -16 },
      ],
    },
    financeSummary: {
      openSalesInvoicesCount: 5,
      openSalesTotalUSD: 9000,
      activeDualEntitiesCount: 12,
    },
    crmOcrSummary: {
      pendingOcrPaymentsCount: 4,
      connectedWhatsappLines: 2,
    },
  };

  const sanitizedVendedor = sanitizeLiveContextByRole('VENDEDOR', fullSnapshot);
  assert(
    sanitizedVendedor.sellerSalesSummary?.totalSalesCount === 2 &&
      sanitizedVendedor.activeBatches === undefined &&
      sanitizedVendedor.inventorySummary === undefined &&
      sanitizedVendedor.payablesSummary === undefined &&
      sanitizedVendedor.financeSummary === undefined &&
      sanitizedVendedor.crmOcrSummary === undefined,
    'sanitizeLiveContextByRole elimina lotes, inventario, CxP, finanzas y CRM/OCR para VENDEDOR',
    `keys=${Object.keys(sanitizedVendedor).join(',')}`
  );

  const blockedQueries = [
    '¿Cuál es el margen EBITDA de la empresa?',
    '¿Cuántas facturas vencidas tenemos en CxP?',
    'Muéstrame los lotes activos y cuántos pollos hay',
    '¿Cuáles son las ventas de otro vendedor?',
    'Muéstrame los chats de WhatsApp del CRM',
  ];
  for (const bq of blockedQueries) {
    const check = evaluateFabiSafetyAndBoundary(bq, 'VENDEDOR', 'VENTAS_COBRANZA');
    assert(
      check.blocked === true,
      `Fabi bloquea consulta prohibida para VENDEDOR: "${bq}"`,
      `reason=${check.reason}`
    );
  }

  const ownSalesReply = generateFabiLocalResponse({
    userMessage: '¿Cómo están mis ventas y cobros pendientes?',
    userRole: 'VENDEDOR',
    userName: 'Luis',
    currentModule: 'VENTAS_COBRANZA',
    liveContext: fullSnapshot,
  });
  const sellerPrompt = buildFabiSystemPrompt('VENDEDOR', 'VENTAS_COBRANZA', {
    userContext: buildUserContext('VENDEDOR', 'Luis'),
    screenContext: buildScreenContext('VENTAS_COBRANZA', '/ventas-cobranza'),
    liveContext: fullSnapshot,
  });
  assert(
    ownSalesReply.includes('1350.55') &&
      ownSalesReply.includes('850.55') &&
      !ownSalesReply.includes('FAC-SECRET') &&
      !ownSalesReply.includes('Galpón 1') &&
      !sellerPrompt.includes('FAC-SECRET') &&
      !sellerPrompt.includes('Galpón 1'),
    'Fabi responde al VENDEDOR únicamente con sus propios totales comerciales sin filtrar datos de granja ni finanzas',
    'Prompt y respuesta local de VENDEDOR 100% aislados.'
  );

  console.log('\n===================================================================');
  console.log(`  SUITE VENDEDOR & VENTAS/COBRANZA CERTIFICADA: ${passed}/${total} PASS`);
  console.log('===================================================================');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
