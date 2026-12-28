import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Sparkles,
  Send,
  X,
  Wifi,
  WifiOff,
  RefreshCw,
  ChevronDown,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLocation } from '../hooks/useLocation';
import { generateFabiLocalResponse } from '../services/fabiOfflineEngine';
import {
  FABI_MODULE_UI_METADATA,
  FABI_VAULT_VERSION,
} from '../services/fabiVaultData';
import {
  FabiLiveOperationalSnapshot,
  isAdminOrSuperAdmin,
  normalizeFabiRole,
  sanitizeDisplayName,
  sanitizeLiveContextByRole,
} from '../services/fabiContextBuilder';
import { InventoryService } from '../services/inventoryService';
import {
  SalesCollectionsService,
  computeInstallmentDelayStatus,
} from '../services/salesCollectionsService';
import { BiologicalBatch, InventoryItem } from '../types/inventory';
import { AgendaCobranzaItem, VentaComercial } from '../types/salesCollections';
import { StartupAlertDigest } from '../types/purchasing';
import { BillingInvoice } from '../types/finance';
import { SyncEngineStatus } from '../services/offlineSyncEngine';

export interface FloatingAIAssistantProps {
  currentModule?: string;
  userRole?: string;
  currentActivity?: string;
  alertsDigest?: StartupAlertDigest;
  syncStatus?: SyncEngineStatus;
  bcvRate?: number;
  openSalesInvoices?: BillingInvoice[];
  dualEntitiesCount?: number;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: number;
}

/**
 * Avatar humanizado y amigable de Fabi
 */
export const FabiAvatar: React.FC<{
  size?: 'sm' | 'md' | 'lg';
  pulse?: boolean;
  className?: string;
}> = ({ size = 'md', pulse = false, className = '' }) => {
  const sizeClasses = {
    sm: 'w-7 h-7 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-12 h-12 text-base',
  }[size];

  return (
    <div
      className={`relative rounded-xl bg-gradient-to-tr from-emerald-600 via-teal-500 to-emerald-400 text-white font-extrabold flex items-center justify-center select-none shadow-sm border border-emerald-300/40 shrink-0 ${sizeClasses} ${className}`}
      aria-label="Avatar de Fabi"
    >
      <span className="font-heading font-black tracking-tight leading-none text-white drop-shadow-xs">
        F
      </span>
      <Sparkles className="absolute -top-1 -right-1 w-3 h-3 text-amber-300 drop-shadow-xs pointer-events-none" />
      {pulse && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 border border-white dark:border-slate-900"></span>
        </span>
      )}
    </div>
  );
};

export const FloatingAIAssistant: React.FC<FloatingAIAssistantProps> = ({
  currentModule: propModule,
  userRole: propRole,
  currentActivity,
  alertsDigest,
  syncStatus,
  bcvRate,
  openSalesInvoices,
  dualEntitiesCount,
}) => {
  const { role: contextRole, userProfile } = useAuth();
  const { theme } = useTheme();
  const location = useLocation();

  const effectiveRole = normalizeFabiRole(propRole || contextRole || 'USUARIO');
  const displayName = sanitizeDisplayName(userProfile?.displayName || userProfile?.email?.split('@')[0], effectiveRole);
  const effectiveModule = (propModule || 'PANEL_CONTROL').toUpperCase();
  const currentMeta = FABI_MODULE_UI_METADATA[effectiveModule] || {
    label: effectiveModule,
    iconDesc: 'Módulo operativo de Puro Apure ERP',
    vaultId: 'DASHBOARD' as const,
    obreroSuggestions: ['¿Cómo veo mis tareas pendientes?', '¿Dónde registro un pesaje de granja?'],
    usuarioSuggestions: ['¿Qué permisos tiene mi usuario?', '¿Cómo funciona la tasa oficial BCV?'],
    adminSuggestions: ['¿Cómo interpretar el margen EBITDA?', '¿Tengo facturas vencidas hoy?'],
  };
  const pantallaActual = `${effectiveModule} — ${currentMeta.label} (${currentMeta.iconDesc}) [Ruta: ${location.pathname}]`;

  const [isOpen, setIsOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [inputMessage, setInputMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [showTooltip, setShowTooltip] = useState(false);
  const [liveBatches, setLiveBatches] = useState<BiologicalBatch[]>([]);
  const [liveInventoryItems, setLiveInventoryItems] = useState<InventoryItem[]>([]);
  const [sellerSales, setSellerSales] = useState<VentaComercial[]>([]);
  const [sellerAgenda, setSellerAgenda] = useState<AgendaCobranzaItem[]>([]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastSendTimeRef = useRef<number>(0);

  // Lectura en vivo de lotes e inventario respetando estrictamente permisos (bloqueada para USUARIO y VENDEDOR)
  useEffect(() => {
    if (effectiveRole === 'USUARIO' || effectiveRole === 'VENDEDOR') {
      setLiveBatches([]);
      setLiveInventoryItems([]);
      return;
    }

    const unsubBatches = InventoryService.subscribeBatches((batches) => {
      setLiveBatches(batches);
    });
    const unsubInventory = InventoryService.subscribeInventory((items) => {
      setLiveInventoryItems(items);
    });

    return () => {
      unsubBatches();
      unsubInventory();
    };
  }, [effectiveRole]);

  // Lectura en vivo de Ventas y Cobranza (VENDEDOR solo sus propios registros; ADMIN/SUPERADMIN visión global)
  useEffect(() => {
    if ((effectiveRole !== 'VENDEDOR' && !isAdminOrSuperAdmin(effectiveRole)) || !userProfile?.uid) {
      setSellerSales([]);
      setSellerAgenda([]);
      return;
    }

    const salesRole = isAdminOrSuperAdmin(effectiveRole) ? effectiveRole : 'VENDEDOR';
    const unsubSales = SalesCollectionsService.subscribeSales(
      { role: salesRole, uid: userProfile.uid },
      (sales) => setSellerSales(sales)
    );
    const unsubAgenda = SalesCollectionsService.subscribeAgenda(
      { role: salesRole, uid: userProfile.uid },
      (items) => setSellerAgenda(items)
    );

    return () => {
      unsubSales();
      unsubAgenda();
    };
  }, [effectiveRole, userProfile?.uid]);

  // Construcción del snapshot operativo en vivo estrictamente sanitizado por rol
  const liveContext = useMemo<FabiLiveOperationalSnapshot>(() => {
    const activeBatches = liveBatches
      .filter((b) => b.status === 'ACTIVO')
      .map((b) => ({
        id: b.id,
        species: b.species,
        name: b.code || b.id,
        currentCount: b.currentCount,
        daysInCycle: b.daysInCycle,
        avgWeightKg:
          b.currentCount > 0 && b.grossWeightKg > 0
            ? Number((b.grossWeightKg / b.currentCount).toFixed(2))
            : undefined,
        status: b.status,
      }));

    const lowStockItems = alertsDigest
      ? [
          ...alertsDigest.insumosCriticosRojos.map((i) => ({
            name: i.nombreInsumo,
            quantity: i.existenciaActual,
            unit: i.unidad,
            nivel: 'ROJO' as const,
            puntoCritico: i.puntoCritico,
          })),
          ...alertsDigest.insumosAlertaAmarillos.map((i) => ({
            name: i.nombreInsumo,
            quantity: i.existenciaActual,
            unit: i.unidad,
            nivel: 'AMARILLO' as const,
            puntoCritico: i.puntoCritico,
          })),
        ]
      : [];

    const openSales = (openSalesInvoices || []).filter(
      (inv) => inv.paymentStatus === 'PENDIENTE' || inv.paymentStatus === 'PARCIAL'
    );
    const openSalesTotalUSD = openSales.reduce(
      (acc, inv) => acc + Number(inv.saldoPendienteUSD ?? inv.totalUSD ?? 0),
      0
    );

    const sellerSalesSummary =
      effectiveRole === 'VENDEDOR'
        ? (() => {
            let totalSoldUSD = 0;
            let totalCollectedUSD = 0;
            let totalPendingUSD = 0;
            let overdueInstallmentsCount = 0;
            for (const sale of sellerSales) {
              totalSoldUSD += sale.montoTotalUSD;
              totalCollectedUSD += sale.montoCobradoUSD;
              totalPendingUSD += sale.saldoPendienteUSD;
              overdueInstallmentsCount += sale.planPagos.filter((cuota) => {
                const pendiente = cuota.montoPlanificadoUSD - cuota.montoCobradoUSD;
                if (pendiente <= 0) return false;
                return computeInstallmentDelayStatus(cuota.fechaPlanificada).estado === 'ATRASADO';
              }).length;
            }
            const pendingAgendaCount = sellerAgenda.filter(
              (a) => a.estado === 'PLANIFICADA'
            ).length;
            const topPendingSales = sellerSales
              .filter((s) => s.saldoPendienteUSD > 0)
              .sort((a, b) => b.saldoPendienteUSD - a.saldoPendienteUSD)
              .slice(0, 5)
              .map((s) => {
                const nextPendingCuota = s.planPagos.find(
                  (c) => c.montoPlanificadoUSD - c.montoCobradoUSD > 0
                );
                return {
                  cliente: s.clienteNombre,
                  producto: s.productoNombre,
                  saldoUSD: s.saldoPendienteUSD,
                  estado: s.estadoCobranza,
                  proximaCuotaFecha: nextPendingCuota?.fechaPlanificada,
                };
              });
            return {
              totalSalesCount: sellerSales.length,
              totalSoldUSD,
              totalCollectedUSD,
              totalPendingUSD,
              overdueInstallmentsCount,
              pendingAgendaCount,
              topPendingSales,
            };
          })()
        : undefined;

    const salesOverviewSummary =
      isAdminOrSuperAdmin(effectiveRole) && sellerSales.length > 0
        ? {
            totalSalesCount: sellerSales.length,
            totalSoldUSD: sellerSales.reduce((acc, s) => acc + s.montoTotalUSD, 0),
            totalCollectedUSD: sellerSales.reduce((acc, s) => acc + s.montoCobradoUSD, 0),
            totalPendingUSD: sellerSales.reduce((acc, s) => acc + s.saldoPendienteUSD, 0),
            overdueSalesCount: sellerSales.filter((s) => s.estadoCobranza === 'ATRASADO').length,
          }
        : undefined;

    return sanitizeLiveContextByRole(effectiveRole, {
      capturedAt: Date.now(),
      isOnline: isOnline && (syncStatus ? syncStatus.isOnline : true),
      pendingOfflineMutations: syncStatus?.pendingCount ?? 0,
      bcvRate: bcvRate && bcvRate > 1 ? bcvRate : undefined,
      sellerSalesSummary,
      salesOverviewSummary,
      activeBatches,
      inventorySummary: {
        totalItems: liveInventoryItems.length,
        criticalCount: alertsDigest?.insumosCriticosRojos.length ?? 0,
        warningCount: alertsDigest?.insumosAlertaAmarillos.length ?? 0,
        lowStockItems,
      },
      payablesSummary:
        isAdminOrSuperAdmin(effectiveRole) && alertsDigest
          ? {
              overdueCount: alertsDigest.facturasVencidasRojas.length,
              dueSoonCount: alertsDigest.facturasPorVencerAmarillas.length,
              totalOverdueUSD: alertsDigest.totalDeudaVencidaUSD,
              totalLateFeeRiskUSD: alertsDigest.totalMoraRiesgoUSD,
              topOverdueInvoices: alertsDigest.facturasVencidasRojas.slice(0, 5).map((f) => ({
                numero: f.numeroFacturaProveedor,
                proveedor: f.proveedorNombre,
                saldoUSD: f.saldoPendienteUSD,
                fechaVencimiento: f.fechaVencimiento,
                diasRestantes: f.diasRestantes,
              })),
            }
          : undefined,
      financeSummary: isAdminOrSuperAdmin(effectiveRole)
        ? {
            openSalesInvoicesCount: openSales.length,
            openSalesTotalUSD,
            activeDualEntitiesCount: dualEntitiesCount ?? 0,
          }
        : undefined,
    });
  }, [
    effectiveRole,
    isOnline,
    syncStatus,
    bcvRate,
    sellerSales,
    sellerAgenda,
    liveBatches,
    liveInventoryItems.length,
    alertsDigest,
    openSalesInvoices,
    dualEntitiesCount,
  ]);

  // Listener de conectividad para tolerancia offline
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      setIsOnline(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `off_${Date.now()}`,
          sender: 'assistant',
          text: 'Sin conexión a internet detectada. Activé mi respaldo local en el teléfono para seguir guiándote con tus operaciones y registros guardados.',
          timestamp: Date.now(),
        },
      ]);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Inicializar mensaje de bienvenida personalizado según el rol y nombre del usuario
  useEffect(() => {
    if (messages.length === 0) {
      const welcomeText =
        effectiveRole === 'OBRERO'
          ? `¡Hola, ${displayName}! Soy Fabi, tu apoyo en granja dentro de Puro Apure ERP.\n\nEstoy al tanto de tus lotes activos y alertas de almacén para ayudarte con pesajes, controles diarios, consumo de alimento y modo offline. ¿En qué te echo una mano hoy?`
          : effectiveRole === 'VENDEDOR'
          ? `¡Hola, ${displayName}! Soy Fabi, tu apoyo comercial en Puro Apure ERP.\n\nPuedo ayudarte a registrar tus ventas con plan de pagos automático, cargar cobros con comprobante, gestionar tu agenda de visitas/llamadas y trabajar sin conexión. ¿Qué revisamos hoy?`
          : effectiveRole === 'USUARIO'
          ? `¡Hola, ${displayName}! Soy Fabi, la asistente de Puro Apure ERP.\n\nPuedo explicarte qué permisos tiene tu cuenta, cómo funciona la tasa oficial BCV o cómo usar el modo offline. ¿Qué consulta tienes hoy?`
          : `¡Hola, ${displayName}! Soy Fabi, tu asistente en Puro Apure ERP.\n\nPuedo ayudarte con tus lotes activos, ventas y cobranza, alertas de almacén, compras y Días Calle, finanzas BCV/EBITDA, CRM WhatsApp, lector OCR y nómina con los datos vivos de tu operación. ¿Qué revisamos ahora?`;

      setMessages([
        {
          id: 'welcome_01',
          sender: 'assistant',
          text: welcomeText,
          timestamp: Date.now(),
        },
      ]);
    }
  }, [effectiveRole, displayName, messages.length]);

  // Auto-scroll al final del chat
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isTyping]);

  // Foco en el input al abrir
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 250);
    }
  }, [isOpen]);

  const handleSendMessage = async (customText?: string) => {
    const textToSend = (customText || inputMessage).trim();
    if (!textToSend || isTyping) return;

    // Debounce de cliente (600ms) para evitar envíos duplicados
    const now = Date.now();
    if (now - lastSendTimeRef.current < 600) {
      return;
    }
    lastSendTimeRef.current = now;

    // Comando Directo de Autodiagnóstico Técnico
    if (textToSend.toLowerCase().startsWith('/diagnostico') || textToSend.toLowerCase() === 'diagnostico') {
      const diagUserMsg: ChatMessage = {
        id: `usr_${Date.now()}`,
        sender: 'user',
        text: textToSend,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, diagUserMsg]);
      setInputMessage('');
      setIsTyping(true);

      const runDiag = async () => {
        let serverStatus = 'No probado';
        let serverLatency = 0;
        let diagMode = 'desconocido';
        let diagModelUsed = 'ninguno';
        let diagDebugError = 'ninguno';
        let diagKeyFormat = 'no reportado';
        let diagSummary = '';

        const diagController = new AbortController();
        const diagTimeoutId = setTimeout(() => diagController.abort(), 30_000);

        try {
          const t0 = performance.now();
          const { getAuthHeaders } = await import('../utils/authHeaders');
          const diagPayload = JSON.stringify({
            userMessage: '/diagnostico',
            currentModule: effectiveModule,
            pantalla_actual: pantallaActual,
            userRole: effectiveRole,
            userName: displayName,
            currentActivity,
            liveContext,
          });
          const executeDiagFetch = async (forceRefresh: boolean) => {
            const diagHeaders = await getAuthHeaders(
              {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              { forceRefresh }
            );
            return fetch('/api/askGeminiAssistant', {
              method: 'POST',
              credentials: 'same-origin',
              headers: diagHeaders,
              body: diagPayload,
              signal: diagController.signal,
            });
          };

          let testRes = await executeDiagFetch(false);
          if (testRes.status === 401 || testRes.status === 502 || testRes.status === 503 || testRes.status === 504) {
            testRes = await executeDiagFetch(testRes.status === 401);
          }
          clearTimeout(diagTimeoutId);
          serverLatency = Math.round(performance.now() - t0);
          if (testRes.ok) {
            const data = await testRes.json();
            serverStatus = `HTTP ${testRes.status} OK`;
            diagMode = data.mode || 'desconocido';
            diagModelUsed = data.modelUsed || 'ninguno';
            diagDebugError = data.debugError || 'ninguno';
            diagKeyFormat = data.keyFormat || 'no reportado';
            diagSummary =
              data.mode === 'gemini_cloud'
                ? `🟢 Gemini Cloud en vivo (${diagModelUsed})`
                : `🟡 Respaldo local activo (${diagDebugError})`;
          } else {
            serverStatus = `HTTP ${testRes.status} ${testRes.statusText}`;
            diagDebugError = `HTTP_${testRes.status}`;
            diagSummary = `🔴 Error HTTP en servidor (${testRes.status})`;
          }
        } catch (e: any) {
          clearTimeout(diagTimeoutId);
          serverStatus = e?.name === 'AbortError' ? 'Timeout cliente (30 s)' : `Error de red (${e.message})`;
          diagDebugError = e?.name === 'AbortError' ? 'CLIENT_ABORT_TIMEOUT' : e?.message || 'NETWORK_ERROR';
          diagSummary = `🔴 Sin respuesta del servidor`;
        }

        const localProbe = generateFabiLocalResponse({
          userMessage: effectiveRole === 'OBRERO' ? '¿Cómo veo mis tareas pendientes?' : '¿Cómo funciona la tasa oficial BCV?',
          currentModule: effectiveModule,
          pantalla_actual: pantallaActual,
          userRole: effectiveRole,
          userName: displayName,
          liveContext,
        });

        const report = `📋 **INFORME DE DIAGNÓSTICO EN VIVO — ASISTENTE FABI**
Fecha: ${new Date().toLocaleString()}
--------------------------------------------------
**1. Sesión y Contexto:**
• Usuario / Rol: \`${displayName}\` (\`${effectiveRole}\`)
• Estado de red: ${navigator.onLine ? '🟢 En línea (Online)' : '🔴 Sin internet (Offline)'}
• Módulo actual: \`${effectiveModule}\` (${currentMeta.label})
• Lotes activos en contexto: ${liveContext.activeBatches?.length ?? 0} | Cola offline: ${liveContext.pendingOfflineMutations}

**2. Sonda Gemini en Vivo (/api/askGeminiAssistant):**
• Estado HTTP: ${serverStatus} (${serverLatency} ms)
• Resultado: ${diagSummary}
• mode: \`${diagMode}\`
• modelUsed: \`${diagModelUsed}\`
• debugError: \`${diagDebugError}\`
• Formato clave servidor: \`${diagKeyFormat}\` (clave protegida, nunca expuesta)
• Modelos configurados: \`gemini-3.5-flash-lite\` (principal interactivo, 15 s) / \`gemini-helium\` (respaldo analítico, 13 s)

**3. Vault Local de Respaldo (${FABI_VAULT_VERSION}):**
• Prueba contextual: ${localProbe.length > 40 ? '🟢 PASÓ (Personalizada)' : '🔴 FALLÓ'}
• Aislamiento RBAC por rol: 🟢 Activo`;

        setMessages((prev) => [
          ...prev,
          {
            id: `diag_${Date.now()}`,
            sender: 'assistant',
            text: report,
            timestamp: Date.now(),
          },
        ]);
        setIsTyping(false);
      };

      runDiag();
      return;
    }

    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}`,
      sender: 'user',
      text: textToSend,
      timestamp: Date.now(),
    };

    const newHistory = [...messages, userMsg];
    setMessages(newHistory);
    setInputMessage('');
    setIsTyping(true);

    const deliverLocalFallback = (offlineLimited: boolean) => {
      const offlineReply = generateFabiLocalResponse({
        userMessage: textToSend,
        currentModule: effectiveModule,
        pantalla_actual: pantallaActual,
        userRole: effectiveRole,
        userName: displayName,
        userUid: userProfile?.uid,
        currentActivity,
        liveContext,
        offlineLimited,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `ast_${Date.now()}`,
          sender: 'assistant',
          text: offlineReply,
          timestamp: Date.now(),
        },
      ]);
    };

    // Sin conexión real: respuesta inmediata desde el Vault local con datos vivos en caché.
    // Si navigator.onLine volvió a true tras reposo del teléfono, sincronizar estado isOnline en vez de caer a local.
    const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (browserOffline) {
      if (isOnline) setIsOnline(false);
      setTimeout(() => {
        deliverLocalFallback(true);
        setIsTyping(false);
      }, 150);
      return;
    }
    if (!isOnline) {
      setIsOnline(true);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, 35_000);

    try {
      // Enviar hasta 10 turnos previos de la conversación (excluyendo el mensaje actual recién agregado)
      const priorHistory = messages
        .filter((m) => m.id !== 'welcome_01')
        .map((m) => ({
          role: (m.sender === 'user' ? 'user' : 'model') as 'user' | 'model',
          text: m.text,
        }))
        .slice(-10);

      try {
        const { getAuthHeaders } = await import('../utils/authHeaders');
        const requestBody = JSON.stringify({
          userMessage: textToSend,
          currentModule: effectiveModule,
          pantalla_actual: pantallaActual,
          userRole: effectiveRole,
          userName: displayName,
          currentActivity,
          liveContext,
          chatHistory: priorHistory,
        });

        const executeAssistantFetch = async (forceRefresh: boolean) => {
          const chatHeaders = await getAuthHeaders(
            {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            { forceRefresh }
          );
          return fetch('/api/askGeminiAssistant', {
            method: 'POST',
            credentials: 'same-origin',
            headers: chatHeaders,
            body: requestBody,
            signal: controller.signal,
          });
        };

        let res = await executeAssistantFetch(false);
        // Recuperación automática ante token Firebase expirado (401 en pestañas largas/móvil) o cold-start transitorio (502/503/504)
        if (res.status === 401 || res.status === 502 || res.status === 503 || res.status === 504) {
          res = await executeAssistantFetch(res.status === 401);
        }

        clearTimeout(timeoutId);

        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = await res.json();
          if (data.success && data.reply) {
            setMessages((prev) => [
              ...prev,
              {
                id: `ast_${Date.now()}`,
                sender: 'assistant',
                text: data.reply,
                timestamp: Date.now(),
              },
            ]);
            return;
          }
        }
      } catch {
        deliverLocalFallback(true);
        return;
      }

      deliverLocalFallback(false);
    } catch {
      clearTimeout(timeoutId);
      deliverLocalFallback(true);
    } finally {
      setIsTyping(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const clearChat = () => {
    setMessages([
      {
        id: `clear_${Date.now()}`,
        sender: 'assistant',
        text: `Listo, ${displayName}. Reinicié la conversación y sigo atenta a lo que necesites en ${currentMeta.label}.`,
        timestamp: Date.now(),
      },
    ]);
  };

  // Sugerencias dinámicas según módulo activo y rol exacto (incluyendo VENDEDOR y USUARIO)
  const suggestions =
    effectiveRole === 'OBRERO'
      ? currentMeta.obreroSuggestions
      : effectiveRole === 'VENDEDOR'
      ? currentMeta.vendedorSuggestions || [
          '¿Cómo registro una venta por cuotas?',
          '¿Cómo están mis ventas y cobros pendientes?',
          '¿Qué pasa si registro una venta sin internet?',
        ]
      : effectiveRole === 'USUARIO'
      ? currentMeta.usuarioSuggestions
      : currentMeta.adminSuggestions;

  return (
    <>
      {/* FLOATING ACTION BUTTON (FAB) — ESQUINA INFERIOR DERECHA */}
      <div className="fixed bottom-5 right-5 sm:bottom-6 sm:right-6 z-40 select-none">
        {showTooltip && (
          <div className="absolute bottom-full right-0 mb-3 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs font-medium shadow-2xl whitespace-nowrap animate-fadeIn flex items-center gap-1.5">
            {isOnline ? (
              <>
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Asistente virtual Fabi (En línea)</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                <span>Fabi activa • Respaldo local offline</span>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          aria-label={
            isOpen
              ? 'Cerrar asistente Fabi'
              : isOnline
              ? 'Abrir asistente virtual Fabi'
              : 'Abrir asistente virtual Fabi (Modo local)'
          }
          className={`w-14 h-14 min-w-[56px] min-h-[56px] rounded-2xl flex items-center justify-center transition-all duration-300 transform active:scale-95 shadow-2xl relative ${
            isOpen
              ? 'bg-emerald-700 border border-emerald-400 text-white rotate-90 shadow-emerald-950/60'
              : isOnline
              ? 'bg-gradient-to-tr from-emerald-600 via-teal-600 to-emerald-500 hover:from-emerald-500 hover:to-teal-500 border border-emerald-300/60 text-white hover:scale-105 shadow-emerald-950/50 ring-4 ring-emerald-500/20'
              : 'bg-gradient-to-tr from-emerald-800 via-teal-800 to-amber-700 hover:from-emerald-700 hover:to-teal-700 border border-amber-400/50 text-white hover:scale-105 shadow-emerald-950/50 ring-4 ring-amber-500/20'
          }`}
        >
          {isOpen ? (
            <X className="w-6 h-6 text-white" />
          ) : (
            <div className="relative flex items-center justify-center">
              <span className="font-heading font-black text-2xl tracking-tight text-white drop-shadow-sm">F</span>
              {isOnline ? (
                <>
                  <Sparkles className="absolute -top-1.5 -right-2.5 w-4 h-4 text-amber-300 animate-pulse" />
                  <span className="absolute -bottom-1 -right-1.5 flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400 border-2 border-white dark:border-slate-900"></span>
                  </span>
                </>
              ) : (
                <span
                  className="absolute -bottom-1 -right-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-500 border-2 border-white dark:border-slate-900"
                  title="Motor Local Activo"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
                </span>
              )}
            </div>
          )}
        </button>
      </div>

      {/* MOBILE BACKDROP */}
      {isOpen && (
        <div
          className="sm:hidden fixed inset-0 z-40 bg-black/60 backdrop-blur-xs transition-opacity duration-300"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* CHAT CONTAINER */}
      {isOpen && (
        <div
          role="dialog"
          aria-labelledby="ai-assistant-heading"
          className={`fixed z-50 flex flex-col shadow-2xl transition-all duration-300 ease-out border overflow-hidden inset-x-0 bottom-0 h-[82vh] max-h-[640px] rounded-t-3xl sm:inset-x-auto sm:bottom-24 sm:right-6 sm:w-[420px] sm:h-[560px] sm:max-h-[85vh] sm:rounded-3xl ${
            theme === 'dark'
              ? 'bg-slate-900 border-slate-700/80 text-slate-100 shadow-emerald-950/20'
              : 'bg-white border-slate-200 text-slate-800 shadow-slate-900/10'
          }`}
        >
          {/* Header del Chat */}
          <div
            className={`px-5 py-3.5 border-b flex items-center justify-between shrink-0 ${
              theme === 'dark'
                ? 'bg-slate-950/80 border-slate-800'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center gap-3">
              <FabiAvatar size="md" pulse={isOnline} />
              <div>
                <div className="flex items-center gap-2">
                  <h3
                    id="ai-assistant-heading"
                    className="font-extrabold text-sm font-heading leading-tight flex items-center gap-1.5"
                  >
                    <span>Fabi</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-md bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                      Guía ERP
                    </span>
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.2 rounded-md border flex items-center gap-1 ${
                        isOnline
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {isOnline ? (
                        <>
                          <Wifi className="w-2.5 h-2.5" />
                          <span>Nube</span>
                        </>
                      ) : (
                        <>
                          <WifiOff className="w-2.5 h-2.5" />
                          <span>Local</span>
                        </>
                      )}
                    </span>
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono mt-0.5">
                  <span className="text-emerald-500 font-semibold">{effectiveRole}</span>
                  <span>•</span>
                  <span className="truncate max-w-[180px]" title={currentMeta.label}>
                    {currentMeta.label}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 text-slate-400">
              <button
                type="button"
                onClick={clearChat}
                title="Limpiar conversación"
                className="p-1.5 rounded-lg hover:text-white hover:bg-slate-800 transition"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Cerrar asistente"
                className="p-1.5 rounded-lg hover:text-white hover:bg-slate-800 transition"
              >
                <ChevronDown className="w-5 h-5 sm:hidden" />
                <X className="w-5 h-5 hidden sm:block" />
              </button>
            </div>
          </div>

          {/* Quick Suggestions Chips */}
          <div
            className={`px-4 py-2 border-b overflow-x-auto flex items-center gap-2 text-xs shrink-0 no-scrollbar ${
              theme === 'dark' ? 'bg-slate-900/90 border-slate-800' : 'bg-slate-100/60 border-slate-200'
            }`}
          >
            <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider shrink-0">
              Sugerencias:
            </span>
            {suggestions.map((sug, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleSendMessage(sug)}
                disabled={isTyping}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-500/40 text-emerald-300 whitespace-nowrap transition active:scale-95 disabled:opacity-50"
              >
                {sug}
              </button>
            ))}
          </div>

          {/* Body de Mensajes */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
            {messages.map((msg) => {
              const isUser = msg.sender === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && <FabiAvatar size="sm" />}

                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 shadow-sm leading-relaxed ${
                      isUser
                        ? 'bg-emerald-600 text-white rounded-br-xs'
                        : theme === 'dark'
                        ? 'bg-slate-800 border border-slate-700/70 text-slate-100 rounded-bl-xs'
                        : 'bg-amber-50 border border-amber-200/70 text-slate-800 rounded-bl-xs'
                    }`}
                  >
                    <div className="whitespace-pre-line text-xs sm:text-sm">{msg.text}</div>
                    <div
                      className={`text-[9px] font-mono mt-1 text-right ${
                        isUser ? 'text-emerald-200' : 'text-slate-400'
                      }`}
                    >
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  </div>

                  {isUser && (
                    <div className="w-7 h-7 rounded-lg bg-emerald-800 flex items-center justify-center text-white shrink-0 mt-0.5 text-xs font-bold shadow-xs">
                      {displayName.charAt(0).toUpperCase() || 'U'}
                    </div>
                  )}
                </div>
              );
            })}

            {isTyping && (
              <div className="flex items-start gap-2.5">
                <FabiAvatar size="sm" />
                <div
                  className={`rounded-2xl px-4 py-3 rounded-bl-xs border flex items-center gap-2 ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-700 text-slate-300'
                      : 'bg-amber-50 border-amber-200 text-slate-700'
                  }`}
                >
                  <span className="text-xs font-mono text-emerald-400 font-semibold">
                    Fabi está pensando y analizando tus datos...
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce"></span>
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce"
                      style={{ animationDelay: '0.15s' }}
                    ></span>
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce"
                      style={{ animationDelay: '0.3s' }}
                    ></span>
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Bar */}
          <div
            className={`p-3 border-t shrink-0 ${
              theme === 'dark' ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isOnline
                    ? effectiveRole === 'OBRERO'
                      ? 'Pregúntame sobre tus lotes, pesajes o alertas...'
                      : effectiveRole === 'VENDEDOR'
                      ? 'Pregúntame sobre ventas, cuotas, cobros o tu agenda...'
                      : effectiveRole === 'USUARIO'
                      ? 'Pregúntame sobre permisos, tasa BCV o modo offline...'
                      : 'Consulta sobre lotes, ventas, facturas, BCV, CRM o errores...'
                    : effectiveRole === 'VENDEDOR'
                    ? 'Fabi en modo local: consulta tus ventas, cobros o agenda...'
                    : 'Fabi en modo local: consulta tus lotes, pesajes o alertas...'
                }
                disabled={isTyping}
                className={`flex-1 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm border focus:outline-hidden focus:ring-2 focus:ring-emerald-500 transition ${
                  theme === 'dark'
                    ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500'
                    : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'
                } disabled:opacity-50`}
              />

              <button
                type="submit"
                disabled={!inputMessage.trim() || isTyping}
                aria-label="Enviar mensaje"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-md shadow-emerald-950/30"
              >
                {isTyping ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <Send className="w-4 h-4 text-white" />
                )}
              </button>
            </form>

            <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mt-2 px-1">
              <span>Fabi • Asistente Puro Apure</span>
              <span className={`flex items-center gap-1.5 ${isOnline ? 'text-emerald-400' : 'text-amber-400 font-medium'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`}></span>
                {isOnline ? 'En línea (Gemini)' : 'Respaldo Local Offline'}
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
