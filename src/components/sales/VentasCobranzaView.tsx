/**
 * Puro Apure ERP — Módulo Ventas y Cobranza (Rol VENDEDOR y registro comercial)
 * - Registro de ventas (cliente existente o nuevo con condición automática Primera Vez / Recurrente)
 * - Plan de pagos generado automáticamente (Contado, Crédito, Cuotas con inicial opcional)
 * - Registro de cobros (USD, medio de cobro, referencia opcional + comprobante opcional)
 * - Agenda de visitas y llamadas planificadas con resultado
 * - Operación completa sin conexión con sincronización sin duplicados al recuperar red
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  AgendaCobranzaItem,
  ClienteBasico,
  CobroComercial,
  EstadoActividadAgenda,
  METODOS_COBRO_COMERCIAL,
  MetodoCobroComercial,
  ModalidadVenta,
  TipoActividadAgenda,
  VentaComercial,
} from '../../types/salesCollections';
import {
  addDaysYmd,
  computeInstallmentDelayStatus,
  determineClientCondition,
  generatePaymentSchedule,
  getCurrentLocalHm,
  getTodayLocalYmd,
  SalesCollectionsService,
} from '../../services/salesCollectionsService';
import { centsRound } from '../../services/financialAnalyticsService';
import { VentaTrazabilidadModal } from './VentaTrazabilidadModal';
import {
  ShoppingBag,
  Receipt,
  Calendar,
  Plus,
  UserPlus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Clock,
  WifiOff,
  RefreshCw,
  Eye,
  Upload,
  Phone,
  MapPin,
  X,
} from 'lucide-react';

interface VentasCobranzaViewProps {
  initialSubTab?: 'VENTAS' | 'COBROS' | 'AGENDA';
}

const fmtUSD = (val: number) =>
  `$${(Number(val) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const VentasCobranzaView: React.FC<VentasCobranzaViewProps> = ({
  initialSubTab = 'VENTAS',
}) => {
  const { userProfile, role } = useAuth();
  const [activeTab, setActiveTab] = useState<'VENTAS' | 'COBROS' | 'AGENDA'>(initialSubTab);

  useEffect(() => {
    setActiveTab(initialSubTab);
  }, [initialSubTab]);

  // Datos en tiempo real (+ overlay local offline sin duplicados)
  const [clients, setClients] = useState<ClienteBasico[]>([]);
  const [sales, setSales] = useState<VentaComercial[]>([]);
  const [cobros, setCobros] = useState<CobroComercial[]>([]);
  const [agenda, setAgenda] = useState<AgendaCobranzaItem[]>([]);

  // Conectividad
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4500);
  };

  // Modales
  const [traceSale, setTraceSale] = useState<VentaComercial | null>(null);
  const [paymentModalSale, setPaymentModalSale] = useState<VentaComercial | null>(null);

  // Suscripción a red y auto-flush al reconectar
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      SalesCollectionsService.flushOfflineSalesQueue()
        .then((res) => {
          if (res.syncedCount > 0) {
            notify(`Conexión recuperada: ${res.syncedCount} registro(s) sincronizados sin duplicados.`);
          }
        })
        .catch(() => {});
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Suscripciones Firestore (estrictamente acotadas al vendedorUid cuando role === VENDEDOR)
  useEffect(() => {
    if (!userProfile?.uid) return;
    const scope = { role, uid: userProfile.uid };
    const unsubClients = SalesCollectionsService.subscribeBasicClients(setClients);
    const unsubSales = SalesCollectionsService.subscribeSales(scope, setSales);
    const unsubCobros = SalesCollectionsService.subscribeCobros(scope, setCobros);
    const unsubAgenda = SalesCollectionsService.subscribeAgenda(scope, setAgenda);
    return () => {
      unsubClients();
      unsubSales();
      unsubCobros();
      unsubAgenda();
    };
  }, [role, userProfile?.uid]);

  // =========================================================================
  // ESTADO FORMULARIO DE NUEVA VENTA
  // =========================================================================
  const today = getTodayLocalYmd();
  const [clientMode, setClientMode] = useState<'EXISTENTE' | 'NUEVO'>('EXISTENTE');
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [newClientName, setNewClientName] = useState('');
  const [newClientRif, setNewClientRif] = useState('');
  const [newClientCity, setNewClientCity] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');

  const [productoNombre, setProductoNombre] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [unidad, setUnidad] = useState('kg');
  const [precioUnitario, setPrecioUnitario] = useState('');
  const [fechaVenta, setFechaVenta] = useState(today);
  const [modalidadVenta, setModalidadVenta] = useState<ModalidadVenta>('CONTADO');
  const [fechaVencimiento, setFechaVencimiento] = useState(addDaysYmd(today, 15));
  const [montoInicial, setMontoInicial] = useState('0');
  const [numeroCuotas, setNumeroCuotas] = useState('2');
  const [fechasCuotas, setFechasCuotas] = useState<string[]>([
    addDaysYmd(today, 15),
    addDaysYmd(today, 30),
  ]);
  const [notasVenta, setNotasVenta] = useState('');
  const [isSavingSale, setIsSavingSale] = useState(false);

  // Sincronizar tamaño del arreglo de fechas de cuotas cuando cambia numeroCuotas o fechaVenta
  useEffect(() => {
    const n = Math.max(1, Math.min(60, Math.floor(Number(numeroCuotas) || 1)));
    setFechasCuotas((prev) => {
      const next: string[] = [];
      for (let i = 0; i < n; i++) {
        next.push(prev[i] || addDaysYmd(fechaVenta || today, 15 * (i + 1)));
      }
      return next;
    });
  }, [numeroCuotas, fechaVenta, today]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.rifCedula.toLowerCase().includes(q)
    );
  }, [clients, clientSearch]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const computedTotalUSD = useMemo(() => {
    const q = Number(cantidad) || 0;
    const p = Number(precioUnitario) || 0;
    return centsRound(Math.max(0, q * p));
  }, [cantidad, precioUnitario]);

  const previewClientCondition = useMemo(() => {
    if (clientMode === 'NUEVO') {
      if (!newClientRif.trim()) return 'PRIMERA_VEZ';
      return determineClientCondition({
        rifCedula: newClientRif,
        isNewClient: true,
        existingDirectory: clients,
        existingSales: sales,
      });
    }
    if (!selectedClient) return null;
    return determineClientCondition({
      clienteId: selectedClient.id,
      rifCedula: selectedClient.rifCedula,
      isNewClient: false,
      existingDirectory: clients,
      existingSales: sales,
    });
  }, [clientMode, newClientRif, selectedClient, clients, sales]);

  const previewSchedule = useMemo(() => {
    if (computedTotalUSD <= 0) return { plan: [], error: '' };
    try {
      const plan = generatePaymentSchedule({
        modalidadVenta,
        montoTotalUSD: computedTotalUSD,
        fechaVenta,
        fechaVencimiento: modalidadVenta === 'CREDITO' ? fechaVencimiento : undefined,
        montoInicialUSD: modalidadVenta === 'CUOTAS' ? Number(montoInicial) || 0 : undefined,
        numeroCuotas: modalidadVenta === 'CUOTAS' ? Number(numeroCuotas) || 1 : undefined,
        fechasCuotas: modalidadVenta === 'CUOTAS' ? fechasCuotas : undefined,
      });
      return { plan, error: '' };
    } catch (e: any) {
      return { plan: [], error: e?.message || 'Revise las condiciones de pago.' };
    }
  }, [
    computedTotalUSD,
    modalidadVenta,
    fechaVenta,
    fechaVencimiento,
    montoInicial,
    numeroCuotas,
    fechasCuotas,
  ]);

  const handleSubmitSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid) return;
    if (computedTotalUSD <= 0) {
      notify('Ingrese cantidad y precio unitario válidos en USD.', 'error');
      return;
    }
    if (previewSchedule.error) {
      notify(previewSchedule.error, 'error');
      return;
    }

    setIsSavingSale(true);
    try {
      let targetClient: ClienteBasico | null = selectedClient;
      let isNewClientFlag = false;

      if (clientMode === 'NUEVO') {
        const reg = await SalesCollectionsService.registerBasicClient({
          name: newClientName,
          rifCedula: newClientRif,
          city: newClientCity,
          phone: newClientPhone,
          vendedorUid: userProfile.uid,
          existingDirectory: clients,
        });
        targetClient = reg.client;
        isNewClientFlag = !reg.alreadyExisted;
      }

      if (!targetClient) {
        notify('Seleccione un cliente existente o registre uno nuevo.', 'error');
        setIsSavingSale(false);
        return;
      }

      const created = await SalesCollectionsService.createSale({
        vendedorUid: userProfile.uid,
        vendedorNombre: userProfile.displayName || userProfile.email,
        vendedorTelefono: userProfile.telefono,
        cliente: targetClient,
        isNewClient: isNewClientFlag,
        existingDirectory: clients,
        existingSales: sales,
        productoNombre,
        cantidad: Number(cantidad),
        unidad,
        precioUnitarioUSD: Number(precioUnitario),
        fechaVenta,
        modalidadVenta,
        montoInicialUSD: modalidadVenta === 'CUOTAS' ? Number(montoInicial) || 0 : undefined,
        numeroCuotas: modalidadVenta === 'CUOTAS' ? Number(numeroCuotas) || 1 : undefined,
        fechaVencimiento: modalidadVenta === 'CREDITO' ? fechaVencimiento : undefined,
        fechasCuotas: modalidadVenta === 'CUOTAS' ? fechasCuotas : undefined,
        notas: notasVenta,
      });

      // Actualización optimista inmediata sin duplicados
      setSales((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      if (clientMode === 'NUEVO' && targetClient) {
        setClients((prev) => [targetClient!, ...prev.filter((c) => c.id !== targetClient!.id)]);
      }

      notify(
        created.pendingOfflineSync
          ? `Venta guardada sin conexión (${created.condicionCliente === 'PRIMERA_VEZ' ? 'Primera vez' : 'Recurrente'}). Se sincronizará automáticamente al recuperar red.`
          : `Venta registrada con éxito (${created.condicionCliente === 'PRIMERA_VEZ' ? 'Cliente Primera Vez' : 'Cliente Recurrente'}).`
      );

      // Resetear campos de venta
      setProductoNombre('');
      setCantidad('1');
      setPrecioUnitario('');
      setMontoInicial('0');
      setNotasVenta('');
      setNewClientName('');
      setNewClientRif('');
      setNewClientCity('');
      setNewClientPhone('');
      setClientMode('EXISTENTE');
      setSelectedClientId(targetClient.id);
    } catch (err: any) {
      notify(err?.message || 'Error registrando la venta.', 'error');
    } finally {
      setIsSavingSale(false);
    }
  };

  // =========================================================================
  // ESTADO FORMULARIO DE REGISTRO DE COBRO (MODAL)
  // =========================================================================
  const [payCuotaNum, setPayCuotaNum] = useState<string>('');
  const [payMontoUSD, setPayMontoUSD] = useState<string>('');
  const [payFecha, setPayFecha] = useState<string>(today);
  const [payHora, setPayHora] = useState<string>(getCurrentLocalHm());
  const [payMetodo, setPayMetodo] = useState<MetodoCobroComercial>('EFECTIVO_USD');
  const [payReferencia, setPayReferencia] = useState<string>('');
  const [payObs, setPayObs] = useState<string>('');
  const [payFile, setPayFile] = useState<File | null>(null);
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentModalError, setPaymentModalError] = useState<string | null>(null);

  const closePaymentModal = () => {
    setPaymentModalSale(null);
    setPaymentModalError(null);
    setPayFile(null);
    setIsSavingPayment(false);
  };

  useEffect(() => {
    if (!paymentModalSale) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSavingPayment) {
        closePaymentModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [paymentModalSale, isSavingPayment]);

  const openPaymentModal = (sale: VentaComercial, preferredCuotaNumero?: number) => {
    setPaymentModalError(null);
    setIsSavingPayment(false);
    setPaymentModalSale(sale);
    const nextPending =
      typeof preferredCuotaNumero === 'number'
        ? sale.planPagos.find((c) => c.numero === preferredCuotaNumero)
        : sale.planPagos.find((c) => centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD) > 0);
    setPayCuotaNum(nextPending ? String(nextPending.numero) : '');
    const suggestedAmt = nextPending
      ? centsRound(nextPending.montoPlanificadoUSD - nextPending.montoCobradoUSD)
      : centsRound(sale.saldoPendienteUSD);
    setPayMontoUSD(suggestedAmt > 0 ? String(suggestedAmt) : '');
    setPayFecha(getTodayLocalYmd());
    setPayHora(getCurrentLocalHm());
    setPayMetodo('EFECTIVO_USD');
    setPayReferencia('');
    setPayObs('');
    setPayFile(null);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalSale) return;
    setPaymentModalError(null);

    const parsedAmount = centsRound(Number(payMontoUSD));
    const maxPending = centsRound(paymentModalSale.saldoPendienteUSD);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      const msg = 'Indique un monto cobrado válido mayor a $0.00.';
      setPaymentModalError(msg);
      notify(msg, 'error');
      return;
    }
    if (parsedAmount - maxPending > 0.01) {
      const msg = `El monto (${fmtUSD(parsedAmount)}) excede el saldo pendiente (${fmtUSD(maxPending)}).`;
      setPaymentModalError(msg);
      notify(msg, 'error');
      return;
    }

    setIsSavingPayment(true);
    try {
      const { updatedSale, cobroRecord } = await SalesCollectionsService.registerPayment(
        paymentModalSale,
        {
          montoCobradoUSD: parsedAmount,
          fechaCobro: payFecha,
          horaCobro: payHora,
          metodoPago: payMetodo,
          cuotaNumero: payCuotaNum !== '' ? Number(payCuotaNum) : undefined,
          referencia: payReferencia,
          observaciones: payObs,
          receiptFile: payFile,
        }
      );

      setSales((prev) => prev.map((s) => (s.id === updatedSale.id ? updatedSale : s)));
      setCobros((prev) => [cobroRecord, ...prev.filter((c) => c.id !== cobroRecord.id)]);
      if (traceSale && traceSale.id === updatedSale.id) {
        setTraceSale(updatedSale);
      }

      notify(
        cobroRecord.pendingOfflineSync
          ? 'Cobro guardado sin conexión. Se sincronizará automáticamente al recuperar red.'
          : `Cobro de ${fmtUSD(cobroRecord.montoCobradoUSD)} registrado (${
              cobroRecord.estadoPuntualidad === 'ATRASADO'
                ? `Atrasado ${cobroRecord.diasAtraso}d`
                : 'Al día'
            }).`
      );
      closePaymentModal();
    } catch (err: any) {
      const msg = err?.message || 'No se pudo registrar el cobro.';
      setPaymentModalError(msg);
      notify(msg, 'error');
    } finally {
      setIsSavingPayment(false);
    }
  };

  // =========================================================================
  // ESTADO FORMULARIO AGENDA (VISITAS Y LLAMADAS)
  // =========================================================================
  const [agendaTipo, setAgendaTipo] = useState<TipoActividadAgenda>('VISITA');
  const [agendaClientId, setAgendaClientId] = useState('');
  const [agendaSaleId, setAgendaSaleId] = useState('');
  const [agendaFecha, setAgendaFecha] = useState(today);
  const [agendaHora, setAgendaHora] = useState('09:00');
  const [agendaNotas, setAgendaNotas] = useState('');
  const [isSavingAgenda, setIsSavingAgenda] = useState(false);
  const [agendaFilter, setAgendaFilter] = useState<'TODAS' | 'VISITA' | 'LLAMADA'>('TODAS');
  const [updatingAgendaId, setUpdatingAgendaId] = useState<string | null>(null);
  const [agendaOutcomeDraft, setAgendaOutcomeDraft] = useState<Record<string, string>>({});

  const handleSubmitAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile?.uid) return;
    const cli = clients.find((c) => c.id === agendaClientId);
    if (!cli) {
      notify('Seleccione un cliente para la visita o llamada.', 'error');
      return;
    }

    setIsSavingAgenda(true);
    try {
      const created = await SalesCollectionsService.createAgendaActivity({
        vendedorUid: userProfile.uid,
        vendedorNombre: userProfile.displayName || userProfile.email,
        clienteId: cli.id,
        clienteNombre: cli.name,
        ventaId: agendaSaleId || undefined,
        tipo: agendaTipo,
        fechaPlanificada: agendaFecha,
        horaPlanificada: agendaHora,
        notas: agendaNotas,
      });
      setAgenda((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      notify(
        created.pendingOfflineSync
          ? `${agendaTipo} guardada sin conexión. Se sincronizará al recuperar red.`
          : `${agendaTipo === 'VISITA' ? 'Visita' : 'Llamada'} planificada registrada.`
      );
      setAgendaNotas('');
      setAgendaSaleId('');
    } catch (err: any) {
      notify(err?.message || 'Error registrando la actividad.', 'error');
    } finally {
      setIsSavingAgenda(false);
    }
  };

  const handleUpdateAgendaStatus = async (
    item: AgendaCobranzaItem,
    nextEstado: EstadoActividadAgenda
  ) => {
    setUpdatingAgendaId(item.id);
    try {
      const resultado = agendaOutcomeDraft[item.id] ?? item.resultado ?? '';
      const updated = await SalesCollectionsService.updateAgendaActivity(item, {
        estado: nextEstado,
        resultado,
      });
      setAgenda((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      notify(`Actividad marcada como ${nextEstado}.`);
    } catch (err: any) {
      notify(err?.message || 'No se pudo actualizar la actividad.', 'error');
    } finally {
      setUpdatingAgendaId(null);
    }
  };

  // =========================================================================
  // DERIVADOS Y FILTROS DE TABLAS
  // =========================================================================
  const [salesSearch, setSalesSearch] = useState('');
  const [salesStatusFilter, setSalesStatusFilter] = useState<'TODOS' | 'PENDIENTE' | 'PARCIAL' | 'ATRASADO' | 'SALDADO'>('TODOS');

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return sales.filter((s) => {
      if (salesStatusFilter !== 'TODOS' && s.estadoCobranza !== salesStatusFilter) return false;
      if (!q) return true;
      return (
        s.clienteNombre.toLowerCase().includes(q) ||
        s.clienteRifCedula.toLowerCase().includes(q) ||
        s.productoNombre.toLowerCase().includes(q)
      );
    });
  }, [sales, salesSearch, salesStatusFilter]);

  const plannedPaymentsRows = useMemo(() => {
    const rows: {
      sale: VentaComercial;
      cuotaNumero: number;
      concepto: string;
      fechaPlanificada: string;
      montoPlanificadoUSD: number;
      montoCobradoUSD: number;
      pendienteUSD: number;
      estado: 'COBRADO_AL_DIA' | 'PENDIENTE' | 'ATRASADO';
      diasAtraso: number;
    }[] = [];
    for (const s of sales) {
      for (const c of s.planPagos) {
        const pendienteUSD = centsRound(Math.max(0, c.montoPlanificadoUSD - c.montoCobradoUSD));
        const isPaid = pendienteUSD <= 0;
        const evalRes = computeInstallmentDelayStatus(
          c.fechaPlanificada,
          isPaid ? c.fechaCobroReal : undefined,
          today
        );
        rows.push({
          sale: s,
          cuotaNumero: c.numero,
          concepto: c.concepto,
          fechaPlanificada: c.fechaPlanificada,
          montoPlanificadoUSD: c.montoPlanificadoUSD,
          montoCobradoUSD: c.montoCobradoUSD,
          pendienteUSD,
          estado: evalRes.estado,
          diasAtraso: evalRes.diasAtraso,
        });
      }
    }
    return rows.sort((a, b) => a.fechaPlanificada.localeCompare(b.fechaPlanificada));
  }, [sales, today]);

  const pendingSyncTotal =
    sales.filter((s) => s.pendingOfflineSync).length +
    cobros.filter((c) => c.pendingOfflineSync).length +
    agenda.filter((a) => a.pendingOfflineSync).length +
    clients.filter((c) => c.pendingOfflineSync).length;

  const handleManualSync = async () => {
    setIsSyncing(true);
    try {
      const res = await SalesCollectionsService.flushOfflineSalesQueue();
      if (res.syncedCount > 0) {
        notify(`${res.syncedCount} registro(s) sincronizados con éxito.`);
      } else {
        notify('Todos los registros están sincronizados.');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toast && (
        <div className="fixed top-5 right-5 z-[60]">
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

      {/* Header + Navegación Interna */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight">Ventas y Cobranza</h2>
          <p className="text-xs text-slate-400 mt-1">
            Registro de ventas propias, pagos planificados, cobros y agenda comercial.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(!isOnline || pendingSyncTotal > 0) && (
            <button
              type="button"
              onClick={handleManualSync}
              disabled={!isOnline || isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-950/70 border border-amber-700/70 text-amber-200 text-xs font-semibold min-h-[44px] cursor-pointer disabled:opacity-60"
            >
              {!isOnline ? (
                <WifiOff className="w-4 h-4 text-amber-400" />
              ) : (
                <RefreshCw className={`w-4 h-4 text-amber-400 ${isSyncing ? 'animate-spin' : ''}`} />
              )}
              <span>
                {!isOnline
                  ? `Sin conexión (${pendingSyncTotal} pendientes)`
                  : `Sincronizar (${pendingSyncTotal})`}
              </span>
            </button>
          )}

          <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1">
            {(
              [
                { id: 'VENTAS', label: 'Ventas', icon: ShoppingBag },
                { id: 'COBROS', label: 'Pagos y Cobros', icon: Receipt },
                { id: 'AGENDA', label: 'Visitas y Llamadas', icon: Calendar },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition min-h-[40px] cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: REGISTRO DE VENTAS + LISTADO DE MIS VENTAS                 */}
      {/* ================================================================= */}
      {activeTab === 'VENTAS' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Formulario de Registro */}
          <div className="xl:col-span-5 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>Registrar Nueva Venta</span>
              </h3>
              {previewClientCondition && (
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    previewClientCondition === 'PRIMERA_VEZ'
                      ? 'bg-sky-950/70 text-sky-300 border-sky-800'
                      : 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
                  }`}
                >
                  {previewClientCondition === 'PRIMERA_VEZ' ? 'Primera Vez' : 'Recurrente'}
                </span>
              )}
            </div>

            <form onSubmit={handleSubmitSale} className="space-y-4">
              {/* Selector Cliente Existente vs Nuevo */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-300">Cliente</label>
                  <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setClientMode('EXISTENTE')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        clientMode === 'EXISTENTE'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Ya registrado
                    </button>
                    <button
                      type="button"
                      onClick={() => setClientMode('NUEVO')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        clientMode === 'NUEVO'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <UserPlus className="w-3 h-3" />
                      Nuevo cliente
                    </button>
                  </div>
                </div>

                {clientMode === 'EXISTENTE' ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={clientSearch}
                        onChange={(e) => setClientSearch(e.target.value)}
                        placeholder="Buscar cliente por nombre o RIF..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                      />
                    </div>
                    <select
                      required
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                    >
                      <option value="">-- Seleccione cliente del directorio ({filteredClients.length}) --</option>
                      {filteredClients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} — {c.rifCedula}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={newClientName}
                        onChange={(e) => setNewClientName(e.target.value)}
                        placeholder="Nombre o Razón Social *"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[42px]"
                      />
                      <input
                        type="text"
                        required
                        value={newClientRif}
                        onChange={(e) => setNewClientRif(e.target.value)}
                        placeholder="RIF / Cédula (Ej. J-12345678-9) *"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[42px]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={newClientCity}
                        onChange={(e) => setNewClientCity(e.target.value)}
                        placeholder="Ciudad (opcional)"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[42px]"
                      />
                      <input
                        type="tel"
                        value={newClientPhone}
                        onChange={(e) => setNewClientPhone(e.target.value)}
                        placeholder="Teléfono (opcional)"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[42px]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Qué vendió (manual — catálogo oficial pendiente de confirmar) */}
              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-300">Qué vendió</label>
                  <span className="text-[10px] text-amber-300/90 font-mono">
                    Catálogo oficial: pendiente de confirmar
                  </span>
                </div>
                <input
                  type="text"
                  required
                  value={productoNombre}
                  onChange={(e) => setProductoNombre(e.target.value)}
                  placeholder="Descripción del producto vendido (ingreso manual)"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                />
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400">Cantidad</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={cantidad}
                      onChange={(e) => setCantidad(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Unidad</label>
                    <input
                      type="text"
                      value={unidad}
                      onChange={(e) => setUnidad(e.target.value)}
                      placeholder="kg / und"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Precio Unit. USD</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={precioUnitario}
                      onChange={(e) => setPrecioUnitario(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[44px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] text-slate-400">Fecha de Venta</label>
                    <input
                      type="date"
                      required
                      value={fechaVenta}
                      onChange={(e) => setFechaVenta(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[44px]"
                    />
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-center">
                    <span className="text-[10px] text-slate-400 uppercase">Monto Total USD</span>
                    <span className="text-base font-bold text-emerald-400 font-mono tabular-nums">
                      {fmtUSD(computedTotalUSD)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Cómo lo vendió (Campo obligatorio) */}
              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <label className="text-xs font-semibold text-slate-300 block">
                  Cómo lo vendió (Obligatorio)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'CONTADO', label: 'De Contado' },
                      { id: 'CREDITO', label: 'A Crédito' },
                      { id: 'CUOTAS', label: 'Por Cuotas' },
                    ] as const
                  ).map((mod) => (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => setModalidadVenta(mod.id)}
                      className={`py-2.5 px-2 rounded-xl border text-xs font-semibold transition min-h-[44px] cursor-pointer ${
                        modalidadVenta === mod.id
                          ? 'bg-emerald-950 border-emerald-500 text-emerald-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {mod.label}
                    </button>
                  ))}
                </div>

                {modalidadVenta === 'CREDITO' && (
                  <div>
                    <label className="text-[11px] text-slate-400">Fecha de Vencimiento del Pago *</label>
                    <input
                      type="date"
                      required
                      value={fechaVencimiento}
                      onChange={(e) => setFechaVencimiento(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[44px]"
                    />
                  </div>
                )}

                {modalidadVenta === 'CUOTAS' && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[11px] text-slate-400">Número de Cuotas *</label>
                        <input
                          type="number"
                          min="1"
                          max="60"
                          required
                          value={numeroCuotas}
                          onChange={(e) => setNumeroCuotas(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[42px]"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-400">Inicial USD (opcional)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={montoInicial}
                          onChange={(e) => setMontoInicial(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500 min-h-[42px]"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      <span className="text-[10px] text-slate-400 uppercase font-mono">
                        Fechas de cada cuota
                      </span>
                      {fechasCuotas.map((f, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs">
                          <span className="w-16 text-[11px] text-slate-400 font-mono">
                            Cuota {idx + 1}
                          </span>
                          <input
                            type="date"
                            required
                            value={f}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFechasCuotas((prev) =>
                                prev.map((old, i) => (i === idx ? val : old))
                              );
                            }}
                            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono outline-none focus:border-emerald-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Vista previa automática del plan de pagos */}
                {previewSchedule.error ? (
                  <p className="text-[11px] text-red-400">{previewSchedule.error}</p>
                ) : (
                  previewSchedule.plan.length > 0 && (
                    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1.5">
                      <div className="text-[10px] font-mono uppercase text-emerald-400">
                        Plan de pagos generado automáticamente ({previewSchedule.plan.length})
                      </div>
                      <div className="space-y-1 max-h-32 overflow-y-auto text-[11px]">
                        {previewSchedule.plan.map((c) => (
                          <div
                            key={c.numero}
                            className="flex items-center justify-between text-slate-300 font-mono tabular-nums"
                          >
                            <span>
                              {c.concepto} ({c.fechaPlanificada})
                            </span>
                            <span className="text-white font-semibold">
                              {fmtUSD(c.montoPlanificadoUSD)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>

              <div>
                <label className="text-[11px] text-slate-400">Observaciones (opcional)</label>
                <input
                  type="text"
                  value={notasVenta}
                  onChange={(e) => setNotasVenta(e.target.value)}
                  placeholder="Notas breves de entrega o acuerdo comercial"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                />
              </div>

              <button
                type="submit"
                disabled={isSavingSale}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition min-h-[44px] cursor-pointer disabled:opacity-50"
              >
                {isSavingSale ? 'Registrando venta...' : 'Registrar Venta y Generar Plan de Pagos'}
              </button>
            </form>
          </div>

          {/* Listado de Ventas Propias */}
          <div className="xl:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">
                Mis Ventas Registradas ({filteredSales.length})
              </h3>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={salesSearch}
                    onChange={(e) => setSalesSearch(e.target.value)}
                    placeholder="Buscar cliente o producto..."
                    className="bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>
                <select
                  value={salesStatusFilter}
                  onChange={(e) => setSalesStatusFilter(e.target.value as any)}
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
              <div className="p-10 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
                No hay ventas que coincidan con el filtro actual. Registre su primera venta en el formulario contiguo.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2.5">Fecha</th>
                      <th className="px-3 py-2.5">Cliente</th>
                      <th className="px-3 py-2.5">Producto</th>
                      <th className="px-3 py-2.5">Modalidad</th>
                      <th className="px-3 py-2.5 text-right">Total / Pend.</th>
                      <th className="px-3 py-2.5">Estado</th>
                      <th className="px-3 py-2.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredSales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono text-slate-300 whitespace-nowrap">
                          {s.fechaVenta}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-white">{s.clienteNombre}</div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                            <span className="font-mono">{s.clienteRifCedula}</span>
                            <span
                              className={
                                s.condicionCliente === 'PRIMERA_VEZ'
                                  ? 'text-sky-400 font-semibold'
                                  : 'text-emerald-400'
                              }
                            >
                              · {s.condicionCliente === 'PRIMERA_VEZ' ? '1ra vez' : 'Recurrente'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-200">
                          <div>{s.productoNombre}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {s.cantidad} {s.unidad || 'und'} × {fmtUSD(s.precioUnitarioUSD)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-300">{s.modalidadVenta}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <div className="text-white font-semibold">{fmtUSD(s.montoTotalUSD)}</div>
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
                            {s.estadoCobranza}
                          </span>
                          {s.pendingOfflineSync && (
                            <div className="text-[9px] text-amber-400 font-mono mt-0.5">Offline</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setTraceSale(s)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                              title="Ver trazabilidad"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {s.saldoPendienteUSD > 0 && (
                              <button
                                type="button"
                                onClick={() => openPaymentModal(s)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Cobrar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: PLAN DE PAGOS PLANIFICADOS Y COBRO REGISTRADO              */}
      {/* ================================================================= */}
      {activeTab === 'COBROS' && (
        <div className="space-y-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">
                Pagos Planificados ({plannedPaymentsRows.length})
              </h3>
              <span className="text-xs text-slate-400">
                El atraso se calcula automáticamente comparando fecha planificada vs fecha real de cobro.
              </span>
            </div>

            {plannedPaymentsRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
                Registre una venta para generar automáticamente su calendario de pagos planificados.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2.5">Fecha Planificada</th>
                      <th className="px-3 py-2.5">Cliente</th>
                      <th className="px-3 py-2.5">Concepto</th>
                      <th className="px-3 py-2.5 text-right">Planificado</th>
                      <th className="px-3 py-2.5 text-right">Cobrado</th>
                      <th className="px-3 py-2.5">Estado</th>
                      <th className="px-3 py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {plannedPaymentsRows.map((row) => (
                      <tr key={`${row.sale.id}_${row.cuotaNumero}`} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono text-slate-300">{row.fechaPlanificada}</td>
                        <td className="px-3 py-2.5 font-semibold text-white">{row.sale.clienteNombre}</td>
                        <td className="px-3 py-2.5 text-slate-300">
                          {row.concepto} · <span className="text-slate-500">{row.sale.productoNombre}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-white">
                          {fmtUSD(row.montoPlanificadoUSD)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-400">
                          {fmtUSD(row.montoCobradoUSD)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${
                              row.estado === 'COBRADO_AL_DIA'
                                ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                                : row.estado === 'ATRASADO'
                                ? 'bg-red-950/60 text-red-300 border-red-800'
                                : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                          >
                            {row.estado === 'COBRADO_AL_DIA' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : row.estado === 'ATRASADO' ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : (
                              <Clock className="w-3 h-3" />
                            )}
                            <span>
                              {row.estado === 'COBRADO_AL_DIA'
                                ? 'Cobrado al día'
                                : row.estado === 'ATRASADO'
                                ? `Atrasado (${row.diasAtraso}d)`
                                : 'Pendiente'}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {row.pendienteUSD > 0 ? (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(row.sale, row.cuotaNumero)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Registrar cobro
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setTraceSale(row.sale)}
                              className="text-xs text-slate-400 hover:text-white cursor-pointer"
                            >
                              Ver ficha
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Historial de Cobros Realizados */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-2.5">
              Historial de Cobros Registrados ({cobros.length})
            </h3>
            {cobros.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-slate-800">
                Aún no ha registrado cobros.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2.5">Fecha y Hora</th>
                      <th className="px-3 py-2.5">Cliente</th>
                      <th className="px-3 py-2.5 text-right">Monto USD</th>
                      <th className="px-3 py-2.5">Medio / Referencia</th>
                      <th className="px-3 py-2.5">Puntualidad</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {cobros.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2.5 font-mono text-slate-300">
                          {c.fechaCobro} {c.horaCobro}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-white">{c.clienteNombre}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-400">
                          {fmtUSD(c.montoCobradoUSD)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-300">
                          {c.metodoPago}
                          {c.referencia ? ` · Ref: ${c.referencia}` : ''}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                              c.estadoPuntualidad === 'ATRASADO'
                                ? 'bg-red-950/60 text-red-300 border-red-800'
                                : 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                            }`}
                          >
                            {c.estadoPuntualidad === 'ATRASADO'
                              ? `Atrasado (${c.diasAtraso}d)`
                              : 'Cobrado al día'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: AGENDA DE VISITAS Y LLAMADAS PLANIFICADAS                  */}
      {/* ================================================================= */}
      {activeTab === 'AGENDA' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white border-b border-slate-800 pb-3">
              Planificar Visita o Llamada
            </h3>
            <form onSubmit={handleSubmitAgenda} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAgendaTipo('VISITA')}
                  className={`py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer ${
                    agendaTipo === 'VISITA'
                      ? 'bg-amber-950 border-amber-500 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <MapPin className="w-4 h-4" /> Visita
                </button>
                <button
                  type="button"
                  onClick={() => setAgendaTipo('LLAMADA')}
                  className={`py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[44px] cursor-pointer ${
                    agendaTipo === 'LLAMADA'
                      ? 'bg-sky-950 border-sky-500 text-sky-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  <Phone className="w-4 h-4" /> Llamada
                </button>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-semibold">Cliente *</label>
                <select
                  required
                  value={agendaClientId}
                  onChange={(e) => setAgendaClientId(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                >
                  <option value="">-- Seleccione cliente --</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.rifCedula})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-semibold">Venta vinculada (opcional)</label>
                <select
                  value={agendaSaleId}
                  onChange={(e) => setAgendaSaleId(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-emerald-500 min-h-[44px]"
                >
                  <option value="">Sin venta específica</option>
                  {sales
                    .filter((s) => !agendaClientId || s.clienteId === agendaClientId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fechaVenta} · {s.productoNombre} ({fmtUSD(s.saldoPendienteUSD)} pend.)
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs text-slate-300 font-semibold">Fecha *</label>
                  <input
                    type="date"
                    required
                    value={agendaFecha}
                    onChange={(e) => setAgendaFecha(e.target.value)}
                    className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-semibold">Hora</label>
                  <input
                    type="time"
                    value={agendaHora}
                    onChange={(e) => setAgendaHora(e.target.value)}
                    className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none min-h-[44px]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-semibold">Motivo / Notas</label>
                <input
                  type="text"
                  value={agendaNotas}
                  onChange={(e) => setAgendaNotas(e.target.value)}
                  placeholder="Ej. Recordatorio de cuota #1 o visita de cobranza"
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none min-h-[44px]"
                />
              </div>

              <button
                type="submit"
                disabled={isSavingAgenda}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition min-h-[44px] cursor-pointer disabled:opacity-50"
              >
                {isSavingAgenda ? 'Guardando...' : 'Agendar Actividad'}
              </button>
            </form>
          </div>

          <div className="xl:col-span-8 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 flex-wrap gap-2">
              <h3 className="text-sm font-bold text-white">
                Agenda de Visitas y Llamadas ({agenda.length})
              </h3>
              <div className="inline-flex rounded-lg bg-slate-950 border border-slate-800 p-0.5 text-xs">
                {(['TODAS', 'VISITA', 'LLAMADA'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setAgendaFilter(f)}
                    className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                      agendaFilter === f ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    {f === 'TODAS' ? 'Todas' : f === 'VISITA' ? 'Visitas' : 'Llamadas'}
                  </button>
                ))}
              </div>
            </div>

            {agenda.filter((a) => agendaFilter === 'TODAS' || a.tipo === agendaFilter).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
                No hay actividades registradas en esta vista.
              </div>
            ) : (
              <div className="space-y-3">
                {agenda
                  .filter((a) => agendaFilter === 'TODAS' || a.tipo === agendaFilter)
                  .map((item) => (
                    <div
                      key={item.id}
                      className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-bold text-white flex items-center gap-2">
                            {item.tipo === 'VISITA' ? (
                              <MapPin className="w-4 h-4 text-amber-400" />
                            ) : (
                              <Phone className="w-4 h-4 text-sky-400" />
                            )}
                            <span>{item.clienteNombre}</span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {item.fechaPlanificada} {item.horaPlanificada || ''}
                            </span>
                          </div>
                          {item.notas && <p className="text-slate-400 mt-0.5">{item.notas}</p>}
                          {item.resultado && (
                            <p className="text-emerald-300 mt-1">Resultado: {item.resultado}</p>
                          )}
                        </div>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 shrink-0">
                          {item.estado}
                        </span>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-900">
                        <input
                          type="text"
                          value={agendaOutcomeDraft[item.id] ?? item.resultado ?? ''}
                          onChange={(e) =>
                            setAgendaOutcomeDraft((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="Registrar resultado de la gestión..."
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-500"
                        />
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={updatingAgendaId === item.id}
                            onClick={() => handleUpdateAgendaStatus(item, 'REALIZADA')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Realizada
                          </button>
                          <button
                            type="button"
                            disabled={updatingAgendaId === item.id}
                            onClick={() => handleUpdateAgendaStatus(item, 'REPROGRAMADA')}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                          >
                            Reprogramar
                          </button>
                          <button
                            type="button"
                            disabled={updatingAgendaId === item.id}
                            onClick={() => handleUpdateAgendaStatus(item, 'NO_LOCALIZADO')}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-950 hover:bg-amber-900 text-amber-200 border border-amber-800 text-[11px] font-semibold cursor-pointer"
                          >
                            No localizado
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Registro de Cobro */}
      {paymentModalSale && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingPayment) {
              closePaymentModal();
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-xs"
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-800 bg-slate-950/60">
              <div className="min-w-0">
                <h3 id="payment-modal-title" className="text-sm font-bold text-white">
                  Registrar Cobro
                </h3>
                <p className="text-xs text-slate-400 truncate">
                  {paymentModalSale.clienteNombre} · Saldo pendiente:{' '}
                  <span className="font-mono text-amber-400 font-semibold">
                    {fmtUSD(paymentModalSale.saldoPendienteUSD)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={closePaymentModal}
                aria-label="Cerrar modal de cobro"
                className="shrink-0 p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPayment} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 space-y-3.5 text-xs overflow-y-auto flex-1">
                {paymentModalError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-950/80 border border-red-500/60 text-red-200 flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{paymentModalError}</span>
                  </div>
                )}

                <div>
                  <label className="text-slate-300 font-semibold">Cuota / Pago del Plan</label>
                  <select
                    value={payCuotaNum}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPayCuotaNum(val);
                      const found = paymentModalSale.planPagos.find((c) => String(c.numero) === val);
                      if (found) {
                        setPayMontoUSD(
                          String(centsRound(Math.max(0, found.montoPlanificadoUSD - found.montoCobradoUSD)))
                        );
                      }
                    }}
                    className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none min-h-[44px]"
                  >
                    {paymentModalSale.planPagos.filter(
                      (c) => centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD) > 0
                    ).length === 0 ? (
                      <option value="">
                        Saldo pendiente general ({fmtUSD(paymentModalSale.saldoPendienteUSD)})
                      </option>
                    ) : (
                      paymentModalSale.planPagos
                        .filter((c) => centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD) > 0)
                        .map((c) => (
                          <option key={c.numero} value={String(c.numero)}>
                            {c.concepto} ({c.fechaPlanificada}) — Pendiente:{' '}
                            {fmtUSD(centsRound(c.montoPlanificadoUSD - c.montoCobradoUSD))}
                          </option>
                        ))
                    )}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-slate-300 font-semibold">Monto Cobrado USD *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={centsRound(paymentModalSale.saldoPendienteUSD)}
                      required
                      value={payMontoUSD}
                      onChange={(e) => setPayMontoUSD(e.target.value)}
                      className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-semibold">Medio de Cobro *</label>
                    <select
                      required
                      value={payMetodo}
                      onChange={(e) => setPayMetodo(e.target.value as MetodoCobroComercial)}
                      className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none min-h-[44px]"
                    >
                      {METODOS_COBRO_COMERCIAL.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-slate-300 font-semibold">Fecha de Cobro *</label>
                    <input
                      type="date"
                      required
                      value={payFecha}
                      onChange={(e) => setPayFecha(e.target.value)}
                      className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="text-slate-300 font-semibold">Hora de Cobro *</label>
                    <input
                      type="time"
                      required
                      value={payHora}
                      onChange={(e) => setPayHora(e.target.value)}
                      className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none min-h-[44px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-slate-300 font-semibold">Número de Referencia (opcional)</label>
                  <input
                    type="text"
                    value={payReferencia}
                    onChange={(e) => setPayReferencia(e.target.value)}
                    placeholder="Ej. 00048291 o últimos 6 dígitos"
                    className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono outline-none min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="text-slate-300 font-semibold flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Comprobante Imagen o PDF (opcional, máx. 5 MB)</span>
                  </label>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={!isOnline}
                    onChange={(e) => setPayFile(e.target.files?.[0] || null)}
                    className="w-full mt-1 text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer disabled:opacity-50"
                  />
                  {payFile && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-300 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5">
                      <span className="truncate">{payFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setPayFile(null)}
                        className="text-amber-400 hover:text-amber-300 font-semibold shrink-0 cursor-pointer"
                      >
                        Quitar archivo
                      </button>
                    </div>
                  )}
                  {!isOnline && (
                    <p className="text-[10px] text-amber-400 mt-1">
                      Sin conexión: registre el cobro con su referencia ahora; los archivos adjuntos requieren red.
                    </p>
                  )}
                </div>

                <div>
                  <label className="text-slate-300 font-semibold">Observaciones (opcional)</label>
                  <input
                    type="text"
                    value={payObs}
                    onChange={(e) => setPayObs(e.target.value)}
                    placeholder="Detalle breve del cobro"
                    className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none min-h-[44px]"
                  />
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-800 bg-slate-950/80">
                <button
                  type="button"
                  onClick={closePaymentModal}
                  disabled={isSavingPayment}
                  className="px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700 font-semibold text-xs min-h-[44px] cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingPayment}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs min-h-[44px] cursor-pointer disabled:opacity-50"
                >
                  {isSavingPayment ? 'Registrando...' : 'Confirmar Cobro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Ficha Única de Trazabilidad */}
      {traceSale && (
        <VentaTrazabilidadModal
          venta={traceSale}
          cobros={cobros}
          agenda={agenda}
          onClose={() => setTraceSale(null)}
          onRegisterPayment={(v) => {
            setTraceSale(null);
            openPaymentModal(v);
          }}
        />
      )}
    </div>
  );
};
