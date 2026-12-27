/**
 * ============================================================================
 * PURO APURE ERP — MOTOR DETERMINISTA DE CÁLCULOS VERIFICADOS PARA FABI
 * ============================================================================
 * Calcula y verifica en servidor todas las cifras monetarias y KPIs permitidos
 * por rol usando centsRound (aritmética determinista sin deriva flotante).
 *
 * Propósito:
 * - Impedir que el modelo de lenguaje realice aritmética monetaria libre.
 * - Entregar conversiones USD ↔ VES exactas a tasa BCV vigente, porcentajes de
 *   cobranza, saldos vencidos y exposición neta estrictamente aislados por rol.
 * ============================================================================
 */

import { centsRound } from '../src/utils/mathUtils';
import {
  FabiLiveOperationalSnapshot,
  isAdminOrSuperAdmin,
  normalizeFabiRole,
} from '../src/services/fabiContextBuilder';
import { FabiRole } from '../src/services/fabiVaultData';

export interface FabiVerifiedMathResult {
  role: FabiRole;
  bcvRate?: number;
  lines: string[];
  values: Record<string, number>;
}

function fmtMoney(val: number): string {
  return centsRound(val).toFixed(2);
}

/**
 * Calcula métricas verificadas estrictamente acotadas al rol autorizado.
 * Jamás expone montos de finanzas/CxP a OBRERO, VENDEDOR o USUARIO.
 */
export function computeVerifiedFabiMetrics(
  roleInput: string | FabiRole,
  live: FabiLiveOperationalSnapshot
): FabiVerifiedMathResult {
  const role = normalizeFabiRole(roleInput);
  const bcvRate =
    typeof live.bcvRate === 'number' && isFinite(live.bcvRate) && live.bcvRate > 0
      ? Number(live.bcvRate.toFixed(4))
      : undefined;

  const lines: string[] = [];
  const values: Record<string, number> = {};

  if (bcvRate) {
    values.bcvRate = bcvRate;
    lines.push(`- Referencia cambiaria oficial verificada: $1.00 USD = Bs. ${fmtMoney(bcvRate)} (tasa BCV ${bcvRate.toFixed(2)}).`);
  }

  // 1. USUARIO: únicamente referencia cambiaria pública
  if (role === 'USUARIO') {
    return { role, bcvRate, lines, values };
  }

  // 2. VENDEDOR: exclusivamente sus propias ventas, cobros y conversiones BCV
  if (role === 'VENDEDOR') {
    const s = live.sellerSalesSummary;
    if (s) {
      const soldUSD = centsRound(s.totalSoldUSD);
      const collectedUSD = centsRound(s.totalCollectedUSD);
      const pendingUSD = centsRound(s.totalPendingUSD);
      const collectionPct = soldUSD > 0 ? centsRound((collectedUSD / soldUSD) * 100) : 0;

      values.sellerSoldUSD = soldUSD;
      values.sellerCollectedUSD = collectedUSD;
      values.sellerPendingUSD = pendingUSD;
      values.sellerCollectionPct = collectionPct;

      lines.push(
        `- Cartera propia verificada: vendido $${fmtMoney(soldUSD)} USD | cobrado $${fmtMoney(collectedUSD)} USD (${collectionPct.toFixed(
          2
        )}% de recuperación) | saldo pendiente $${fmtMoney(pendingUSD)} USD.`
      );

      if (bcvRate) {
        const soldVES = centsRound(soldUSD * bcvRate);
        const collectedVES = centsRound(collectedUSD * bcvRate);
        const pendingVES = centsRound(pendingUSD * bcvRate);
        values.sellerSoldVES = soldVES;
        values.sellerCollectedVES = collectedVES;
        values.sellerPendingVES = pendingVES;

        lines.push(
          `- Equivalente exacto en bolívares (BCV ${bcvRate.toFixed(2)}): vendido Bs. ${fmtMoney(
            soldVES
          )} | cobrado Bs. ${fmtMoney(collectedVES)} | pendiente Bs. ${fmtMoney(pendingVES)}.`
        );
      }

      if (Array.isArray(s.topPendingSales) && s.topPendingSales.length > 0) {
        const topLines = s.topPendingSales.map((item) => {
          const itemUSD = centsRound(item.saldoUSD);
          const vesStr = bcvRate ? ` / Bs. ${fmtMoney(centsRound(itemUSD * bcvRate))}` : '';
          return `${item.cliente} (${item.producto}): $${fmtMoney(itemUSD)} USD${vesStr} [${item.estado}]`;
        });
        lines.push(`- Saldos pendientes principales por cliente (propios): ${topLines.join('; ')}.`);
      }
    }
    return { role, bcvRate, lines, values };
  }

  // 3. OBRERO, ADMIN, SUPERADMIN: totales biológicos y alertas de almacén (sin dinero para OBRERO)
  if (Array.isArray(live.activeBatches) && live.activeBatches.length > 0) {
    let avicolaCount = 0;
    let porcinoCount = 0;
    let estimatedBiomassKg = 0;
    for (const b of live.activeBatches) {
      if (b.species === 'PORCINO') porcinoCount += b.currentCount;
      else avicolaCount += b.currentCount;
      if (typeof b.avgWeightKg === 'number' && b.avgWeightKg > 0) {
        estimatedBiomassKg = centsRound(estimatedBiomassKg + b.currentCount * b.avgWeightKg);
      }
    }
    values.totalAvicolaHeadcount = avicolaCount;
    values.totalPorcinoHeadcount = porcinoCount;
    values.totalActiveAnimals = avicolaCount + porcinoCount;
    if (estimatedBiomassKg > 0) {
      values.estimatedBiomassKg = estimatedBiomassKg;
    }

    lines.push(
      `- Biomasa viva verificada: ${avicolaCount} aves + ${porcinoCount} cerdos = ${
        avicolaCount + porcinoCount
      } animales activos${estimatedBiomassKg > 0 ? ` (peso vivo estimado total: ${fmtMoney(estimatedBiomassKg)} kg)` : ''}.`
    );
  }

  if (live.inventorySummary) {
    const totalAlerts = live.inventorySummary.criticalCount + live.inventorySummary.warningCount;
    values.totalLowStockAlerts = totalAlerts;
    lines.push(
      `- Alertas de almacén verificadas: ${totalAlerts} en total (${live.inventorySummary.criticalCount} rojas + ${live.inventorySummary.warningCount} amarillas sobre ${live.inventorySummary.totalItems} insumos).`
    );
  }

  // OBRERO finaliza aquí (cero cálculos financieros)
  if (!isAdminOrSuperAdmin(role)) {
    return { role, bcvRate, lines, values };
  }

  // 4. ADMIN / SUPERADMIN: cálculos monetarios verificados de CxP, Finanzas y Ventas Globales
  if (live.payablesSummary) {
    const overdueUSD = centsRound(live.payablesSummary.totalOverdueUSD);
    const lateFeeUSD = centsRound(live.payablesSummary.totalLateFeeRiskUSD);
    const totalExposureUSD = centsRound(overdueUSD + lateFeeUSD);

    values.payablesOverdueUSD = overdueUSD;
    values.payablesLateFeeRiskUSD = lateFeeUSD;
    values.payablesTotalExposureUSD = totalExposureUSD;

    let line = `- Compras/CxP verificadas: deuda vencida $${fmtMoney(overdueUSD)} USD + riesgo mora $${fmtMoney(
      lateFeeUSD
    )} USD = exposición total $${fmtMoney(totalExposureUSD)} USD`;
    if (bcvRate) {
      const overdueVES = centsRound(overdueUSD * bcvRate);
      const exposureVES = centsRound(totalExposureUSD * bcvRate);
      values.payablesOverdueVES = overdueVES;
      values.payablesTotalExposureVES = exposureVES;
      line += ` (equivalente Bs. ${fmtMoney(overdueVES)} vencido / Bs. ${fmtMoney(exposureVES)} con mora)`;
    }
    lines.push(`${line}.`);
  }

  if (live.financeSummary) {
    const openReceivablesUSD = centsRound(live.financeSummary.openSalesTotalUSD);
    values.financeOpenReceivablesUSD = openReceivablesUSD;

    let line = `- Finanzas por cobrar verificadas: $${fmtMoney(openReceivablesUSD)} USD en ${
      live.financeSummary.openSalesInvoicesCount
    } factura(s) abierta(s)`;
    if (bcvRate) {
      const openReceivablesVES = centsRound(openReceivablesUSD * bcvRate);
      values.financeOpenReceivablesVES = openReceivablesVES;
      line += ` (Bs. ${fmtMoney(openReceivablesVES)})`;
    }
    lines.push(`${line}.`);

    if (live.payablesSummary) {
      const netDeltaUSD = centsRound(openReceivablesUSD - centsRound(live.payablesSummary.totalOverdueUSD));
      values.netReceivablesMinusOverduePayablesUSD = netDeltaUSD;
      const netVesPart = bcvRate ? ` (Bs. ${fmtMoney(centsRound(netDeltaUSD * bcvRate))})` : '';
      lines.push(
        `- Brecha corto plazo verificada (Por cobrar abiertas − CxP vencidas): $${fmtMoney(netDeltaUSD)} USD${netVesPart}.`
      );
    }
  }

  if (live.salesOverviewSummary) {
    const soldUSD = centsRound(live.salesOverviewSummary.totalSoldUSD);
    const collectedUSD = centsRound(live.salesOverviewSummary.totalCollectedUSD);
    const pendingUSD = centsRound(live.salesOverviewSummary.totalPendingUSD);
    const pct = soldUSD > 0 ? centsRound((collectedUSD / soldUSD) * 100) : 0;

    values.globalSalesSoldUSD = soldUSD;
    values.globalSalesCollectedUSD = collectedUSD;
    values.globalSalesPendingUSD = pendingUSD;
    values.globalSalesCollectionPct = pct;

    const vesPending = bcvRate ? ` / Bs. ${fmtMoney(centsRound(pendingUSD * bcvRate))}` : '';
    lines.push(
      `- Ventas comerciales globales verificadas: vendido $${fmtMoney(soldUSD)} USD | cobrado $${fmtMoney(
        collectedUSD
      )} USD (${pct.toFixed(2)}%) | pendiente $${fmtMoney(pendingUSD)} USD${vesPending}.`
    );
  }

  return { role, bcvRate, lines, values };
}

/**
 * Formatea el bloque textual determinista para inyectar en el System Instruction de Fabi.
 */
export function buildVerifiedMetricsPromptBlock(
  roleInput: string | FabiRole,
  live: FabiLiveOperationalSnapshot
): string {
  const result = computeVerifiedFabiMetrics(roleInput, live);
  if (result.lines.length === 0) {
    return '';
  }
  return [
    'CÁLCULOS VERIFICADOS EN SERVIDOR (FUENTE EXACTA — NO RECALCULAR NI INVENTAR OTROS MONTOS):',
    ...result.lines,
  ].join('\n');
}
