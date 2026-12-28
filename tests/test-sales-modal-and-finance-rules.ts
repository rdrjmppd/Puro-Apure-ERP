/**
 * Suite de Regresión — Bloqueos de Ventas y Cobranza (Modal Cobro/Pagado-Pendiente)
 * y Permisos Firestore ADMIN/SUPERADMIN en Finanzas (billing_invoices & payment_reconciliations).
 *
 * Verifica:
 * 1. Transición de estado PENDIENTE -> PARCIAL -> SALDADO en applyPaymentToSale y rechazo de montos inválidos.
 * 2. Modales de VentasCobranzaView, VentaTrazabilidadModal y FinancialLedger (Reconciliation):
 *    layout scrollable max-h-[90vh] con header/footer fijos, botón Cancelar siempre visible,
 *    cierre por Escape y backdrop, errores inline visibles y try/catch completo en handleSaveReconciliation.
 * 3. Reglas Firestore (firestore.rules):
 *    - Ninguna colección usa allow read / allow read, write junto a isValidId(...) (que rompe list/onSnapshot).
 *    - billing_invoices, payment_reconciliations, proformas, accounting_entries, report_jobs, human_resources
 *      y gastos_operativos permiten lectura/escritura a ADMIN y SUPERADMIN sin PIN, y bloquean acceso público
 *      y roles menores (USUARIO, OBRERO, VENDEDOR).
 */

import fs from 'fs';
import path from 'path';
import {
  applyPaymentToSale,
  generatePaymentSchedule,
} from '../src/services/salesCollectionsService';
import type { VentaComercial } from '../src/types/salesCollections';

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
    throw new Error(`Fallo en regresión Ventas/Finanzas: ${title}`);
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

function buildSampleSale(modalidad: 'CONTADO' | 'CREDITO', totalUSD: number): VentaComercial {
  const planPagos = generatePaymentSchedule({
    modalidadVenta: modalidad,
    montoTotalUSD: totalUSD,
    fechaVenta: '2026-12-28',
    fechaVencimiento: modalidad === 'CREDITO' ? '2027-01-10' : undefined,
  });

  return {
    id: 'vta_test_modal_001',
    vendedorUid: 'uid_admin_instinct',
    vendedorNombre: 'Instinct Admin',
    registradoEn: '2026-12-28T14:00:00.000Z',
    clienteId: 'cli_test_001',
    clienteNombre: 'Distribuidora Apure C.A.',
    clienteRifCedula: 'J-40123456-7',
    condicionCliente: 'RECURRENTE',
    productoNombre: 'Pollo Beneficiado',
    cantidad: 100,
    unidad: 'kg',
    precioUnitarioUSD: totalUSD / 100,
    montoTotalUSD: totalUSD,
    fechaVenta: '2026-12-28',
    modalidadVenta: modalidad,
    planPagos,
    montoCobradoUSD: 0,
    saldoPendienteUSD: totalUSD,
    estadoCobranza: 'PENDIENTE',
    updatedAt: '2026-12-28T14:00:00.000Z',
  };
}

async function run() {
  console.log('===================================================================');
  console.log('  REGRESIÓN — MODALES PAGADO/PENDIENTE Y REGLAS FINANZAS ADMIN     ');
  console.log('===================================================================');

  // =========================================================================
  // 1. LÓGICA DE COBRO (PENDIENTE -> PARCIAL -> SALDADO)
  // =========================================================================
  const creditSale = buildSampleSale('CREDITO', 300);

  const partialRes = applyPaymentToSale(creditSale, {
    montoCobradoUSD: 120,
    fechaCobro: '2026-12-28',
    horaCobro: '14:30',
    metodoPago: 'TRANSFERENCIA',
    cuotaNumero: 1,
    referencia: 'REF-1001',
  });
  assert(
    partialRes.updatedSale.estadoCobranza === 'PARCIAL' &&
      partialRes.updatedSale.montoCobradoUSD === 120 &&
      partialRes.updatedSale.saldoPendienteUSD === 180,
    'Cobro parcial transiciona PENDIENTE -> PARCIAL con saldo exacto',
    `Cobrado=$${partialRes.updatedSale.montoCobradoUSD}, Pendiente=$${partialRes.updatedSale.saldoPendienteUSD}, Estado=${partialRes.updatedSale.estadoCobranza}`
  );

  const fullRes = applyPaymentToSale(partialRes.updatedSale, {
    montoCobradoUSD: 180,
    fechaCobro: '2026-12-28',
    horaCobro: '15:00',
    metodoPago: 'EFECTIVO_USD',
    cuotaNumero: 1,
    referencia: 'REF-1002',
  });
  assert(
    fullRes.updatedSale.estadoCobranza === 'SALDADO' &&
      fullRes.updatedSale.montoCobradoUSD === 300 &&
      fullRes.updatedSale.saldoPendienteUSD === 0,
    'Cobro final transiciona PARCIAL -> SALDADO (Pagado) con saldo 0',
    `Cobrado=$${fullRes.updatedSale.montoCobradoUSD}, Pendiente=$${fullRes.updatedSale.saldoPendienteUSD}, Estado=${fullRes.updatedSale.estadoCobranza}`
  );

  let rejectedZero = false;
  try {
    applyPaymentToSale(creditSale, {
      montoCobradoUSD: 0,
      fechaCobro: '2026-12-28',
      horaCobro: '15:05',
      metodoPago: 'EFECTIVO_USD',
    });
  } catch {
    rejectedZero = true;
  }
  assert(
    rejectedZero,
    'applyPaymentToSale rechaza montos <= 0 con error controlado',
    'Evita estados corruptos o silenciosos.'
  );

  let rejectedOverpay = false;
  try {
    applyPaymentToSale(creditSale, {
      montoCobradoUSD: 350,
      fechaCobro: '2026-12-28',
      horaCobro: '15:06',
      metodoPago: 'EFECTIVO_USD',
    });
  } catch {
    rejectedOverpay = true;
  }
  assert(
    rejectedOverpay,
    'applyPaymentToSale rechaza sobrepago superior al saldo pendiente',
    'Error capturable y mostrable en alerta inline del modal.'
  );

  // =========================================================================
  // 2. MODALES SIN ATRAPAMIENTO EN VENTAS Y COBRANZA / FINANZAS
  // =========================================================================
  const ventasViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/sales/VentasCobranzaView.tsx'),
    'utf8'
  );
  const trazaModalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/sales/VentaTrazabilidadModal.tsx'),
    'utf8'
  );
  const financialLedgerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/FinancialLedger.tsx'),
    'utf8'
  );

  const paymentModalStart = ventasViewSrc.indexOf('{/* Modal de Registro de Cobro */}');
  const paymentModalEnd = ventasViewSrc.indexOf('{/* Modal Ficha Única de Trazabilidad */}');
  const paymentModalBlock = ventasViewSrc.slice(paymentModalStart, paymentModalEnd);

  assert(
    paymentModalBlock.includes('role="dialog"') &&
      paymentModalBlock.includes('aria-modal="true"') &&
      paymentModalBlock.includes('max-h-[90vh] flex flex-col') &&
      paymentModalBlock.includes('overflow-y-auto flex-1') &&
      paymentModalBlock.includes('onClick={closePaymentModal}') &&
      paymentModalBlock.includes('Cancelar') &&
      paymentModalBlock.includes('Confirmar Cobro') &&
      paymentModalBlock.includes('paymentModalError') &&
      paymentModalBlock.includes('e.target === e.currentTarget'),
    'VentasCobranzaView: modal de cobro scrollable con footer fijo (Cancelar/Confirmar), backdrop y alerta inline',
    'El botón Cancelar y el botón X nunca quedan fuera de pantalla ni sin respuesta.'
  );

  assert(
    ventasViewSrc.includes("event.key === 'Escape'") &&
      ventasViewSrc.includes('closePaymentModal()') &&
      ventasViewSrc.includes('fixed top-5 right-5 z-[60]'),
    'VentasCobranzaView: soporta cierre por tecla Escape y toast sobre el modal (z-[60])',
    'Notificaciones y cierre siempre accesibles.'
  );

  assert(
    trazaModalSrc.includes("event.key === 'Escape'") &&
      trazaModalSrc.includes('e.target === e.currentTarget') &&
      trazaModalSrc.includes('Cerrar') &&
      trazaModalSrc.includes('shrink-0 flex items-center justify-end'),
    'VentaTrazabilidadModal: soporta Escape, clic fuera y botón Cerrar en footer fijo',
    'Ficha de trazabilidad nunca atrapa al usuario.'
  );

  // Verificar handleSaveReconciliation en FinancialLedger.tsx: saveInvoice dentro de try/catch
  const handleSaveRecStart = financialLedgerSrc.indexOf('const handleSaveReconciliation = async');
  const handleSaveRecEnd = financialLedgerSrc.indexOf('const handleUpdateOfficialRate = async');
  const handleSaveRecBlock = financialLedgerSrc.slice(handleSaveRecStart, handleSaveRecEnd);
  const tryPos = handleSaveRecBlock.indexOf('try {');
  const saveInvPos = handleSaveRecBlock.indexOf('FinanceService.saveInvoice(');
  const saveRecPos = handleSaveRecBlock.indexOf('FinanceService.saveReconciliation(');
  const catchPos = handleSaveRecBlock.indexOf('} catch (err: unknown)');
  const finallyPos = handleSaveRecBlock.indexOf('} finally {');

  assert(
    tryPos > 0 &&
      saveInvPos > tryPos &&
      saveRecPos > saveInvPos &&
      catchPos > saveRecPos &&
      finallyPos > catchPos &&
      !handleSaveRecBlock.includes('loteId: recLoteId || undefined'),
    'FinancialLedger.handleSaveReconciliation: saveInvoice y saveReconciliation dentro de try/catch/finally sin undefined',
    'Errores de guardado ya no quedan sin capturar ni dejan el modal bloqueado.'
  );

  const recModalStart = financialLedgerSrc.indexOf('{/* Modal: Conciliación de Pagos / Abono a Crédito');
  const recModalBlock = financialLedgerSrc.slice(recModalStart);
  assert(
    recModalBlock.includes('role="dialog"') &&
      recModalBlock.includes('aria-modal="true"') &&
      recModalBlock.includes('max-h-[90vh] flex flex-col') &&
      recModalBlock.includes('overflow-y-auto flex-1') &&
      recModalBlock.includes('recModalError') &&
      recModalBlock.includes('onClick={closeReconciliationModal}') &&
      recModalBlock.includes('Cancelar') &&
      recModalBlock.includes('e.target === e.currentTarget') &&
      financialLedgerSrc.includes("if (event.key === 'Escape' && !isSavingReconciliation)"),
    'FinancialLedger: modal de conciliación (Pagado/Pendiente) con footer fijo Cancelar, Escape, backdrop y alerta inline',
    'Cierra, cancela y guarda correctamente en cualquier resolución.'
  );

  // =========================================================================
  // 3. REGLAS FIRESTORE: ADMIN Y SUPERADMIN EN FINANZAS SIN PERMISOS PÚBLICOS
  // =========================================================================
  const fsRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  // Ninguna línea en todo firestore.rules puede combinar allow read (o allow read, write) con isValidId(...)
  const badReadWithValidIdLines = fsRules
    .split('\n')
    .map((line, idx) => ({ line: line.trim(), num: idx + 1 }))
    .filter(
      ({ line }) =>
        /^allow\s+read\b/.test(line) && line.includes('isValidId(')
    );
  assert(
    badReadWithValidIdLines.length === 0,
    'firestore.rules: cero reglas allow read/read,write con isValidId() que rompan consultas list/onSnapshot',
    badReadWithValidIdLines.length === 0
      ? 'Ninguna colección bloquea onSnapshot/list por evaluar isValidId sobre wildcard.'
      : `Líneas conflictivas: ${badReadWithValidIdLines.map((x) => x.num).join(', ')}`
  );

  const financeCollections = [
    { header: 'match /billing_invoices/{invoiceId}', idParam: 'invoiceId' },
    { header: 'match /payment_reconciliations/{reconciliationId}', idParam: 'reconciliationId' },
    { header: 'match /proformas/{proformaId}', idParam: 'proformaId' },
    { header: 'match /accounting_entries/{entryId}', idParam: 'entryId' },
    { header: 'match /report_jobs/{jobId}', idParam: 'jobId' },
  ];

  for (const col of financeCollections) {
    const block = extractMatchBlock(fsRules, col.header);
    const hasGet = block.includes(`allow get: if isAdmin() && isValidId(${col.idParam});`);
    const hasList = block.includes('allow list: if isAdmin();');
    const hasCreateUpdate = block.includes(`allow create, update: if isAdmin() && isValidId(${col.idParam});`);
    const hasSuperAdminDelete = block.includes('allow delete: if isSuperAdmin();');
    const hasPublicOrLowerRole =
      /if\s+true\b/.test(block) ||
      block.includes('isSignedIn()') ||
      block.includes('isObrero()') ||
      block.includes('isVendedor()');

    assert(
      block.length > 0 && hasGet && hasList && hasCreateUpdate && hasSuperAdminDelete && !hasPublicOrLowerRole,
      `${col.header}: ADMIN/SUPERADMIN habilitados en get/list/create/update; delete solo SUPERADMIN; público y roles menores denegados`,
      'Resuelve Missing or insufficient permissions en Finanzas sin abrir acceso público ni a OBRERO/VENDEDOR/USUARIO.'
    );
  }

  const hrBlock = extractMatchBlock(fsRules, 'match /human_resources/{employeeId}');
  assert(
    hrBlock.includes('allow get: if isAdmin() && isValidId(employeeId);') &&
      hrBlock.includes('allow list: if isAdmin();') &&
      hrBlock.includes('allow create, update, delete: if isAdmin() && isValidId(employeeId);') &&
      !hrBlock.includes('isSignedIn()') &&
      !hrBlock.includes('isObrero()') &&
      !hrBlock.includes('isVendedor()'),
    'match /human_resources/{employeeId}: list separado de isValidId, exclusivo ADMIN/SUPERADMIN',
    'Evita permission-denied en suscripciones de RRHH.'
  );

  const gastosBlock = extractMatchBlock(fsRules, 'match /gastos_operativos/{expenseId}');
  assert(
    gastosBlock.includes('allow read: if isAdmin();') &&
      gastosBlock.includes('allow create, update: if isAdmin() && isValidId(expenseId)') &&
      gastosBlock.includes('allow delete: if isSuperAdmin();') &&
      !gastosBlock.includes('isSignedIn()') &&
      !gastosBlock.includes('isObrero()') &&
      !gastosBlock.includes('isVendedor()'),
    'match /gastos_operativos/{expenseId}: lectura y escritura para ADMIN/SUPERADMIN sin PIN, roles menores denegados',
    'Carga de gastos en Finanzas habilitada para ADMIN.'
  );

  const isAdminBlock = extractMatchBlock(fsRules, 'function isAdmin()');
  assert(
    isAdminBlock.includes('isSignedIn()') &&
      isAdminBlock.includes('isSuperAdmin()') &&
      isAdminBlock.includes("in ['ADMIN', 'SUPERADMIN']") &&
      !isAdminBlock.includes('VENDEDOR') &&
      !isAdminBlock.includes('OBRERO') &&
      !isAdminBlock.includes('USUARIO'),
    'function isAdmin(): cubre ADMIN y SUPERADMIN autenticados y excluye USUARIO/OBRERO/VENDEDOR/público',
    'Jerarquía RBAC intacta.'
  );

  console.log('-------------------------------------------------------------------');
  console.log(`  RESULTADO REGRESIÓN VENTAS/FINANZAS: ${passed}/${total} PRUEBAS APROBADAS`);
  console.log('===================================================================');
}

run().catch((err) => {
  console.error('❌ FALLO EN SUITE DE REGRESIÓN:', err);
  process.exit(1);
});
