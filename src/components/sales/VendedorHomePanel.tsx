/**
 * Puro Apure ERP — Panel Principal exclusivo del rol VENDEDOR
 * Muestra únicamente sus propias ventas, cobros planificados y agenda.
 * Cero consultas a finanzas de la empresa, inventarios, lotes, compras o datos de otros vendedores.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  AgendaCobranzaItem,
  CobroComercial,
  VentaComercial,
} from '../../types/salesCollections';
import {
  computeInstallmentDelayStatus,
  getTodayLocalYmd,
  SalesCollectionsService,
} from '../../services/salesCollectionsService';
import { centsRound } from '../../services/financialAnalyticsService';
import {
  ShoppingBag,
  Receipt,
  Calendar,
  AlertTriangle,
  ArrowRight,
  WifiOff,
  RefreshCw,
  Phone,
  MapPin,
  CheckCircle2,
} from 'lucide-react';

interface VendedorHomePanelProps {
  onOpenVentasCobranza: (initialTab?: 'VENTAS' | 'COBROS' | 'AGENDA') => void;
}

const fmtUSD = (val: number) =>
  `$${(Number(val) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const VendedorHomePanel: React.FC<VendedorHomePanelProps> = ({
  onOpenVentasCobranza,
}) => {
  const { userProfile, role } = useAuth();
  const [sales, setSales] = useState<VentaComercial[]>([]);
  const [cobros, setCobros] = useState<CobroComercial[]>([]);
  const [agenda, setAgenda] = useState<AgendaCobranzaItem[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncingNow, setIsSyncingNow] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      SalesCollectionsService.flushOfflineSalesQueue().catch(() => {});
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!userProfile?.uid) return;
    const scope = { role, uid: userProfile.uid };
    const unsubSales = SalesCollectionsService.subscribeSales(scope, setSales);
    const unsubCobros = SalesCollectionsService.subscribeCobros(scope, setCobros);
    const unsubAgenda = SalesCollectionsService.subscribeAgenda(scope, setAgenda);
    return () => {
      unsubSales();
      unsubCobros();
      unsubAgenda();
    };
  }, [role, userProfile?.uid]);

  const today = getTodayLocalYmd();

  const metrics = useMemo(() => {
    const totalVendido = centsRound(sales.reduce((acc, s) => acc + s.montoTotalUSD, 0));
    const totalCobrado = centsRound(sales.reduce((acc, s) => acc + s.montoCobradoUSD, 0));
    const totalPendiente = centsRound(sales.reduce((acc, s) => acc + s.saldoPendienteUSD, 0));
    const pendingSyncCount =
      sales.filter((s) => s.pendingOfflineSync).length +
      cobros.filter((c) => c.pendingOfflineSync).length +
      agenda.filter((a) => a.pendingOfflineSync).length;

    const upcomingInstallments: {
      ventaId: string;
      clienteNombre: string;
      concepto: string;
      fechaPlanificada: string;
      pendienteUSD: number;
      estado: 'PENDIENTE' | 'ATRASADO';
      diasAtraso: number;
    }[] = [];

    for (const sale of sales) {
      for (const cuota of sale.planPagos) {
        const rest = centsRound(cuota.montoPlanificadoUSD - cuota.montoCobradoUSD);
        if (rest <= 0) continue;
        const evalRes = computeInstallmentDelayStatus(cuota.fechaPlanificada, undefined, today);
        upcomingInstallments.push({
          ventaId: sale.id,
          clienteNombre: sale.clienteNombre,
          concepto: cuota.concepto,
          fechaPlanificada: cuota.fechaPlanificada,
          pendienteUSD: rest,
          estado: evalRes.estado === 'ATRASADO' ? 'ATRASADO' : 'PENDIENTE',
          diasAtraso: evalRes.diasAtraso,
        });
      }
    }

    upcomingInstallments.sort((a, b) => a.fechaPlanificada.localeCompare(b.fechaPlanificada));
    const overdueCount = upcomingInstallments.filter((u) => u.estado === 'ATRASADO').length;

    const upcomingAgenda = agenda
      .filter((a) => a.estado === 'PLANIFICADA' || a.estado === 'REPROGRAMADA')
      .sort((a, b) => a.fechaPlanificada.localeCompare(b.fechaPlanificada));

    return {
      totalVendido,
      totalCobrado,
      totalPendiente,
      pendingSyncCount,
      upcomingInstallments: upcomingInstallments.slice(0, 6),
      overdueCount,
      upcomingAgenda: upcomingAgenda.slice(0, 6),
    };
  }, [sales, cobros, agenda, today]);

  const handleManualSync = async () => {
    setIsSyncingNow(true);
    try {
      await SalesCollectionsService.flushOfflineSalesQueue();
    } finally {
      setIsSyncingNow(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Encabezado del Panel del Vendedor */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">
            Panel Comercial — {userProfile?.displayName || 'Vendedor'}
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Registro personal de ventas, cobros planificados y agenda de visitas y llamadas.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(!isOnline || metrics.pendingSyncCount > 0) && (
            <button
              type="button"
              onClick={handleManualSync}
              disabled={!isOnline || isSyncingNow}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-950/70 border border-amber-700/70 text-amber-200 text-xs font-semibold min-h-[44px] cursor-pointer disabled:opacity-60"
            >
              {!isOnline ? (
                <WifiOff className="w-4 h-4 text-amber-400" />
              ) : (
                <RefreshCw className={`w-4 h-4 text-amber-400 ${isSyncingNow ? 'animate-spin' : ''}`} />
              )}
              <span>
                {!isOnline
                  ? `Modo sin conexión (${metrics.pendingSyncCount} en cola)`
                  : `Sincronizar ${metrics.pendingSyncCount} registro(s)`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenVentasCobranza('VENTAS')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition min-h-[44px] cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4" />
            <span>Ir a Ventas y Cobranza</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPIs Personales del Vendedor (Sin métricas financieras corporativas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Mis Ventas Registradas</div>
          <div className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
            {sales.length}
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
            Total: {fmtUSD(metrics.totalVendido)}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Cobros Registrados</div>
          <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
            {fmtUSD(metrics.totalCobrado)}
          </div>
          <div className="text-xs text-slate-400 mt-1">{cobros.length} cobro(s) cargados</div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Saldo Pendiente de mis Ventas</div>
          <div className="text-2xl font-bold text-amber-400 font-mono tabular-nums mt-1">
            {fmtUSD(metrics.totalPendiente)}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {metrics.overdueCount > 0
              ? `${metrics.overdueCount} cuota(s) atrasada(s)`
              : 'Sin cuotas atrasadas'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Agenda Pendiente</div>
          <div className="text-2xl font-bold text-sky-400 font-mono tabular-nums mt-1">
            {metrics.upcomingAgenda.length}
          </div>
          <div className="text-xs text-slate-400 mt-1">Visitas y llamadas programadas</div>
        </div>
      </div>

      {/* Accesos Rápidos de Operación */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onOpenVentasCobranza('VENTAS')}
          className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-700/60 text-left transition flex items-center justify-between gap-3 cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold text-white">Registrar Nueva Venta</div>
            <p className="text-xs text-slate-400 mt-0.5">
              Contado, crédito o cuotas con plan automático
            </p>
          </div>
          <ShoppingBag className="w-5 h-5 text-emerald-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onOpenVentasCobranza('COBROS')}
          className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-700/60 text-left transition flex items-center justify-between gap-3 cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold text-white">Registrar Cobro</div>
            <p className="text-xs text-slate-400 mt-0.5">
              Monto USD, medio de cobro y comprobante opcional
            </p>
          </div>
          <Receipt className="w-5 h-5 text-emerald-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onOpenVentasCobranza('AGENDA')}
          className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800/90 border border-slate-800 hover:border-sky-700/60 text-left transition flex items-center justify-between gap-3 cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold text-white">Planificar Visita o Llamada</div>
            <p className="text-xs text-slate-400 mt-0.5">
              Agenda de gestión de cobranza con clientes
            </p>
          </div>
          <Calendar className="w-5 h-5 text-sky-400 shrink-0" />
        </button>
      </div>

      {/* Dos columnas: Próximos Cobros Planificados + Próximas Visitas y Llamadas */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-400" />
              <span>Próximos Cobros Planificados</span>
            </h3>
            <button
              type="button"
              onClick={() => onOpenVentasCobranza('COBROS')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
            >
              Ver todos
            </button>
          </div>

          {metrics.upcomingInstallments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-slate-800/70">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-1.5" />
              No tiene pagos planificados pendientes por cobrar.
            </div>
          ) : (
            <div className="space-y-2">
              {metrics.upcomingInstallments.map((item, idx) => (
                <div
                  key={`${item.ventaId}_${idx}`}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">{item.clienteNombre}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {item.concepto} · Planificado: {item.fechaPlanificada}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-bold text-white tabular-nums">
                      {fmtUSD(item.pendienteUSD)}
                    </div>
                    {item.estado === 'ATRASADO' ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-400">
                        <AlertTriangle className="w-3 h-3" />
                        Atrasado ({item.diasAtraso}d)
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400">Pendiente</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-sky-400" />
              <span>Visitas y Llamadas Planificadas</span>
            </h3>
            <button
              type="button"
              onClick={() => onOpenVentasCobranza('AGENDA')}
              className="text-xs text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
            >
              Abrir agenda
            </button>
          </div>

          {metrics.upcomingAgenda.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-slate-800/70">
              No tiene visitas ni llamadas pendientes en su agenda.
            </div>
          ) : (
            <div className="space-y-2">
              {metrics.upcomingAgenda.map((act) => (
                <div
                  key={act.id}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white flex items-center gap-1.5">
                      {act.tipo === 'VISITA' ? (
                        <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <Phone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{act.clienteNombre}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {act.tipo} · {act.fechaPlanificada}
                      {act.horaPlanificada ? ` ${act.horaPlanificada}` : ''}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 shrink-0">
                    {act.estado}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
