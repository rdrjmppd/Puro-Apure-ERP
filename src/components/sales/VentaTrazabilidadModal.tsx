/**
 * Puro Apure ERP — Ficha Única de Trazabilidad de Venta y Cobranza
 * Compartida entre el rol VENDEDOR (solo sus registros) y el seguimiento CRM (ADMIN/SUPERADMIN).
 */

import React, { useEffect } from 'react';
import {
  AgendaCobranzaItem,
  CobroComercial,
  VentaComercial,
} from '../../types/salesCollections';
import {
  computeInstallmentDelayStatus,
  getTodayLocalYmd,
} from '../../services/salesCollectionsService';
import {
  X,
  User,
  Calendar,
  FileText,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Phone,
  ExternalLink,
  Receipt,
  MapPin,
} from 'lucide-react';

interface VentaTrazabilidadModalProps {
  venta: VentaComercial;
  cobros: CobroComercial[];
  agenda: AgendaCobranzaItem[];
  onClose: () => void;
  onRegisterPayment?: (venta: VentaComercial) => void;
}

const fmtUSD = (val: number) =>
  `$${(Number(val) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtIsoDateTime = (iso?: string) => {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleString('es-VE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

export const VentaTrazabilidadModal: React.FC<VentaTrazabilidadModalProps> = ({
  venta,
  cobros,
  agenda,
  onClose,
  onRegisterPayment,
}) => {
  const today = getTodayLocalYmd();
  const ventaCobros = cobros
    .filter((c) => c.ventaId === venta.id)
    .sort((a, b) => (b.registradoEn || '').localeCompare(a.registradoEn || ''));
  const ventaAgenda = agenda
    .filter((a) => a.ventaId === venta.id || a.clienteId === venta.clienteId)
    .sort((a, b) => (b.fechaPlanificada || '').localeCompare(a.fechaPlanificada || ''));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xs"
    >
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">
                Ficha de Trazabilidad · {venta.id}
              </span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  venta.condicionCliente === 'PRIMERA_VEZ'
                    ? 'bg-sky-950/70 text-sky-300 border-sky-800'
                    : 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
                }`}
              >
                {venta.condicionCliente === 'PRIMERA_VEZ' ? 'Cliente Primera Vez' : 'Cliente Recurrente'}
              </span>
              {venta.pendingOfflineSync && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-800">
                  Pendiente de sincronización offline
                </span>
              )}
            </div>
            <h3 className="text-lg font-bold text-white truncate">
              {venta.clienteNombre}{' '}
              <span className="text-xs font-mono text-slate-400 font-normal">({venta.clienteRifCedula})</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
            aria-label="Cerrar ficha"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Metadatos Inmutables + Resumen Financiero de la Venta */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">Monto Vendido</div>
              <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
                {fmtUSD(venta.montoTotalUSD)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Modalidad: {venta.modalidadVenta}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">Total Cobrado</div>
              <div className="text-lg font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
                {fmtUSD(venta.montoCobradoUSD)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{ventaCobros.length} cobro(s)</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">Saldo Pendiente</div>
              <div
                className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                  venta.saldoPendienteUSD > 0 ? 'text-amber-400' : 'text-emerald-400'
                }`}
              >
                {fmtUSD(venta.saldoPendienteUSD)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Estado: {venta.estadoCobranza}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div className="text-[11px] text-slate-400">Vendedor Responsable</div>
              <div className="text-sm font-semibold text-white mt-0.5 truncate">{venta.vendedorNombre}</div>
              <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-1">
                <Phone className="w-3 h-3 text-emerald-400" />
                <span>{venta.vendedorTelefono || 'Teléfono en perfil IAM'}</span>
              </div>
            </div>
          </div>

          {/* Detalle Inmutable de la Operación */}
          <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <span className="text-slate-500 block">Producto Vendido</span>
              <span className="text-white font-semibold">{venta.productoNombre}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Cantidad y Precio Unitario</span>
              <span className="text-slate-200 font-mono tabular-nums">
                {venta.cantidad} {venta.unidad || 'und'} × {fmtUSD(venta.precioUnitarioUSD)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Fecha de Venta</span>
              <span className="text-slate-200 font-mono">{venta.fechaVenta}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Registro Automático (Inmutable)</span>
              <span className="text-slate-200 font-mono">{fmtIsoDateTime(venta.registradoEn)}</span>
            </div>
            {venta.fechaVencimiento && (
              <div>
                <span className="text-slate-500 block">Vencimiento Crédito</span>
                <span className="text-slate-200 font-mono">{venta.fechaVencimiento}</span>
              </div>
            )}
            {venta.notas && (
              <div className="sm:col-span-2 lg:col-span-3">
                <span className="text-slate-500 block">Observaciones de Venta</span>
                <span className="text-slate-300">{venta.notas}</span>
              </div>
            )}
          </div>

          {/* Plan de Pagos Planificados */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                <span>Plan de Pagos Planificados</span>
              </h4>
              {onRegisterPayment && venta.saldoPendienteUSD > 0 && (
                <button
                  type="button"
                  onClick={() => onRegisterPayment(venta)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition cursor-pointer"
                >
                  Registrar Cobro
                </button>
              )}
            </div>
            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2.5">Concepto</th>
                    <th className="px-3 py-2.5">Fecha Planificada</th>
                    <th className="px-3 py-2.5 text-right">Planificado</th>
                    <th className="px-3 py-2.5 text-right">Cobrado</th>
                    <th className="px-3 py-2.5">Fecha Cobro Real</th>
                    <th className="px-3 py-2.5">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {venta.planPagos.map((cuota) => {
                    const isCovered = cuota.montoPlanificadoUSD - cuota.montoCobradoUSD <= 0.009;
                    const liveEval = computeInstallmentDelayStatus(
                      cuota.fechaPlanificada,
                      isCovered ? cuota.fechaCobroReal : undefined,
                      today
                    );
                    const statusLabel =
                      liveEval.estado === 'COBRADO_AL_DIA'
                        ? 'Cobrado al día'
                        : liveEval.estado === 'ATRASADO'
                        ? isCovered
                          ? `Cobrado con atraso (${liveEval.diasAtraso}d)`
                          : `Atrasado (${liveEval.diasAtraso}d)`
                        : 'Pendiente';

                    return (
                      <tr key={cuota.numero} className="bg-slate-900/40">
                        <td className="px-3 py-2.5 font-medium text-slate-200">{cuota.concepto}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{cuota.fechaPlanificada}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white">
                          {fmtUSD(cuota.montoPlanificadoUSD)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-400">
                          {fmtUSD(cuota.montoCobradoUSD)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-400">
                          {cuota.fechaCobroReal || '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border ${
                              liveEval.estado === 'COBRADO_AL_DIA'
                                ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                                : liveEval.estado === 'ATRASADO'
                                ? 'bg-red-950/60 text-red-300 border-red-800'
                                : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                          >
                            {liveEval.estado === 'COBRADO_AL_DIA' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : liveEval.estado === 'ATRASADO' ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : (
                              <Clock className="w-3 h-3" />
                            )}
                            <span>{statusLabel}</span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Historial de Cobros Registrados */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-400" />
              <span>Cobros Registrados ({ventaCobros.length})</span>
            </h4>
            {ventaCobros.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 text-xs text-slate-400">
                Aún no se han registrado cobros para esta venta.
              </div>
            ) : (
              <div className="space-y-2">
                {ventaCobros.map((cobro) => (
                  <div
                    key={cobro.id}
                    className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono font-bold text-emerald-400 tabular-nums">
                          {fmtUSD(cobro.montoCobradoUSD)}
                        </span>
                        <span className="text-slate-300 font-medium">{cobro.metodoPago}</span>
                        {typeof cobro.cuotaNumero === 'number' && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                            {cobro.cuotaNumero === 0 ? 'Inicial' : `Cuota #${cobro.cuotaNumero}`}
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            cobro.estadoPuntualidad === 'ATRASADO'
                              ? 'bg-red-950/60 text-red-300 border-red-800'
                              : 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                          }`}
                        >
                          {cobro.estadoPuntualidad === 'ATRASADO'
                            ? `Atrasado (${cobro.diasAtraso}d)`
                            : 'Cobrado al día'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        Cobrado: {cobro.fechaCobro} {cobro.horaCobro}
                        {cobro.referencia ? ` · Ref: ${cobro.referencia}` : ''}
                      </div>
                      {cobro.observaciones && (
                        <div className="text-[11px] text-slate-400">{cobro.observaciones}</div>
                      )}
                    </div>
                    {cobro.comprobanteUrl && (
                      <a
                        href={cobro.comprobanteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-emerald-300 text-xs font-medium shrink-0"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Ver comprobante</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Visitas y Llamadas de Seguimiento vinculadas */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <User className="w-4 h-4 text-sky-400" />
              <span>Visitas y Llamadas con el Cliente ({ventaAgenda.length})</span>
            </h4>
            {ventaAgenda.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 text-xs text-slate-400">
                No hay visitas ni llamadas registradas para este cliente.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ventaAgenda.map((act) => (
                  <div
                    key={act.id}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-semibold text-white">
                        {act.tipo === 'VISITA' ? (
                          <MapPin className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Phone className="w-3.5 h-3.5 text-sky-400" />
                        )}
                        {act.tipo} · {act.fechaPlanificada}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                        {act.estado}
                      </span>
                    </div>
                    {act.resultado && (
                      <p className="text-[11px] text-slate-300">Resultado: {act.resultado}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 flex items-center justify-end gap-2 px-6 py-3.5 border-t border-slate-800 bg-slate-950/80">
          {venta.saldoPendienteUSD > 0 && onRegisterPayment && (
            <button
              type="button"
              onClick={() => onRegisterPayment(venta)}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs min-h-[44px] cursor-pointer"
            >
              Registrar Cobro
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200 font-semibold text-xs min-h-[44px] cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
