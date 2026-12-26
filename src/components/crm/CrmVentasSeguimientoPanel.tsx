/**
 * Puro Apure ERP — Panel CRM de Seguimiento de Ventas y Evolución de Cobranza por Vendedor
 * Acceso exclusivo: ADMIN y SUPERADMIN (SSoT sobre ventas_comerciales, cobros_comerciales y agenda_cobranza).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { DualEntity } from '../../types/finance';
import {
  AgendaCobranzaItem,
  CobroComercial,
  ResumenEvolucionVendedor,
  VentaComercial,
} from '../../types/salesCollections';
import {
  buildSellerEvolutionSummaries,
  getTodayLocalYmd,
  SalesCollectionsService,
} from '../../services/salesCollectionsService';
import { centsRound } from '../../services/financialAnalyticsService';
import { VentaTrazabilidadModal } from '../sales/VentaTrazabilidadModal';
import {
  Users,
  Phone,
  Pencil,
  Check,
  X,
  RefreshCw,
  Eye,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShoppingBag,
  Database,
} from 'lucide-react';

interface CrmVentasSeguimientoPanelProps {
  dualEntities: DualEntity[];
}

interface SellerUserDoc {
  uid: string;
  displayName: string;
  email?: string;
  telefono?: string;
  role?: string;
}

const fmtUSD = (val: number) =>
  `$${(Number(val) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const PHONE_REGEX = /^[+]?[0-9\s\-()]{7,24}$/;

export const CrmVentasSeguimientoPanel: React.FC<CrmVentasSeguimientoPanelProps> = ({
  dualEntities,
}) => {
  const { role, isAdmin } = useAuth();
  const [sellers, setSellers] = useState<SellerUserDoc[]>([]);
  const [sales, setSales] = useState<VentaComercial[]>([]);
  const [cobros, setCobros] = useState<CobroComercial[]>([]);
  const [agenda, setAgenda] = useState<AgendaCobranzaItem[]>([]);

  // Filtros
  const [selectedSellerUid, setSelectedSellerUid] = useState<string>('TODOS');
  const [conditionFilter, setConditionFilter] = useState<'TODOS' | 'PRIMERA_VEZ' | 'RECURRENTE'>('TODOS');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'ATRASADO' | 'SALDADO'>('TODOS');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal Ficha Única
  const [traceSale, setTraceSale] = useState<VentaComercial | null>(null);

  // Edición de teléfono de vendedor desde CRM (ADMIN y SUPERADMIN)
  const [editingPhoneUid, setEditingPhoneUid] = useState<string | null>(null);
  const [editingPhoneValue, setEditingPhoneValue] = useState('');
  const [savingPhoneUid, setSavingPhoneUid] = useState<string | null>(null);

  // Sincronización dual_entities -> clientes_directorio_basico
  const [isSyncingDir, setIsSyncingDir] = useState(false);
  const [lastDirSyncCount, setLastDirSyncCount] = useState<number | null>(null);
  const lastAutoSyncSignatureRef = useRef<string>('');

  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Suscripciones globales de seguimiento (ADMIN / SUPERADMIN)
  useEffect(() => {
    if (!isAdmin) return;
    const scope = { role };
    const unsubSales = SalesCollectionsService.subscribeSales(scope, setSales);
    const unsubCobros = SalesCollectionsService.subscribeCobros(scope, setCobros);
    const unsubAgenda = SalesCollectionsService.subscribeAgenda(scope, setAgenda);

    let unsubUsers = () => {};
    if (db) {
      unsubUsers = onSnapshot(
        collection(db, 'users'),
        (snap) => {
          const list: SellerUserDoc[] = [];
          snap.forEach((d) => {
            const data = d.data();
            if (data?.role === 'VENDEDOR') {
              list.push({
                uid: d.id,
                displayName: data.displayName || data.email || 'Vendedor',
                email: data.email || '',
                telefono: typeof data.telefono === 'string' ? data.telefono : '',
                role: data.role,
              });
            }
          });
          setSellers(list);
        },
        (err) => {
          console.warn('[CrmVentasSeguimientoPanel] Error leyendo vendedores:', err?.message);
        }
      );
    }

    return () => {
      unsubSales();
      unsubCobros();
      unsubAgenda();
      unsubUsers();
    };
  }, [isAdmin, role]);

  // Backfill automático e idempotente de clientes existentes en dual_entities -> clientes_directorio_basico
  useEffect(() => {
    if (!isAdmin || dualEntities.length === 0) return;
    const clientEntities = dualEntities.filter(
      (e) => Array.isArray(e.roles) && e.roles.includes('CLIENTE')
    );
    const signature = clientEntities
      .map((e) => `${e.id}:${e.rifCedula}:${e.name}`)
      .sort()
      .join('|');
    if (!signature || signature === lastAutoSyncSignatureRef.current) return;
    lastAutoSyncSignatureRef.current = signature;

    SalesCollectionsService.syncDualEntitiesToBasicDirectory(dualEntities)
      .then((res) => {
        setLastDirSyncCount(res.syncedCount);
      })
      .catch((err) => {
        console.warn('[CrmVentasSeguimientoPanel] Backfill clientes_directorio_basico:', err);
      });
  }, [isAdmin, dualEntities]);

  const handleManualSyncClientsDirectory = async () => {
    setIsSyncingDir(true);
    try {
      const res = await SalesCollectionsService.syncDualEntitiesToBasicDirectory(dualEntities);
      setLastDirSyncCount(res.syncedCount);
      notify(
        `Directorio básico sincronizado: ${res.syncedCount} cliente(s) existente(s) de dual_entities disponibles para detección de recurrencia.`
      );
    } catch (err: any) {
      notify(err?.message || 'Error sincronizando directorio básico.', 'error');
    } finally {
      setIsSyncingDir(false);
    }
  };

  const handleSaveSellerPhone = async (summary: ResumenEvolucionVendedor) => {
    if (!db || !isAdmin) return;
    const trimmed = editingPhoneValue.trim();
    const digits = trimmed.replace(/\D/g, '').length;
    if (!PHONE_REGEX.test(trimmed) || digits < 7 || digits > 15) {
      notify('Ingrese un teléfono válido (7 a 15 dígitos).', 'error');
      return;
    }
    setSavingPhoneUid(summary.vendedorUid);
    try {
      await updateDoc(doc(db, 'users', summary.vendedorUid), {
        telefono: trimmed,
        updatedAt: serverTimestamp(),
      });
      setSellers((prev) =>
        prev.map((s) => (s.uid === summary.vendedorUid ? { ...s, telefono: trimmed } : s))
      );
      setEditingPhoneUid(null);
      notify(`Teléfono de ${summary.vendedorNombre} actualizado.`);
    } catch (err: any) {
      notify(`No se pudo actualizar el teléfono: ${err?.message || 'Error'}`, 'error');
    } finally {
      setSavingPhoneUid(null);
    }
  };

  const today = getTodayLocalYmd();

  const sellerSummaries = useMemo(
    () => buildSellerEvolutionSummaries(sellers, sales, cobros, agenda, today),
    [sellers, sales, cobros, agenda, today]
  );

  const globalStats = useMemo(() => {
    const vendido = centsRound(sales.reduce((acc, s) => acc + s.montoTotalUSD, 0));
    const cobrado = centsRound(sales.reduce((acc, s) => acc + s.montoCobradoUSD, 0));
    const pendiente = centsRound(sales.reduce((acc, s) => acc + s.saldoPendienteUSD, 0));
    const primeraVez = sales.filter((s) => s.condicionCliente === 'PRIMERA_VEZ').length;
    const recurrentes = sales.filter((s) => s.condicionCliente === 'RECURRENTE').length;
    const atrasadas = sellerSummaries.reduce((acc, s) => acc + s.cuotasPendientesVencidas, 0);
    return { vendido, cobrado, pendiente, primeraVez, recurrentes, atrasadas };
  }, [sales, sellerSummaries]);

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sales.filter((s) => {
      if (selectedSellerUid !== 'TODOS' && s.vendedorUid !== selectedSellerUid) return false;
      if (conditionFilter !== 'TODOS' && s.condicionCliente !== conditionFilter) return false;
      if (statusFilter !== 'TODOS' && s.estadoCobranza !== statusFilter) return false;
      if (!q) return true;
      return (
        s.clienteNombre.toLowerCase().includes(q) ||
        s.clienteRifCedula.toLowerCase().includes(q) ||
        s.vendedorNombre.toLowerCase().includes(q) ||
        s.productoNombre.toLowerCase().includes(q)
      );
    });
  }, [sales, selectedSellerUid, conditionFilter, statusFilter, searchQuery]);

  const clientDualCount = dualEntities.filter(
    (e) => Array.isArray(e.roles) && e.roles.includes('CLIENTE')
  ).length;

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed top-5 right-5 z-50">
          <div
            className={`px-4 py-3 rounded-xl shadow-xl flex items-center gap-2 text-xs font-semibold border ${
              toast.type === 'success'
                ? 'bg-emerald-950 border-emerald-500 text-emerald-200'
                : 'bg-red-950 border-red-500 text-red-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      {/* Encabezado */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-800">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-emerald-400" />
            <span>Seguimiento CRM de Ventas y Evolución de Cobranza</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Consolidado administrativo en tiempo real de todos los vendedores, trazabilidad completa y control de atrasos.
          </p>
        </div>

        <button
          type="button"
          onClick={handleManualSyncClientsDirectory}
          disabled={isSyncingDir}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold min-h-[44px] cursor-pointer disabled:opacity-50"
          title="Sincroniza todos los clientes existentes de dual_entities hacia clientes_directorio_basico (sin saldos)"
        >
          <Database className="w-4 h-4 text-emerald-400" />
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncingDir ? 'animate-spin' : ''}`} />
          <span>
            Sincronizar Clientes CRM ({lastDirSyncCount ?? clientDualCount})
          </span>
        </button>
      </div>

      {/* KPIs Consolidados */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Volumen Comercial Registrado</div>
          <div className="text-2xl font-bold text-white font-mono tabular-nums mt-1">
            {fmtUSD(globalStats.vendido)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {sales.length} venta(s) · {globalStats.primeraVez} 1ra vez / {globalStats.recurrentes} recurrentes
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Cobranza Recuperada</div>
          <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
            {fmtUSD(globalStats.cobrado)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">{cobros.length} cobro(s) registrados</div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Cartera Pendiente Comercial</div>
          <div className="text-2xl font-bold text-amber-400 font-mono tabular-nums mt-1">
            {fmtUSD(globalStats.pendiente)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {globalStats.atrasadas > 0
              ? `${globalStats.atrasadas} cuota(s) vencida(s)`
              : 'Sin cuotas vencidas'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
          <div className="text-xs text-slate-400">Vendedores Activos</div>
          <div className="text-2xl font-bold text-sky-400 font-mono tabular-nums mt-1">
            {sellerSummaries.length}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {agenda.length} visita(s)/llamada(s) registradas
          </div>
        </div>
      </div>

      {/* Tabla de Evolución de Cobranza por Vendedor (con teléfono editable) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>Evolución de Cobranza por Vendedor</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Teléfono editable por ADMIN y SUPERADMIN para seguimiento directo
          </span>
        </div>

        {sellerSummaries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
            Aún no hay usuarios con rol VENDEDOR ni ventas comerciales registradas.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Vendedor y Teléfono</th>
                  <th className="px-3 py-2.5 text-right">Ventas</th>
                  <th className="px-3 py-2.5 text-right">Vendido</th>
                  <th className="px-3 py-2.5 text-right">Cobrado</th>
                  <th className="px-3 py-2.5 text-right">Pendiente</th>
                  <th className="px-3 py-2.5 text-right">Recup. %</th>
                  <th className="px-3 py-2.5">Puntualidad / Atrasos</th>
                  <th className="px-3 py-2.5">Agenda (Vis/Llam)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {sellerSummaries.map((s) => (
                  <tr key={s.vendedorUid} className="hover:bg-slate-800/30">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-white">{s.vendedorNombre}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                        <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                        {editingPhoneUid === s.vendedorUid ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="tel"
                              value={editingPhoneValue}
                              onChange={(e) => setEditingPhoneValue(e.target.value)}
                              className="bg-slate-950 border border-emerald-600 rounded px-2 py-0.5 text-[11px] text-white font-mono w-36 outline-none"
                            />
                            <button
                              type="button"
                              disabled={savingPhoneUid === s.vendedorUid}
                              onClick={() => handleSaveSellerPhone(s)}
                              className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                              title="Guardar"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPhoneUid(null)}
                              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                              title="Cancelar"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <>
                            {s.vendedorTelefono ? (
                              <a
                                href={`tel:${s.vendedorTelefono.replace(/\s+/g, '')}`}
                                className="font-mono text-emerald-300 hover:underline"
                              >
                                {s.vendedorTelefono}
                              </a>
                            ) : (
                              <span className="text-amber-400 italic">Pendiente de registrar</span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPhoneUid(s.vendedorUid);
                                setEditingPhoneValue(s.vendedorTelefono || '');
                              }}
                              className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
                              title="Editar teléfono del vendedor"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">
                      <div>{s.totalVentasCount}</div>
                      <div className="text-[10px] text-slate-500">
                        {s.clientesPrimeraVez}N / {s.clientesRecurrentes}R
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white font-semibold">
                      {fmtUSD(s.montoVendidoUSD)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-400 font-semibold">
                      {fmtUSD(s.montoCobradoUSD)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-400">
                      {fmtUSD(s.saldoPendienteUSD)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white font-bold">
                      {s.porcentajeRecuperacion.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <div className="text-emerald-400 font-mono">Al día: {s.cobrosAlDia}</div>
                      <div className={s.cobrosAtrasados > 0 || s.cuotasPendientesVencidas > 0 ? 'text-red-400 font-mono' : 'text-slate-500 font-mono'}>
                        Atrasos: {s.cobrosAtrasados} · Vencidas: {s.cuotasPendientesVencidas}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                      <div>Vis: {s.visitasRealizadas}/{s.visitasPlanificadas}</div>
                      <div>Llam: {s.llamadasRealizadas}/{s.llamadasPlanificadas}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Consolidado de Ventas Comerciales con Filtros y Trazabilidad */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-white">
            Ventas Comerciales Registradas ({filteredSales.length})
          </h3>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cliente, RIF, producto o vendedor..."
                className="bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
              />
            </div>

            <select
              value={selectedSellerUid}
              onChange={(e) => setSelectedSellerUid(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="TODOS">Todos los vendedores</option>
              {sellerSummaries.map((s) => (
                <option key={s.vendedorUid} value={s.vendedorUid}>
                  {s.vendedorNombre}
                </option>
              ))}
            </select>

            <select
              value={conditionFilter}
              onChange={(e) => setConditionFilter(e.target.value as any)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="TODOS">Condición cliente</option>
              <option value="PRIMERA_VEZ">Primera vez</option>
              <option value="RECURRENTE">Recurrente</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="TODOS">Todos los estados</option>
              <option value="PENDIENTE">Pendiente</option>
              <option value="PARCIAL">Parcial</option>
              <option value="ATRASADO">Atrasado</option>
              <option value="SALDADO">Saldado</option>
            </select>
          </div>
        </div>

        {filteredSales.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
            No hay ventas que coincidan con los filtros seleccionados.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Fecha</th>
                  <th className="px-3 py-2.5">Vendedor</th>
                  <th className="px-3 py-2.5">Cliente y Condición</th>
                  <th className="px-3 py-2.5">Producto / Modalidad</th>
                  <th className="px-3 py-2.5 text-right">Vendido</th>
                  <th className="px-3 py-2.5 text-right">Cobrado / Pend.</th>
                  <th className="px-3 py-2.5">Estado</th>
                  <th className="px-3 py-2.5 text-right">Ficha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-800/30">
                    <td className="px-3 py-2.5 font-mono text-slate-300 whitespace-nowrap">
                      {s.fechaVenta}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-white">{s.vendedorNombre}</div>
                      {s.vendedorTelefono && (
                        <div className="text-[10px] font-mono text-slate-400">{s.vendedorTelefono}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-white">{s.clienteNombre}</div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                        <span className="font-mono">{s.clienteRifCedula}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded font-semibold ${
                            s.condicionCliente === 'PRIMERA_VEZ'
                              ? 'bg-sky-950 text-sky-300'
                              : 'bg-emerald-950 text-emerald-300'
                          }`}
                        >
                          {s.condicionCliente === 'PRIMERA_VEZ' ? 'Primera vez' : 'Recurrente'}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-200">
                      <div>{s.productoNombre}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {s.modalidadVenta} · {s.cantidad} {s.unidad || 'und'} × {fmtUSD(s.precioUnitarioUSD)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white font-semibold">
                      {fmtUSD(s.montoTotalUSD)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      <div className="text-emerald-400">{fmtUSD(s.montoCobradoUSD)}</div>
                      <div className="text-[10px] text-amber-400">
                        Pend: {fmtUSD(s.saldoPendienteUSD)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          s.estadoCobranza === 'SALDADO'
                            ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                            : s.estadoCobranza === 'ATRASADO'
                            ? 'bg-red-950/60 text-red-300 border-red-800'
                            : s.estadoCobranza === 'PARCIAL'
                            ? 'bg-amber-950/60 text-amber-300 border-amber-800'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {s.estadoCobranza === 'ATRASADO' && <AlertTriangle className="w-3 h-3" />}
                        <span>{s.estadoCobranza}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setTraceSale(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Trazabilidad</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {traceSale && (
        <VentaTrazabilidadModal
          venta={traceSale}
          cobros={cobros}
          agenda={agenda}
          onClose={() => setTraceSale(null)}
        />
      )}
    </div>
  );
};
