/**
 * ============================================================================
 * PURO APURE ERP — CONSTRUCTOR Y SANITIZADOR DE CONTEXTO OPERATIVO: FABI
 * ============================================================================
 * Módulo puro (compatible cliente y servidor, sin importaciones de Firebase SDK)
 * que define la identidad del usuario, ubicación en pantalla y snapshot en vivo
 * estrictamente filtrado por rol antes de enviarse a Gemini o al motor local.
 * ============================================================================
 */

import { FabiRole, FABI_MODULE_UI_METADATA } from './fabiVaultData';

export interface FabiUserContext {
  uid?: string;
  displayName: string;
  role: FabiRole;
  permissionsSummary: string;
}

export interface FabiScreenContext {
  moduleId: string;
  moduleLabel: string;
  screenPath: string;
  currentActivity?: string;
}

export interface FabiActiveBatchSummary {
  id: string;
  species: 'AVICOLA' | 'PORCINO';
  name: string;
  currentCount: number;
  daysInCycle: number;
  avgWeightKg?: number;
  status: string;
}

export interface FabiLowStockSummary {
  name: string;
  quantity: number;
  unit: string;
  nivel: 'ROJO' | 'AMARILLO';
  puntoCritico: number;
}

export interface FabiOverdueInvoiceSummary {
  numero: string;
  proveedor: string;
  saldoUSD: number;
  fechaVencimiento: string;
  diasRestantes: number;
}

export interface FabiSellerPendingSaleSummary {
  cliente: string;
  producto: string;
  saldoUSD: number;
  estado: string;
  proximaCuotaFecha?: string;
}

export interface FabiLiveOperationalSnapshot {
  capturedAt: number;
  isOnline: boolean;
  pendingOfflineMutations: number;
  bcvRate?: number;
  // Visible para OBRERO, ADMIN y SUPERADMIN (bloqueado a USUARIO y VENDEDOR)
  activeBatches?: FabiActiveBatchSummary[];
  inventorySummary?: {
    totalItems: number;
    criticalCount: number;
    warningCount: number;
    lowStockItems: FabiLowStockSummary[];
  };
  // Visible únicamente para VENDEDOR (sus propias ventas, cobros y agenda)
  sellerSalesSummary?: {
    totalSalesCount: number;
    totalSoldUSD: number;
    totalCollectedUSD: number;
    totalPendingUSD: number;
    overdueInstallmentsCount: number;
    pendingAgendaCount: number;
    topPendingSales?: FabiSellerPendingSaleSummary[];
  };
  // Exclusivo ADMIN y SUPERADMIN (bloqueado a VENDEDOR, OBRERO y USUARIO)
  salesOverviewSummary?: {
    totalSalesCount: number;
    totalSoldUSD: number;
    totalCollectedUSD: number;
    totalPendingUSD: number;
    overdueSalesCount: number;
  };
  payablesSummary?: {
    overdueCount: number;
    dueSoonCount: number;
    totalOverdueUSD: number;
    totalLateFeeRiskUSD: number;
    topOverdueInvoices: FabiOverdueInvoiceSummary[];
  };
  financeSummary?: {
    openSalesInvoicesCount: number;
    openSalesTotalUSD: number;
    activeDualEntitiesCount: number;
  };
  crmOcrSummary?: {
    pendingOcrPaymentsCount?: number;
    connectedWhatsappLines?: number;
  };
}

export function normalizeFabiRole(rawRole?: string): FabiRole {
  const upper = String(rawRole || '').toUpperCase().trim();
  if (upper === 'SUPERADMIN') return 'SUPERADMIN';
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'VENDEDOR') return 'VENDEDOR';
  if (upper === 'OBRERO') return 'OBRERO';
  return 'USUARIO';
}

export function isAdminOrSuperAdmin(role: FabiRole): boolean {
  return role === 'ADMIN' || role === 'SUPERADMIN';
}

export function getRolePermissionsSummary(role: FabiRole): string {
  switch (role) {
    case 'SUPERADMIN':
      return 'Autoridad total: operaciones de granja, ventas y cobranza, Mensajería Interna (incluyendo auditoría de privados ajenos), finanzas bimonetarias, Compras/CxP, CRM WhatsApp, OCR, RRHH/Nómina, gobernanza de usuarios, branding y esquemas.';
    case 'ADMIN':
      return 'Gestión operativa y administrativa: inventario/lotes (incluyendo Registrar Lote Pasado sin PIN), Panel Ejecutivo/P&L, ventas y cobranza, Mensajería Interna (grupal y privados propios), finanzas BCV, Compras/CxP, CRM WhatsApp, OCR y RRHH/Nómina (sin creación de cuentas root ni edición de branding/esquemas).';
    case 'VENDEDOR':
      return 'Gestión comercial propia: Panel Comercial, módulo Ventas y Cobranza (ventas propias, plan de pagos, cobros y agenda propia) y Mensajería Interna (grupal y privados propios). Sin acceso a Finanzas BCV, Biomasa y Lotes, Compras/CxP, RRHH, CRM WhatsApp, Gobernanza IAM ni datos de otros vendedores.';
    case 'OBRERO':
      return 'Operación de granja: lotes activos, pesajes, controles diarios, consumo de insumos, alertas de almacén y Mensajería Interna (grupal y privados propios). Sin acceso a finanzas, EBITDA, facturas CxP, nómina de terceros, CRM ni datos de otros usuarios.';
    default:
      return 'Acceso básico: orientación general de la plataforma, Mensajería Interna (grupal y privados propios) y perfil propio. Sin acceso a lotes, inventario, ventas, finanzas, compras, CRM, RRHH ni datos de otros usuarios.';
  }
}

export function sanitizeDisplayName(rawName?: string, role: FabiRole = 'USUARIO'): string {
  const cleaned = String(rawName || '')
    .replace(/[\r\n<>`{}[\]]/g, ' ')
    .trim()
    .slice(0, 60);
  if (cleaned) return cleaned;
  if (role === 'OBRERO') return 'compañero';
  if (role === 'VENDEDOR') return 'Vendedor';
  if (role === 'ADMIN' || role === 'SUPERADMIN') return 'Administrador';
  return 'Usuario';
}

/**
 * Filtra y recorta el snapshot operativo en vivo estrictamente según el rol autorizado.
 * Esta función DEBE ejecutarse tanto en cliente (antes de enviar) como en servidor
 * (contra el rol verificado criptográficamente en el JWT) para impedir fugas o payloads forjados.
 */
export function sanitizeLiveContextByRole(
  roleInput: string | FabiRole | undefined,
  raw?: Partial<FabiLiveOperationalSnapshot> | null
): FabiLiveOperationalSnapshot {
  const role = normalizeFabiRole(roleInput);
  const safeCapturedAt = typeof raw?.capturedAt === 'number' && isFinite(raw.capturedAt)
    ? raw.capturedAt
    : Date.now();

  const base: FabiLiveOperationalSnapshot = {
    capturedAt: safeCapturedAt,
    isOnline: raw?.isOnline !== false,
    pendingOfflineMutations:
      typeof raw?.pendingOfflineMutations === 'number' && raw.pendingOfflineMutations >= 0
        ? Math.floor(raw.pendingOfflineMutations)
        : 0,
  };

  if (typeof raw?.bcvRate === 'number' && isFinite(raw.bcvRate) && raw.bcvRate > 0) {
    base.bcvRate = Number(raw.bcvRate.toFixed(4));
  }

  // USUARIO: solo estado básico y tasa BCV pública (cero datos operativos o financieros)
  if (role === 'USUARIO') {
    return base;
  }

  // VENDEDOR: únicamente resumen propio de Ventas y Cobranza (NUNCA lotes, inventario, finanzas, CxP, CRM ni OCR)
  if (role === 'VENDEDOR') {
    if (raw?.sellerSalesSummary && typeof raw.sellerSalesSummary === 'object') {
      const s = raw.sellerSalesSummary;
      const topPendingSales = Array.isArray(s.topPendingSales)
        ? s.topPendingSales.slice(0, 5).map((item) => ({
            cliente: String(item.cliente || '').slice(0, 80),
            producto: String(item.producto || '').slice(0, 64),
            saldoUSD: Number(Math.max(0, Number(item.saldoUSD) || 0).toFixed(2)),
            estado: String(item.estado || 'PENDIENTE').slice(0, 24),
            proximaCuotaFecha: item.proximaCuotaFecha
              ? String(item.proximaCuotaFecha).slice(0, 16)
              : undefined,
          }))
        : undefined;

      base.sellerSalesSummary = {
        totalSalesCount: Math.max(0, Math.floor(Number(s.totalSalesCount) || 0)),
        totalSoldUSD: Number(Math.max(0, Number(s.totalSoldUSD) || 0).toFixed(2)),
        totalCollectedUSD: Number(Math.max(0, Number(s.totalCollectedUSD) || 0).toFixed(2)),
        totalPendingUSD: Number(Math.max(0, Number(s.totalPendingUSD) || 0).toFixed(2)),
        overdueInstallmentsCount: Math.max(0, Math.floor(Number(s.overdueInstallmentsCount) || 0)),
        pendingAgendaCount: Math.max(0, Math.floor(Number(s.pendingAgendaCount) || 0)),
        ...(topPendingSales && topPendingSales.length > 0 ? { topPendingSales } : {}),
      };
    }
    return base;
  }

  // OBRERO, ADMIN y SUPERADMIN: lotes activos e inventario/alertas de insumos
  if (Array.isArray(raw?.activeBatches)) {
    base.activeBatches = raw.activeBatches.slice(0, 8).map((b) => ({
      id: String(b.id || '').slice(0, 48),
      species: b.species === 'PORCINO' ? 'PORCINO' : 'AVICOLA',
      name: String(b.name || b.id || 'Lote').slice(0, 64),
      currentCount: Math.max(0, Math.floor(Number(b.currentCount) || 0)),
      daysInCycle: Math.max(0, Math.floor(Number(b.daysInCycle) || 0)),
      avgWeightKg:
        typeof b.avgWeightKg === 'number' && isFinite(b.avgWeightKg) && b.avgWeightKg >= 0
          ? Number(b.avgWeightKg.toFixed(2))
          : undefined,
      status: String(b.status || 'ACTIVO').slice(0, 24),
    }));
  }

  if (raw?.inventorySummary && typeof raw.inventorySummary === 'object') {
    const inv = raw.inventorySummary;
    base.inventorySummary = {
      totalItems: Math.max(0, Math.floor(Number(inv.totalItems) || 0)),
      criticalCount: Math.max(0, Math.floor(Number(inv.criticalCount) || 0)),
      warningCount: Math.max(0, Math.floor(Number(inv.warningCount) || 0)),
      lowStockItems: Array.isArray(inv.lowStockItems)
        ? inv.lowStockItems.slice(0, 8).map((item) => ({
            name: String(item.name || '').slice(0, 64),
            quantity: Number(item.quantity) || 0,
            unit: String(item.unit || 'unid').slice(0, 16),
            nivel: item.nivel === 'ROJO' ? 'ROJO' : 'AMARILLO',
            puntoCritico: Number(item.puntoCritico) || 0,
          }))
        : [],
    };
  }

  // OBRERO se detiene aquí: NUNCA recibe CxP, finanzas, CRM ni OCR
  if (role === 'OBRERO') {
    return base;
  }

  // ADMIN y SUPERADMIN: contexto financiero, CxP y CRM/OCR autorizado
  if (raw?.payablesSummary && typeof raw.payablesSummary === 'object') {
    const pay = raw.payablesSummary;
    base.payablesSummary = {
      overdueCount: Math.max(0, Math.floor(Number(pay.overdueCount) || 0)),
      dueSoonCount: Math.max(0, Math.floor(Number(pay.dueSoonCount) || 0)),
      totalOverdueUSD: Number((Number(pay.totalOverdueUSD) || 0).toFixed(2)),
      totalLateFeeRiskUSD: Number((Number(pay.totalLateFeeRiskUSD) || 0).toFixed(2)),
      topOverdueInvoices: Array.isArray(pay.topOverdueInvoices)
        ? pay.topOverdueInvoices.slice(0, 5).map((f) => ({
            numero: String(f.numero || '').slice(0, 40),
            proveedor: String(f.proveedor || '').slice(0, 64),
            saldoUSD: Number((Number(f.saldoUSD) || 0).toFixed(2)),
            fechaVencimiento: String(f.fechaVencimiento || '').slice(0, 16),
            diasRestantes: Math.trunc(Number(f.diasRestantes) || 0),
          }))
        : [],
    };
  }

  if (raw?.financeSummary && typeof raw.financeSummary === 'object') {
    const fin = raw.financeSummary;
    base.financeSummary = {
      openSalesInvoicesCount: Math.max(0, Math.floor(Number(fin.openSalesInvoicesCount) || 0)),
      openSalesTotalUSD: Number((Number(fin.openSalesTotalUSD) || 0).toFixed(2)),
      activeDualEntitiesCount: Math.max(0, Math.floor(Number(fin.activeDualEntitiesCount) || 0)),
    };
  }

  if (raw?.crmOcrSummary && typeof raw.crmOcrSummary === 'object') {
    base.crmOcrSummary = {
      pendingOcrPaymentsCount:
        typeof raw.crmOcrSummary.pendingOcrPaymentsCount === 'number'
          ? Math.max(0, Math.floor(raw.crmOcrSummary.pendingOcrPaymentsCount))
          : undefined,
      connectedWhatsappLines:
        typeof raw.crmOcrSummary.connectedWhatsappLines === 'number'
          ? Math.max(0, Math.floor(raw.crmOcrSummary.connectedWhatsappLines))
          : undefined,
    };
  }

  if (raw?.salesOverviewSummary && typeof raw.salesOverviewSummary === 'object') {
    const so = raw.salesOverviewSummary;
    base.salesOverviewSummary = {
      totalSalesCount: Math.max(0, Math.floor(Number(so.totalSalesCount) || 0)),
      totalSoldUSD: Number(Math.max(0, Number(so.totalSoldUSD) || 0).toFixed(2)),
      totalCollectedUSD: Number(Math.max(0, Number(so.totalCollectedUSD) || 0).toFixed(2)),
      totalPendingUSD: Number(Math.max(0, Number(so.totalPendingUSD) || 0).toFixed(2)),
      overdueSalesCount: Math.max(0, Math.floor(Number(so.overdueSalesCount) || 0)),
    };
  }

  return base;
}

export function buildUserContext(
  roleInput: string | undefined,
  displayName?: string,
  uid?: string
): FabiUserContext {
  const role = normalizeFabiRole(roleInput);
  return {
    uid: uid ? String(uid).slice(0, 64) : undefined,
    displayName: sanitizeDisplayName(displayName, role),
    role,
    permissionsSummary: getRolePermissionsSummary(role),
  };
}

export function buildScreenContext(
  moduleId?: string,
  screenPath?: string,
  currentActivity?: string
): FabiScreenContext {
  const key = String(moduleId || 'PANEL_CONTROL').toUpperCase().trim();
  const meta = FABI_MODULE_UI_METADATA[key];
  return {
    moduleId: key,
    moduleLabel: meta ? `${meta.label} (${meta.iconDesc})` : key,
    screenPath: String(screenPath || '/').slice(0, 120),
    currentActivity: currentActivity ? String(currentActivity).trim().slice(0, 140) : undefined,
  };
}

/**
 * Construye el bloque ordenado de contexto operativo para la instrucción de sistema de Fabi:
 * 1. Quién pregunta (nombre, rol, permisos)
 * 2. Dónde está (módulo, pantalla, actividad actual)
 * 3. Sus datos en vivo autorizados por rol
 */
export function formatOperationalContextForSystemPrompt(
  user: FabiUserContext,
  screen: FabiScreenContext,
  live: FabiLiveOperationalSnapshot,
  verifiedCalculationsBlock?: string
): string {
  const lines: string[] = [
    'CONTEXTO ACTIVO DE LA SESIÓN (USA ESTOS DATOS REALES; NUNCA INVENTES OTROS):',
    `1. QUIÉN PREGUNTA: Nombre="${user.displayName}" | Rol=${user.role} | Permisos: ${user.permissionsSummary}`,
    `2. DÓNDE ESTÁ: Módulo="${screen.moduleLabel}" | Ruta="${screen.screenPath}"${
      screen.currentActivity ? ` | Actividad="${screen.currentActivity}"` : ''
    }`,
    '3. SUS DATOS EN VIVO (LECTURA AUTORIZADA A SU ROL):',
    `   - Red: ${live.isOnline ? 'En línea' : 'Sin conexión (offline)'} | Operaciones pendientes en cola local: ${live.pendingOfflineMutations}`,
  ];

  if (live.bcvRate) {
    lines.push(`   - Tasa oficial BCV vigente: Bs. ${live.bcvRate.toFixed(2)} / USD`);
  }

  if (user.role === 'VENDEDOR') {
    if (live.sellerSalesSummary) {
      const s = live.sellerSalesSummary;
      lines.push(
        `   - Ventas y Cobranza propias: ${s.totalSalesCount} venta(s) registrada(s), vendido $${s.totalSoldUSD.toFixed(
          2
        )} USD, cobrado $${s.totalCollectedUSD.toFixed(2)} USD, saldo pendiente $${s.totalPendingUSD.toFixed(
          2
        )} USD, ${s.overdueInstallmentsCount} cuota(s) atrasada(s), ${s.pendingAgendaCount} visita(s)/llamada(s) planificada(s).`
      );
      if (s.topPendingSales && s.topPendingSales.length > 0) {
        const detail = s.topPendingSales
          .map(
            (item) =>
              `${item.cliente} (${item.producto}, saldo $${item.saldoUSD.toFixed(2)}, estado ${item.estado}${
                item.proximaCuotaFecha ? `, próx. cuota ${item.proximaCuotaFecha}` : ''
              })`
          )
          .join('; ');
        lines.push(`   - Detalle de ventas propias con saldo pendiente: ${detail}`);
      }
    } else {
      lines.push('   - Ventas y Cobranza propias: sin ventas propias cargadas en este momento.');
    }
    if (verifiedCalculationsBlock) {
      lines.push('', verifiedCalculationsBlock);
    }
    return lines.join('\n');
  }

  if (live.activeBatches && live.activeBatches.length > 0) {
    const batchLines = live.activeBatches
      .map(
        (b) =>
          `${b.name} (${b.species}, ${b.currentCount} animales, día ${b.daysInCycle}${
            b.avgWeightKg !== undefined ? `, peso prom ${b.avgWeightKg} kg` : ''
          }, estado ${b.status})`
      )
      .join('; ');
    lines.push(`   - Lotes activos (${live.activeBatches.length}): ${batchLines}`);
  } else if (user.role !== 'USUARIO') {
    lines.push('   - Lotes activos: sin lotes activos cargados en este momento.');
  }

  if (live.inventorySummary) {
    const inv = live.inventorySummary;
    const lowList = inv.lowStockItems
      .map((i) => `${i.name}: ${i.quantity} ${i.unit} [${i.nivel}, crítico ${i.puntoCritico}]`)
      .join('; ');
    lines.push(
      `   - Almacén/Insumos: ${inv.totalItems} ítems totales, ${inv.criticalCount} en 🔴 rojo, ${inv.warningCount} en 🟡 amarillo.${
        lowList ? ` Detalle: ${lowList}` : ''
      }`
    );
  }

  if (isAdminOrSuperAdmin(user.role)) {
    if (live.salesOverviewSummary) {
      const so = live.salesOverviewSummary;
      lines.push(
        `   - Ventas y Cobranza globales: ${so.totalSalesCount} venta(s), vendido $${so.totalSoldUSD.toFixed(
          2
        )} USD, cobrado $${so.totalCollectedUSD.toFixed(2)} USD, pendiente $${so.totalPendingUSD.toFixed(
          2
        )} USD, ${so.overdueSalesCount} venta(s) atrasada(s).`
      );
    }
    if (live.payablesSummary) {
      const p = live.payablesSummary;
      const top = p.topOverdueInvoices
        .map((f) => `${f.numero} (${f.proveedor}, saldo $${f.saldoUSD.toFixed(2)}, vence ${f.fechaVencimiento})`)
        .join('; ');
      lines.push(
        `   - Compras/CxP: ${p.overdueCount} vencidas/en gracia (deuda vencida $${p.totalOverdueUSD.toFixed(
          2
        )}, riesgo mora $${p.totalLateFeeRiskUSD.toFixed(2)}), ${p.dueSoonCount} próximas a vencer.${
          top ? ` Prioritarias: ${top}` : ''
        }`
      );
    }
    if (live.financeSummary) {
      const f = live.financeSummary;
      lines.push(
        `   - Finanzas: ${f.openSalesInvoicesCount} facturas abiertas por cobrar ($${f.openSalesTotalUSD.toFixed(
          2
        )}), ${f.activeDualEntitiesCount} entidades duales registradas.`
      );
    }
    if (live.crmOcrSummary) {
      lines.push(
        `   - CRM/OCR: comprobantes OCR pendientes=${live.crmOcrSummary.pendingOcrPaymentsCount ?? 'sin dato'}, líneas WhatsApp conectadas=${live.crmOcrSummary.connectedWhatsappLines ?? 'sin dato'}.`
      );
    }
  }

  if (verifiedCalculationsBlock) {
    lines.push('', verifiedCalculationsBlock);
  }

  return lines.join('\n');
}
