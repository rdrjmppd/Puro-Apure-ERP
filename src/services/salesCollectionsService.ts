/**
 * Puro Apure ERP — Servicio de Dominio y Persistencia Offline-First
 * Módulo Ventas y Cobranza (VENDEDOR + Seguimiento CRM ADMIN/SUPERADMIN)
 */

import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage } from '../firebase/config';
import { DualEntity } from '../types/finance';
import {
  AgendaCobranzaItem,
  ClienteBasico,
  CobroComercial,
  CondicionCliente,
  CuotaPlanPago,
  EstadoActividadAgenda,
  EstadoCobranzaVenta,
  EstadoCuotaCobro,
  MetodoCobroComercial,
  ModalidadVenta,
  ResumenEvolucionVendedor,
  TipoActividadAgenda,
  VentaComercial,
} from '../types/salesCollections';
import { centsRound } from './financialAnalyticsService';
import { offlineSyncEngine } from './offlineSyncEngine';
import {
  sanitizeFirestorePayload,
  isNonRetryableFirestoreError,
  formatFirestoreWriteError,
} from '../utils/sanitizeFirestorePayload';

export const BASIC_CLIENTS_COLLECTION = 'clientes_directorio_basico';
export const SALES_COLLECTION = 'ventas_comerciales';
export const COLLECTIONS_COLLECTION = 'cobros_comerciales';
export const AGENDA_COLLECTION = 'agenda_cobranza';
export const DUAL_ENTITIES_COLLECTION = 'dual_entities';

const LOCAL_PENDING_STORAGE_KEY = 'puro_apure_sales_pending_overlay_v1';

interface LocalPendingOverlay {
  clients: Record<string, ClienteBasico>;
  sales: Record<string, VentaComercial>;
  cobros: Record<string, CobroComercial>;
  agenda: Record<string, AgendaCobranzaItem>;
}

const EMPTY_OVERLAY: LocalPendingOverlay = {
  clients: {},
  sales: {},
  cobros: {},
  agenda: {},
};

// =========================================================================
// 1. FUNCIONES PURAS DE DOMINIO (100% deterministas y probables sin red)
// =========================================================================

export function normalizeRifCedula(raw: string): string {
  return (raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function getTodayLocalYmd(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentLocalHm(now: Date = new Date()): string {
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function addDaysYmd(baseYmd: string, daysToAdd: number): string {
  const parts = baseYmd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return getTodayLocalYmd();
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + daysToAdd));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calcula (actualYmd - plannedYmd) en días calendario exactos sin desfase horario UTC.
 * Positivo => cobro/fecha posterior a la planificada (atraso).
 * Cero o negativo => cobro al día o anticipado.
 */
export function diffDaysYmd(plannedYmd: string, actualYmd: string): number {
  const p = plannedYmd.split('-').map(Number);
  const a = actualYmd.split('-').map(Number);
  if (p.length !== 3 || a.length !== 3 || p.some(Number.isNaN) || a.some(Number.isNaN)) {
    return 0;
  }
  const plannedMs = Date.UTC(p[0], p[1] - 1, p[2]);
  const actualMs = Date.UTC(a[0], a[1] - 1, a[2]);
  return Math.round((actualMs - plannedMs) / 86_400_000);
}

/**
 * Determina automáticamente si una venta corresponde a un cliente PRIMERA_VEZ o RECURRENTE.
 * Reglas:
 * - Si el cliente ya existía previamente en dual_entities / clientes_directorio_basico (no creado en este acto), es RECURRENTE.
 * - Si ya posee al menos una venta previa (por clienteId o RIF normalizado), es RECURRENTE.
 * - Si es un cliente nuevo sin ventas previas ni registro previo en la plataforma, es PRIMERA_VEZ.
 */
export function determineClientCondition(params: {
  clienteId?: string;
  rifCedula?: string;
  isNewClient?: boolean;
  existingDirectory: readonly Pick<ClienteBasico, 'id' | 'rifCedula' | 'source'>[];
  existingSales: readonly Pick<VentaComercial, 'clienteId' | 'clienteRifCedula'>[];
  existingDualEntities?: readonly Pick<DualEntity, 'id' | 'rifCedula'>[];
}): CondicionCliente {
  const normRif = normalizeRifCedula(params.rifCedula || '');
  const id = (params.clienteId || '').trim();

  // 1. Verificar ventas previas del mismo cliente
  const hasPriorSale = params.existingSales.some(
    (s) =>
      (id && s.clienteId === id) ||
      (normRif.length > 0 && normalizeRifCedula(s.clienteRifCedula) === normRif)
  );
  if (hasPriorSale) {
    return 'RECURRENTE';
  }

  // 2. Si el RIF ya existía en dual_entities (clientes históricos del ERP)
  if (params.existingDualEntities && params.existingDualEntities.length > 0) {
    const inDual = params.existingDualEntities.some(
      (e) =>
        (id && e.id === id) ||
        (normRif.length > 0 && normalizeRifCedula(e.rifCedula) === normRif)
    );
    if (inDual) {
      return 'RECURRENTE';
    }
  }

  // 3. Si el cliente fue seleccionado desde el directorio existente (incluyendo clientes migrados de dual_entities)
  if (!params.isNewClient) {
    const inDir = params.existingDirectory.some(
      (c) =>
        (id && c.id === id) ||
        (normRif.length > 0 && normalizeRifCedula(c.rifCedula) === normRif)
    );
    if (inDir) {
      return 'RECURRENTE';
    }
  }

  return 'PRIMERA_VEZ';
}

export interface GenerateScheduleInput {
  modalidadVenta: ModalidadVenta;
  montoTotalUSD: number;
  fechaVenta: string; // YYYY-MM-DD
  fechaVencimiento?: string; // obligatorio para CREDITO
  montoInicialUSD?: number; // opcional para CUOTAS
  numeroCuotas?: number; // obligatorio >= 1 para CUOTAS
  fechasCuotas?: string[]; // fechas personalizadas por cuota
  montosCuotas?: number[]; // montos personalizados por cuota
  intervaloDiasCuotas?: number; // default 30 si no se proveen fechas personalizadas
}

/**
 * Genera automáticamente el plan de pagos planificados según la modalidad de venta.
 * Garantiza suma exacta al centavo mediante centsRound.
 */
export function generatePaymentSchedule(input: GenerateScheduleInput): CuotaPlanPago[] {
  const total = centsRound(Number(input.montoTotalUSD) || 0);
  if (total <= 0) {
    throw new Error('El monto total de la venta debe ser mayor a 0 USD.');
  }
  const fechaVenta = (input.fechaVenta || getTodayLocalYmd()).trim();

  if (input.modalidadVenta === 'CONTADO') {
    return [
      {
        numero: 1,
        concepto: 'Pago de contado',
        fechaPlanificada: fechaVenta,
        montoPlanificadoUSD: total,
        montoCobradoUSD: 0,
        estado: 'PENDIENTE',
        diasAtraso: 0,
      },
    ];
  }

  if (input.modalidadVenta === 'CREDITO') {
    const vencimiento = (input.fechaVencimiento || '').trim();
    if (!vencimiento) {
      throw new Error('La fecha de vencimiento es obligatoria para ventas a crédito.');
    }
    return [
      {
        numero: 1,
        concepto: 'Pago a crédito al vencimiento',
        fechaPlanificada: vencimiento,
        montoPlanificadoUSD: total,
        montoCobradoUSD: 0,
        estado: 'PENDIENTE',
        diasAtraso: 0,
      },
    ];
  }

  // Modalidad CUOTAS
  const nCuotas = Math.floor(Number(input.numeroCuotas) || 0);
  if (nCuotas < 1 || nCuotas > 60) {
    throw new Error('El número de cuotas debe estar entre 1 y 60.');
  }

  const inicial = centsRound(Math.max(0, Number(input.montoInicialUSD) || 0));
  if (inicial >= total) {
    throw new Error('El monto inicial debe ser menor al monto total de la venta.');
  }

  const plan: CuotaPlanPago[] = [];
  if (inicial > 0) {
    plan.push({
      numero: 0,
      concepto: 'Inicial',
      fechaPlanificada: fechaVenta,
      montoPlanificadoUSD: inicial,
      montoCobradoUSD: 0,
      estado: 'PENDIENTE',
      diasAtraso: 0,
    });
  }

  const saldoAFinanciar = centsRound(total - inicial);
  const intervalo = Math.max(1, Math.floor(Number(input.intervaloDiasCuotas) || 30));

  const customAmountsValid =
    Array.isArray(input.montosCuotas) &&
    input.montosCuotas.length === nCuotas &&
    input.montosCuotas.every((m) => Number(m) > 0);

  let montosCalculados: number[] = [];
  if (customAmountsValid && input.montosCuotas) {
    montosCalculados = input.montosCuotas.map((m) => centsRound(Number(m)));
    const sumaCustom = centsRound(montosCalculados.reduce((acc, v) => acc + v, 0));
    if (Math.abs(sumaCustom - saldoAFinanciar) > 0.02) {
      throw new Error(
        `La suma de las cuotas ($${sumaCustom.toFixed(2)}) debe coincidir con el saldo a financiar ($${saldoAFinanciar.toFixed(2)}).`
      );
    }
  } else {
    const baseCuota = centsRound(saldoAFinanciar / nCuotas);
    let acumulado = 0;
    for (let i = 0; i < nCuotas; i++) {
      if (i === nCuotas - 1) {
        montosCalculados.push(centsRound(saldoAFinanciar - acumulado));
      } else {
        montosCalculados.push(baseCuota);
        acumulado = centsRound(acumulado + baseCuota);
      }
    }
  }

  for (let i = 0; i < nCuotas; i++) {
    const customDate =
      Array.isArray(input.fechasCuotas) && input.fechasCuotas[i] && input.fechasCuotas[i].trim()
        ? input.fechasCuotas[i].trim()
        : addDaysYmd(fechaVenta, intervalo * (i + 1));

    plan.push({
      numero: i + 1,
      concepto: `Cuota ${i + 1} de ${nCuotas}`,
      fechaPlanificada: customDate,
      montoPlanificadoUSD: montosCalculados[i],
      montoCobradoUSD: 0,
      estado: 'PENDIENTE',
      diasAtraso: 0,
    });
  }

  return plan;
}

/**
 * Calcula estado automático (COBRADO_AL_DIA, ATRASADO o PENDIENTE) y días de atraso
 * comparando la fecha planificada contra la fecha real de cobro (o fecha actual si sigue pendiente).
 */
export function computeInstallmentDelayStatus(
  fechaPlanificada: string,
  fechaCobroReal?: string,
  referenceTodayYmd: string = getTodayLocalYmd()
): { estado: EstadoCuotaCobro; diasAtraso: number } {
  if (fechaCobroReal && fechaCobroReal.trim()) {
    const diff = diffDaysYmd(fechaPlanificada, fechaCobroReal.trim());
    const diasAtraso = Math.max(0, diff);
    return {
      estado: diasAtraso > 0 ? 'ATRASADO' : 'COBRADO_AL_DIA',
      diasAtraso,
    };
  }

  const diffToday = diffDaysYmd(fechaPlanificada, referenceTodayYmd);
  const diasAtraso = Math.max(0, diffToday);
  return {
    estado: diasAtraso > 0 ? 'ATRASADO' : 'PENDIENTE',
    diasAtraso,
  };
}

export function evaluateSaleCollectionStatus(
  planPagos: readonly CuotaPlanPago[],
  montoCobradoUSD: number,
  saldoPendienteUSD: number,
  referenceTodayYmd: string = getTodayLocalYmd()
): EstadoCobranzaVenta {
  if (centsRound(saldoPendienteUSD) <= 0) {
    return 'SALDADO';
  }
  const hasOverduePending = planPagos.some((c) => {
    const pendingInCuota = centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD);
    if (pendingInCuota <= 0) return false;
    return computeInstallmentDelayStatus(c.fechaPlanificada, undefined, referenceTodayYmd).estado === 'ATRASADO';
  });
  if (hasOverduePending) {
    return 'ATRASADO';
  }
  return centsRound(montoCobradoUSD) > 0 ? 'PARCIAL' : 'PENDIENTE';
}

export interface RegisterPaymentInput {
  montoCobradoUSD: number;
  fechaCobro: string; // YYYY-MM-DD
  horaCobro: string; // HH:mm
  metodoPago: MetodoCobroComercial;
  cuotaNumero?: number;
  referencia?: string;
  comprobanteUrl?: string;
  comprobanteNombre?: string;
  observaciones?: string;
  cobroId?: string;
  registradoEn?: string;
}

/**
 * Aplica un cobro real sobre una VentaComercial de forma pura y exacta (centsRound).
 * - Actualiza cuotas del plan de pagos y calcula puntualidad/atraso automáticamente.
 * - Reduce saldoPendienteUSD y actualiza estadoCobranza (CONTADO => SALDADO al completar el monto).
 */
export function applyPaymentToSale(
  sale: VentaComercial,
  input: RegisterPaymentInput
): { updatedSale: VentaComercial; cobroRecord: CobroComercial } {
  const monto = centsRound(Number(input.montoCobradoUSD) || 0);
  if (monto <= 0) {
    throw new Error('El monto cobrado debe ser mayor a 0 USD.');
  }
  if (monto > centsRound(sale.saldoPendienteUSD + 0.01)) {
    throw new Error(
      `El monto cobrado ($${monto.toFixed(2)}) excede el saldo pendiente ($${sale.saldoPendienteUSD.toFixed(2)}).`
    );
  }

  const fechaCobro = (input.fechaCobro || getTodayLocalYmd()).trim();
  const horaCobro = (input.horaCobro || getCurrentLocalHm()).trim();
  const registradoEn = input.registradoEn || new Date().toISOString();

  const updatedPlan: CuotaPlanPago[] = sale.planPagos.map((c) => ({ ...c }));

  // Determinar cuota objetivo (si el vendedor seleccionó una o la primera con saldo pendiente)
  let targetIndex = -1;
  if (typeof input.cuotaNumero === 'number') {
    targetIndex = updatedPlan.findIndex(
      (c) => c.numero === input.cuotaNumero && centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD) > 0
    );
  }
  if (targetIndex === -1) {
    targetIndex = updatedPlan.findIndex(
      (c) => centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD) > 0
    );
  }

  let primaryFechaPlanificada = sale.fechaVenta;
  let primaryCuotaNumero: number | undefined;
  let remaining = monto;

  if (targetIndex >= 0) {
    primaryFechaPlanificada = updatedPlan[targetIndex].fechaPlanificada;
    primaryCuotaNumero = updatedPlan[targetIndex].numero;

    // Aplicar primero a la cuota seleccionada y luego en cascada si hay excedente
    const orderIndices = [
      targetIndex,
      ...updatedPlan.map((_, idx) => idx).filter((idx) => idx !== targetIndex),
    ];

    for (const idx of orderIndices) {
      if (remaining <= 0) break;
      const cuota = updatedPlan[idx];
      const pendienteCuota = centsRound(cuota.montoPlanificadoUSD - cuota.montoCobradoUSD);
      if (pendienteCuota <= 0) continue;

      const aplicado = Math.min(remaining, pendienteCuota);
      cuota.montoCobradoUSD = centsRound(cuota.montoCobradoUSD + aplicado);
      remaining = centsRound(remaining - aplicado);

      if (centsRound(cuota.montoPlanificadoUSD - cuota.montoCobradoUSD) <= 0) {
        cuota.fechaCobroReal = fechaCobro;
        const evalStatus = computeInstallmentDelayStatus(cuota.fechaPlanificada, fechaCobro, fechaCobro);
        cuota.estado = evalStatus.estado;
        cuota.diasAtraso = evalStatus.diasAtraso;
      }
    }
  }

  const punt = computeInstallmentDelayStatus(primaryFechaPlanificada, fechaCobro, fechaCobro);
  const estadoPuntualidad: 'COBRADO_AL_DIA' | 'ATRASADO' =
    punt.diasAtraso > 0 ? 'ATRASADO' : 'COBRADO_AL_DIA';

  const nuevoMontoCobrado = centsRound(sale.montoCobradoUSD + monto);
  const nuevoSaldoPendiente = centsRound(Math.max(0, sale.montoTotalUSD - nuevoMontoCobrado));
  const nuevoEstado = evaluateSaleCollectionStatus(
    updatedPlan,
    nuevoMontoCobrado,
    nuevoSaldoPendiente,
    fechaCobro
  );

  const updatedSale: VentaComercial = {
    ...sale,
    planPagos: updatedPlan,
    montoCobradoUSD: nuevoMontoCobrado,
    saldoPendienteUSD: nuevoSaldoPendiente,
    estadoCobranza: nuevoEstado,
    ultimoCobroEn: registradoEn,
    updatedAt: registradoEn,
  };

  const cobroRecord: CobroComercial = {
    id: input.cobroId || `cob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ventaId: sale.id,
    ...(typeof primaryCuotaNumero === 'number' ? { cuotaNumero: primaryCuotaNumero } : {}),
    vendedorUid: sale.vendedorUid,
    vendedorNombre: sale.vendedorNombre,
    clienteId: sale.clienteId,
    clienteNombre: sale.clienteNombre,
    montoCobradoUSD: monto,
    fechaPlanificada: primaryFechaPlanificada,
    fechaCobro,
    horaCobro,
    registradoEn,
    metodoPago: input.metodoPago,
    ...(input.referencia?.trim() ? { referencia: input.referencia.trim() } : {}),
    ...(input.comprobanteUrl ? { comprobanteUrl: input.comprobanteUrl } : {}),
    ...(input.comprobanteNombre ? { comprobanteNombre: input.comprobanteNombre } : {}),
    estadoPuntualidad,
    diasAtraso: punt.diasAtraso,
    ...(input.observaciones?.trim() ? { observaciones: input.observaciones.trim() } : {}),
  };

  return { updatedSale, cobroRecord };
}

/**
 * Construye el resumen consolidado de evolución de cobranza por vendedor para CRM (ADMIN/SUPERADMIN).
 */
export function buildSellerEvolutionSummaries(
  sellerProfiles: readonly { uid: string; displayName: string; email?: string; telefono?: string; role?: string }[],
  sales: readonly VentaComercial[],
  cobros: readonly CobroComercial[],
  agenda: readonly AgendaCobranzaItem[],
  referenceTodayYmd: string = getTodayLocalYmd()
): ResumenEvolucionVendedor[] {
  const map = new Map<string, ResumenEvolucionVendedor>();

  const ensureEntry = (uid: string, name: string, email?: string, telefono?: string): ResumenEvolucionVendedor => {
    const existing = map.get(uid);
    if (existing) {
      if (!existing.vendedorTelefono && telefono) existing.vendedorTelefono = telefono;
      if (!existing.vendedorEmail && email) existing.vendedorEmail = email;
      return existing;
    }
    const created: ResumenEvolucionVendedor = {
      vendedorUid: uid,
      vendedorNombre: name || 'Vendedor',
      vendedorEmail: email,
      vendedorTelefono: telefono || '',
      totalVentasCount: 0,
      montoVendidoUSD: 0,
      montoCobradoUSD: 0,
      saldoPendienteUSD: 0,
      porcentajeRecuperacion: 0,
      clientesPrimeraVez: 0,
      clientesRecurrentes: 0,
      cobrosAlDia: 0,
      cobrosAtrasados: 0,
      cuotasPendientesVencidas: 0,
      visitasPlanificadas: 0,
      visitasRealizadas: 0,
      llamadasPlanificadas: 0,
      llamadasRealizadas: 0,
    };
    map.set(uid, created);
    return created;
  };

  // 1. Sembrar todos los usuarios con rol VENDEDOR (aunque aún no tengan ventas)
  for (const p of sellerProfiles) {
    if (!p.role || p.role === 'VENDEDOR') {
      ensureEntry(p.uid, p.displayName, p.email, p.telefono);
    }
  }

  // 2. Acumular ventas
  for (const s of sales) {
    const entry = ensureEntry(s.vendedorUid, s.vendedorNombre, undefined, s.vendedorTelefono);
    entry.totalVentasCount += 1;
    entry.montoVendidoUSD = centsRound(entry.montoVendidoUSD + s.montoTotalUSD);
    entry.montoCobradoUSD = centsRound(entry.montoCobradoUSD + s.montoCobradoUSD);
    entry.saldoPendienteUSD = centsRound(entry.saldoPendienteUSD + s.saldoPendienteUSD);
    if (s.condicionCliente === 'PRIMERA_VEZ') entry.clientesPrimeraVez += 1;
    else entry.clientesRecurrentes += 1;

    for (const cuota of s.planPagos) {
      const pendiente = centsRound(cuota.montoPlanificadoUSD - cuota.montoCobradoUSD);
      if (pendiente > 0) {
        const st = computeInstallmentDelayStatus(cuota.fechaPlanificada, undefined, referenceTodayYmd);
        if (st.estado === 'ATRASADO') {
          entry.cuotasPendientesVencidas += 1;
        }
      }
    }

    if (!entry.ultimaActividadEn || s.registradoEn > entry.ultimaActividadEn) {
      entry.ultimaActividadEn = s.registradoEn;
    }
  }

  // 3. Acumular cobros
  for (const c of cobros) {
    const entry = ensureEntry(c.vendedorUid, c.vendedorNombre);
    if (c.estadoPuntualidad === 'ATRASADO') entry.cobrosAtrasados += 1;
    else entry.cobrosAlDia += 1;
    if (!entry.ultimaActividadEn || c.registradoEn > entry.ultimaActividadEn) {
      entry.ultimaActividadEn = c.registradoEn;
    }
  }

  // 4. Acumular agenda (visitas y llamadas)
  for (const a of agenda) {
    const entry = ensureEntry(a.vendedorUid, a.vendedorNombre);
    if (a.tipo === 'VISITA') {
      entry.visitasPlanificadas += 1;
      if (a.estado === 'REALIZADA') entry.visitasRealizadas += 1;
    } else {
      entry.llamadasPlanificadas += 1;
      if (a.estado === 'REALIZADA') entry.llamadasRealizadas += 1;
    }
    if (!entry.ultimaActividadEn || a.registradoEn > entry.ultimaActividadEn) {
      entry.ultimaActividadEn = a.registradoEn;
    }
  }

  // 5. Calcular porcentaje de recuperación
  for (const entry of map.values()) {
    entry.porcentajeRecuperacion =
      entry.montoVendidoUSD > 0
        ? centsRound((entry.montoCobradoUSD / entry.montoVendidoUSD) * 100)
        : 0;
  }

  return Array.from(map.values()).sort((a, b) => b.montoVendidoUSD - a.montoVendidoUSD);
}

/**
 * Fusiona registros en vivo de Firestore con registros pendientes offline sin duplicados por ID.
 * Si un registro ya apareció sincronizado en Firestore, prevalece el registro en vivo
 * (a menos que el pendiente local sea una actualización más reciente en timestamp).
 */
export function mergeLiveAndPendingRecords<T extends { id: string; updatedAt?: string; registradoEn?: string }>(
  live: readonly T[],
  pending: readonly T[]
): T[] {
  const byId = new Map<string, T>();
  for (const item of live) {
    byId.set(item.id, item);
  }
  for (const p of pending) {
    const existing = byId.get(p.id);
    if (!existing) {
      byId.set(p.id, p);
    } else {
      const existingTs = existing.updatedAt || existing.registradoEn || '';
      const pendingTs = p.updatedAt || p.registradoEn || '';
      if (pendingTs > existingTs) {
        byId.set(p.id, p);
      }
    }
  }
  return Array.from(byId.values());
}

/**
 * Motor puro de deduplicación de cola offline por (collectionName + docId),
 * garantizando que múltiples encolados o reintentos al reconectar jamás creen duplicados.
 */
export interface OfflineQueuedOp {
  collectionName: string;
  docId: string;
  payload: Record<string, any>;
  enqueuedAt: number;
}

export function deduplicateOfflineOperations(ops: readonly OfflineQueuedOp[]): OfflineQueuedOp[] {
  const latestByKey = new Map<string, OfflineQueuedOp>();
  for (const op of ops) {
    const key = `${op.collectionName}/${op.docId}`;
    const prev = latestByKey.get(key);
    if (!prev || op.enqueuedAt >= prev.enqueuedAt) {
      latestByKey.set(key, op);
    }
  }
  return Array.from(latestByKey.values()).sort((a, b) => a.enqueuedAt - b.enqueuedAt);
}

// =========================================================================
// 2. OVERLAY LOCAL PARA OPERACIÓN OFFLINE INMEDIATA SIN DUPLICADOS
// =========================================================================

function readPendingOverlay(): LocalPendingOverlay {
  if (typeof localStorage === 'undefined') return { ...EMPTY_OVERLAY };
  try {
    const raw = localStorage.getItem(LOCAL_PENDING_STORAGE_KEY);
    if (!raw) return { clients: {}, sales: {}, cobros: {}, agenda: {} };
    const parsed = JSON.parse(raw);
    return {
      clients: parsed?.clients || {},
      sales: parsed?.sales || {},
      cobros: parsed?.cobros || {},
      agenda: parsed?.agenda || {},
    };
  } catch {
    return { clients: {}, sales: {}, cobros: {}, agenda: {} };
  }
}

function writePendingOverlay(overlay: LocalPendingOverlay): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_PENDING_STORAGE_KEY, JSON.stringify(overlay));
  } catch {
    // ignore quota limits
  }
}

function markPendingLocal<K extends keyof LocalPendingOverlay>(
  bucket: K,
  record: LocalPendingOverlay[K][string]
): void {
  const overlay = readPendingOverlay();
  overlay[bucket][record.id] = { ...record, pendingOfflineSync: true };
  writePendingOverlay(overlay);
}

function clearPendingIds<K extends keyof LocalPendingOverlay>(bucket: K, syncedIds: readonly string[]): void {
  if (syncedIds.length === 0) return;
  const overlay = readPendingOverlay();
  let changed = false;
  for (const id of syncedIds) {
    if (overlay[bucket][id]) {
      delete overlay[bucket][id];
      changed = true;
    }
  }
  if (changed) {
    writePendingOverlay(overlay);
  }
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

// =========================================================================
// 3. SERVICIO FIRESTORE + STORAGE + OFFLINE SYNC ENGINE
// =========================================================================

export class SalesCollectionsService {
  /**
   * Poblamiento inicial idempotente de clientes_directorio_basico desde dual_entities (CRM/BRM).
   * Garantiza que ningún cliente antiguo sea marcado como PRIMERA_VEZ.
   * Escribe estrictamente datos de identificación (cero saldos).
   */
  static async syncDualEntitiesToBasicDirectory(
    entities: readonly DualEntity[]
  ): Promise<{ syncedCount: number; skippedCount: number }> {
    const clientEntities = entities.filter(
      (e) => Array.isArray(e.roles) && e.roles.includes('CLIENTE') && e.id && e.name && e.rifCedula
    );
    const skippedCount = entities.length - clientEntities.length;
    if (!db || clientEntities.length === 0) {
      return { syncedCount: 0, skippedCount };
    }

    const nowIso = new Date().toISOString();
    let syncedCount = 0;

    // Chunks de 400 operaciones para respetar límite de 500 de Firestore writeBatch
    for (let i = 0; i < clientEntities.length; i += 400) {
      const chunk = clientEntities.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const ent of chunk) {
        const basicRecord: ClienteBasico = sanitizeFirestorePayload({
          id: ent.id,
          name: ent.name.trim(),
          rifCedula: ent.rifCedula.trim().toUpperCase(),
          ...(ent.city?.trim() ? { city: ent.city.trim() } : {}),
          ...(ent.phone?.trim() ? { phone: ent.phone.trim() } : {}),
          source: 'DUAL_ENTITY',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        batch.set(doc(db, BASIC_CLIENTS_COLLECTION, ent.id), basicRecord, { merge: true });
      }
      await batch.commit();
      syncedCount += chunk.length;
    }

    return { syncedCount, skippedCount };
  }

  /**
   * Registra un cliente nuevo desde el módulo del VENDEDOR:
   * - Escribe en clientes_directorio_basico (identificación básica)
   * - Escribe en dual_entities (roles: ['CLIENTE'], saldos en 0) para integración CRM/BRM sin duplicación
   * - Soporta operación offline con ID determinista sin duplicados
   */
  static async registerBasicClient(params: {
    name: string;
    rifCedula: string;
    city?: string;
    phone?: string;
    vendedorUid: string;
    existingDirectory: readonly ClienteBasico[];
  }): Promise<{ client: ClienteBasico; alreadyExisted: boolean }> {
    const cleanName = params.name.trim();
    const cleanRif = params.rifCedula.trim().toUpperCase();
    if (!cleanName || cleanRif.length < 3) {
      throw new Error('Ingrese el nombre del cliente y su RIF o cédula (mínimo 3 caracteres).');
    }

    const normRif = normalizeRifCedula(cleanRif);
    const existing = params.existingDirectory.find(
      (c) => normalizeRifCedula(c.rifCedula) === normRif
    );
    if (existing) {
      return { client: existing, alreadyExisted: true };
    }

    const nowIso = new Date().toISOString();
    const clientId = `cli_${normRif.toLowerCase().slice(0, 18)}_${Date.now().toString(36)}`;

    const basicClient: ClienteBasico = sanitizeFirestorePayload({
      id: clientId,
      name: cleanName,
      rifCedula: cleanRif,
      ...(params.city?.trim() ? { city: params.city.trim() } : {}),
      ...(params.phone?.trim() ? { phone: params.phone.trim() } : {}),
      source: 'VENDEDOR',
      createdByVendedorUid: params.vendedorUid,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const dualEntityPayload = sanitizeFirestorePayload({
      id: clientId,
      name: cleanName,
      rifCedula: cleanRif,
      roles: ['CLIENTE'],
      city: params.city?.trim() || 'San Fernando de Apure',
      address: '',
      phone: params.phone?.trim() || '',
      balanceUSD: 0,
      balanceVES: 0,
      balancePorCobrarUSD: 0,
      balancePorPagarUSD: 0,
      createdByVendedorUid: params.vendedorUid,
      lastUpdatedTimestamp: Date.now(),
    });

    const enqueueOffline = async () => {
      markPendingLocal('clients', basicClient);
      await offlineSyncEngine.enqueueMutation(
        BASIC_CLIENTS_COLLECTION,
        clientId,
        'SET',
        basicClient,
        { offline: true }
      );
      await offlineSyncEngine.enqueueMutation(
        DUAL_ENTITIES_COLLECTION,
        clientId,
        'SET',
        dualEntityPayload,
        { offline: true }
      );
    };

    if (!db || isBrowserOffline()) {
      await enqueueOffline();
      return { client: { ...basicClient, pendingOfflineSync: true }, alreadyExisted: false };
    }

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, BASIC_CLIENTS_COLLECTION, clientId), basicClient, { merge: true });
      batch.set(doc(db, DUAL_ENTITIES_COLLECTION, clientId), dualEntityPayload, { merge: true });
      await batch.commit();
      return { client: basicClient, alreadyExisted: false };
    } catch (err) {
      console.warn('[SalesCollectionsService] Registro de cliente encolado offline:', err);
      await enqueueOffline();
      return { client: { ...basicClient, pendingOfflineSync: true }, alreadyExisted: false };
    }
  }

  /**
   * Crea una nueva VentaComercial con generación automática de plan de pagos y soporte offline sin duplicados.
   */
  static async createSale(params: {
    vendedorUid: string;
    vendedorNombre: string;
    vendedorTelefono?: string;
    cliente: ClienteBasico;
    isNewClient: boolean;
    existingDirectory: readonly ClienteBasico[];
    existingSales: readonly VentaComercial[];
    productoNombre: string;
    cantidad: number;
    unidad?: string;
    precioUnitarioUSD: number;
    fechaVenta: string;
    modalidadVenta: ModalidadVenta;
    montoInicialUSD?: number;
    numeroCuotas?: number;
    fechaVencimiento?: string;
    fechasCuotas?: string[];
    montosCuotas?: number[];
    intervaloDiasCuotas?: number;
    notas?: string;
  }): Promise<VentaComercial> {
    const producto = params.productoNombre.trim();
    const cantidad = centsRound(Number(params.cantidad) || 0);
    const precioUnit = centsRound(Number(params.precioUnitarioUSD) || 0);
    if (!producto) throw new Error('Indique el producto vendido.');
    if (cantidad <= 0) throw new Error('La cantidad vendida debe ser mayor a 0.');
    if (precioUnit <= 0) throw new Error('El precio unitario en USD debe ser mayor a 0.');

    const montoTotalUSD = centsRound(cantidad * precioUnit);
    const fechaVenta = (params.fechaVenta || getTodayLocalYmd()).trim();

    const planPagos = generatePaymentSchedule({
      modalidadVenta: params.modalidadVenta,
      montoTotalUSD,
      fechaVenta,
      fechaVencimiento: params.fechaVencimiento,
      montoInicialUSD: params.montoInicialUSD,
      numeroCuotas: params.numeroCuotas,
      fechasCuotas: params.fechasCuotas,
      montosCuotas: params.montosCuotas,
      intervaloDiasCuotas: params.intervaloDiasCuotas,
    });

    const condicionCliente = determineClientCondition({
      clienteId: params.cliente.id,
      rifCedula: params.cliente.rifCedula,
      isNewClient: params.isNewClient,
      existingDirectory: params.existingDirectory,
      existingSales: params.existingSales,
    });

    const nowIso = new Date().toISOString();
    const saleId = `vta_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const saleRecord: VentaComercial = sanitizeFirestorePayload({
      id: saleId,
      vendedorUid: params.vendedorUid,
      vendedorNombre: params.vendedorNombre.trim() || 'Vendedor',
      ...(params.vendedorTelefono?.trim() ? { vendedorTelefono: params.vendedorTelefono.trim() } : {}),
      registradoEn: nowIso,
      clienteId: params.cliente.id,
      clienteNombre: params.cliente.name,
      clienteRifCedula: params.cliente.rifCedula,
      condicionCliente,
      productoNombre: producto,
      cantidad,
      ...(params.unidad?.trim() ? { unidad: params.unidad.trim() } : {}),
      precioUnitarioUSD: precioUnit,
      montoTotalUSD,
      fechaVenta,
      modalidadVenta: params.modalidadVenta,
      ...(params.modalidadVenta === 'CUOTAS' && params.montoInicialUSD
        ? { montoInicialUSD: centsRound(params.montoInicialUSD) }
        : {}),
      ...(params.modalidadVenta === 'CUOTAS' && params.numeroCuotas
        ? { numeroCuotas: Math.floor(params.numeroCuotas) }
        : {}),
      ...(params.modalidadVenta === 'CREDITO' && params.fechaVencimiento
        ? { fechaVencimiento: params.fechaVencimiento }
        : {}),
      ...(params.notas?.trim() ? { notas: params.notas.trim() } : {}),
      planPagos,
      montoCobradoUSD: 0,
      saldoPendienteUSD: montoTotalUSD,
      estadoCobranza: evaluateSaleCollectionStatus(planPagos, 0, montoTotalUSD),
      updatedAt: nowIso,
    });

    const enqueueOffline = async () => {
      markPendingLocal('sales', saleRecord);
      await offlineSyncEngine.enqueueMutation(
        SALES_COLLECTION,
        saleId,
        'SET',
        saleRecord,
        { offline: true }
      );
    };

    if (!db || isBrowserOffline()) {
      await enqueueOffline();
      return { ...saleRecord, pendingOfflineSync: true };
    }

    try {
      await setDoc(doc(db, SALES_COLLECTION, saleId), saleRecord);
      return saleRecord;
    } catch (err) {
      if (isNonRetryableFirestoreError(err)) {
        console.error('[SalesCollectionsService] Escritura de venta rechazada por Firestore:', err);
        throw new Error(formatFirestoreWriteError(err, 'la venta comercial'));
      }
      console.warn('[SalesCollectionsService] Venta encolada offline:', err);
      await enqueueOffline();
      return { ...saleRecord, pendingOfflineSync: true };
    }
  }

  /**
   * Sube opcionalmente un comprobante de cobro (imagen o PDF <= 5 MB) a Firebase Storage
   * bajo /ventas_comprobantes/{vendedorUid}/{ventaId}/{fileId}.
   */
  static async uploadReceiptFile(
    file: File,
    vendedorUid: string,
    ventaId: string
  ): Promise<{ url: string; fileName: string }> {
    const maxBytes = 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error('El comprobante supera el límite máximo permitido de 5 MB.');
    }
    const isAllowedMime = file.type.startsWith('image/') || file.type === 'application/pdf';
    if (!isAllowedMime) {
      throw new Error('Formato de comprobante no permitido. Use imagen (JPG/PNG/WebP) o PDF.');
    }
    if (!storage || isBrowserOffline()) {
      throw new Error(
        'La carga de archivo comprobante requiere conexión a internet. Puede registrar el cobro con número de referencia ahora y adjuntar el archivo luego.'
      );
    }

    const safeExt = (file.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    const fileId = `comp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${safeExt}`;
    const objectRef = storageRef(storage, `ventas_comprobantes/${vendedorUid}/${ventaId}/${fileId}`);
    await uploadBytes(objectRef, file, { contentType: file.type });
    const url = await getDownloadURL(objectRef);
    return { url, fileName: file.name };
  }

  /**
   * Registra un cobro real sobre una VentaComercial y actualiza su plan de pagos y saldo pendiente.
   * Atómico en línea (writeBatch) y deduplicado en cola offline al perder red.
   */
  static async registerPayment(
    sale: VentaComercial,
    input: RegisterPaymentInput & { receiptFile?: File | null }
  ): Promise<{ updatedSale: VentaComercial; cobroRecord: CobroComercial }> {
    let comprobanteUrl = input.comprobanteUrl;
    let comprobanteNombre = input.comprobanteNombre;

    if (input.receiptFile && !isBrowserOffline()) {
      const uploaded = await this.uploadReceiptFile(input.receiptFile, sale.vendedorUid, sale.id);
      comprobanteUrl = uploaded.url;
      comprobanteNombre = uploaded.fileName;
    }

    const { updatedSale, cobroRecord } = applyPaymentToSale(sale, {
      ...input,
      comprobanteUrl,
      comprobanteNombre,
    });

    const cleanSaleUpdate = sanitizeFirestorePayload({
      planPagos: updatedSale.planPagos,
      montoCobradoUSD: updatedSale.montoCobradoUSD,
      saldoPendienteUSD: updatedSale.saldoPendienteUSD,
      estadoCobranza: updatedSale.estadoCobranza,
      ultimoCobroEn: updatedSale.ultimoCobroEn,
      updatedAt: updatedSale.updatedAt,
    });
    const cleanCobro = sanitizeFirestorePayload(cobroRecord);

    const enqueueOffline = async () => {
      markPendingLocal('sales', updatedSale);
      markPendingLocal('cobros', cleanCobro);
      // Si la venta fue creada offline, guardamos el documento completo en SET para garantizar existencia
      if (sale.pendingOfflineSync) {
        await offlineSyncEngine.enqueueMutation(
          SALES_COLLECTION,
          updatedSale.id,
          'SET',
          sanitizeFirestorePayload(updatedSale),
          { offline: true }
        );
      } else {
        await offlineSyncEngine.enqueueMutation(
          SALES_COLLECTION,
          updatedSale.id,
          'UPDATE',
          cleanSaleUpdate,
          { offline: true }
        );
      }
      await offlineSyncEngine.enqueueMutation(
        COLLECTIONS_COLLECTION,
        cleanCobro.id,
        'SET',
        cleanCobro,
        { offline: true }
      );
    };

    if (!db || isBrowserOffline()) {
      await enqueueOffline();
      return {
        updatedSale: { ...updatedSale, pendingOfflineSync: true },
        cobroRecord: { ...cleanCobro, pendingOfflineSync: true },
      };
    }

    try {
      const batch = writeBatch(db);
      if (sale.pendingOfflineSync) {
        batch.set(doc(db, SALES_COLLECTION, updatedSale.id), sanitizeFirestorePayload(updatedSale), {
          merge: true,
        });
      } else {
        batch.update(doc(db, SALES_COLLECTION, updatedSale.id), cleanSaleUpdate);
      }
      batch.set(doc(db, COLLECTIONS_COLLECTION, cleanCobro.id), cleanCobro);
      await batch.commit();
      return { updatedSale, cobroRecord: cleanCobro };
    } catch (err) {
      if (isNonRetryableFirestoreError(err)) {
        console.error('[SalesCollectionsService] Escritura de cobro rechazada por Firestore:', err);
        throw new Error(formatFirestoreWriteError(err, 'el cobro comercial'));
      }
      console.warn('[SalesCollectionsService] Cobro encolado offline:', err);
      await enqueueOffline();
      return {
        updatedSale: { ...updatedSale, pendingOfflineSync: true },
        cobroRecord: { ...cleanCobro, pendingOfflineSync: true },
      };
    }
  }

  /**
   * Registra una visita o llamada planificada en la agenda de cobranza del vendedor (con soporte offline).
   */
  static async createAgendaActivity(params: {
    vendedorUid: string;
    vendedorNombre: string;
    clienteId: string;
    clienteNombre: string;
    ventaId?: string;
    tipo: TipoActividadAgenda;
    fechaPlanificada: string;
    horaPlanificada?: string;
    estado?: EstadoActividadAgenda;
    resultado?: string;
    notas?: string;
  }): Promise<AgendaCobranzaItem> {
    if (!params.clienteId || !params.fechaPlanificada) {
      throw new Error('Seleccione el cliente y la fecha planificada de la actividad.');
    }

    const nowIso = new Date().toISOString();
    const id = `agd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const record: AgendaCobranzaItem = sanitizeFirestorePayload({
      id,
      vendedorUid: params.vendedorUid,
      vendedorNombre: params.vendedorNombre.trim() || 'Vendedor',
      clienteId: params.clienteId,
      clienteNombre: params.clienteNombre,
      ...(params.ventaId ? { ventaId: params.ventaId } : {}),
      tipo: params.tipo,
      fechaPlanificada: params.fechaPlanificada.trim(),
      ...(params.horaPlanificada?.trim() ? { horaPlanificada: params.horaPlanificada.trim() } : {}),
      estado: params.estado || 'PLANIFICADA',
      ...(params.resultado?.trim() ? { resultado: params.resultado.trim() } : {}),
      ...(params.notas?.trim() ? { notas: params.notas.trim() } : {}),
      registradoEn: nowIso,
      updatedAt: nowIso,
    });

    const enqueueOffline = async () => {
      markPendingLocal('agenda', record);
      await offlineSyncEngine.enqueueMutation(
        AGENDA_COLLECTION,
        id,
        'SET',
        record,
        { offline: true }
      );
    };

    if (!db || isBrowserOffline()) {
      await enqueueOffline();
      return { ...record, pendingOfflineSync: true };
    }

    try {
      await setDoc(doc(db, AGENDA_COLLECTION, id), record);
      return record;
    } catch (err) {
      if (isNonRetryableFirestoreError(err)) {
        console.error('[SalesCollectionsService] Escritura de agenda rechazada por Firestore:', err);
        throw new Error(formatFirestoreWriteError(err, 'la actividad de agenda'));
      }
      console.warn('[SalesCollectionsService] Actividad de agenda encolada offline:', err);
      await enqueueOffline();
      return { ...record, pendingOfflineSync: true };
    }
  }

  /**
   * Actualiza resultado/estado de una visita o llamada en agenda (con soporte offline).
   */
  static async updateAgendaActivity(
    existing: AgendaCobranzaItem,
    updates: { estado: EstadoActividadAgenda; resultado?: string; fechaPlanificada?: string }
  ): Promise<AgendaCobranzaItem> {
    const nowIso = new Date().toISOString();
    const updated: AgendaCobranzaItem = sanitizeFirestorePayload({
      ...existing,
      estado: updates.estado,
      ...(updates.resultado !== undefined ? { resultado: updates.resultado.trim() } : {}),
      ...(updates.fechaPlanificada?.trim() ? { fechaPlanificada: updates.fechaPlanificada.trim() } : {}),
      updatedAt: nowIso,
    });

    const enqueueOffline = async () => {
      markPendingLocal('agenda', updated);
      await offlineSyncEngine.enqueueMutation(
        AGENDA_COLLECTION,
        updated.id,
        'SET',
        updated,
        { offline: true }
      );
    };

    if (!db || isBrowserOffline()) {
      await enqueueOffline();
      return { ...updated, pendingOfflineSync: true };
    }

    try {
      await updateDoc(doc(db, AGENDA_COLLECTION, updated.id), sanitizeFirestorePayload({
        estado: updated.estado,
        resultado: updated.resultado || '',
        fechaPlanificada: updated.fechaPlanificada,
        updatedAt: nowIso,
      }));
      return updated;
    } catch (err) {
      if (isNonRetryableFirestoreError(err)) {
        console.error('[SalesCollectionsService] Actualización de agenda rechazada por Firestore:', err);
        throw new Error(formatFirestoreWriteError(err, 'la actividad de agenda'));
      }
      console.warn('[SalesCollectionsService] Actualización de agenda encolada offline:', err);
      await enqueueOffline();
      return { ...updated, pendingOfflineSync: true };
    }
  }

  /**
   * Fuerza el envío de mutaciones pendientes offline al recuperar red.
   */
  static async flushOfflineSalesQueue(): Promise<{ syncedCount: number; errors: number }> {
    return offlineSyncEngine.flushQueue();
  }

  // =========================================================================
  // 4. SUSCRIPCIONES EN TIEMPO REAL CON FUSIÓN OFFLINE SIN DUPLICADOS
  // =========================================================================

  static subscribeBasicClients(callback: (clients: ClienteBasico[]) => void): () => void {
    const emit = (live: ClienteBasico[]) => {
      clearPendingIds('clients', live.map((c) => c.id));
      const pending = Object.values(readPendingOverlay().clients);
      const merged = mergeLiveAndPendingRecords(live, pending).sort((a, b) =>
        a.name.localeCompare(b.name, 'es')
      );
      callback(merged);
    };

    if (!db) {
      emit([]);
      return () => {};
    }

    return onSnapshot(
      collection(db, BASIC_CLIENTS_COLLECTION),
      (snap) => {
        const list: ClienteBasico[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
        emit(list);
      },
      (err) => {
        console.warn('[SalesCollectionsService] subscribeBasicClients fallback local:', err?.message);
        emit([]);
      }
    );
  }

  static subscribeSales(
    options: { role: string; uid?: string },
    callback: (sales: VentaComercial[]) => void
  ): () => void {
    const isAdminScope = options.role === 'SUPERADMIN' || options.role === 'ADMIN';
    const emit = (live: VentaComercial[]) => {
      clearPendingIds('sales', live.map((s) => s.id));
      const allPending = Object.values(readPendingOverlay().sales);
      const scopedPending = isAdminScope
        ? allPending
        : allPending.filter((s) => s.vendedorUid === options.uid);
      const merged = mergeLiveAndPendingRecords(live, scopedPending).sort((a, b) =>
        (b.registradoEn || '').localeCompare(a.registradoEn || '')
      );
      callback(merged);
    };

    if (!db || (!isAdminScope && !options.uid)) {
      emit([]);
      return () => {};
    }

    const q = isAdminScope
      ? collection(db, SALES_COLLECTION)
      : query(collection(db, SALES_COLLECTION), where('vendedorUid', '==', options.uid));

    return onSnapshot(
      q,
      (snap) => {
        const list: VentaComercial[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
        emit(list);
      },
      (err) => {
        console.warn('[SalesCollectionsService] subscribeSales fallback local:', err?.message);
        emit([]);
      }
    );
  }

  static subscribeCobros(
    options: { role: string; uid?: string },
    callback: (cobros: CobroComercial[]) => void
  ): () => void {
    const isAdminScope = options.role === 'SUPERADMIN' || options.role === 'ADMIN';
    const emit = (live: CobroComercial[]) => {
      clearPendingIds('cobros', live.map((c) => c.id));
      const allPending = Object.values(readPendingOverlay().cobros);
      const scopedPending = isAdminScope
        ? allPending
        : allPending.filter((c) => c.vendedorUid === options.uid);
      const merged = mergeLiveAndPendingRecords(live, scopedPending).sort((a, b) =>
        (b.registradoEn || '').localeCompare(a.registradoEn || '')
      );
      callback(merged);
    };

    if (!db || (!isAdminScope && !options.uid)) {
      emit([]);
      return () => {};
    }

    const q = isAdminScope
      ? collection(db, COLLECTIONS_COLLECTION)
      : query(collection(db, COLLECTIONS_COLLECTION), where('vendedorUid', '==', options.uid));

    return onSnapshot(
      q,
      (snap) => {
        const list: CobroComercial[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
        emit(list);
      },
      (err) => {
        console.warn('[SalesCollectionsService] subscribeCobros fallback local:', err?.message);
        emit([]);
      }
    );
  }

  static subscribeAgenda(
    options: { role: string; uid?: string },
    callback: (items: AgendaCobranzaItem[]) => void
  ): () => void {
    const isAdminScope = options.role === 'SUPERADMIN' || options.role === 'ADMIN';
    const emit = (live: AgendaCobranzaItem[]) => {
      clearPendingIds('agenda', live.map((a) => a.id));
      const allPending = Object.values(readPendingOverlay().agenda);
      const scopedPending = isAdminScope
        ? allPending
        : allPending.filter((a) => a.vendedorUid === options.uid);
      const merged = mergeLiveAndPendingRecords(live, scopedPending).sort((a, b) =>
        (a.fechaPlanificada || '').localeCompare(b.fechaPlanificada || '')
      );
      callback(merged);
    };

    if (!db || (!isAdminScope && !options.uid)) {
      emit([]);
      return () => {};
    }

    const q = isAdminScope
      ? collection(db, AGENDA_COLLECTION)
      : query(collection(db, AGENDA_COLLECTION), where('vendedorUid', '==', options.uid));

    return onSnapshot(
      q,
      (snap) => {
        const list: AgendaCobranzaItem[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
        emit(list);
      },
      (err) => {
        console.warn('[SalesCollectionsService] subscribeAgenda fallback local:', err?.message);
        emit([]);
      }
    );
  }
}
