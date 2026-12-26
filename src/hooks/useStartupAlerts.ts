import { useState, useEffect, useMemo, useCallback } from 'react';
import { InventoryItem } from '../types/inventory';
import {
  SupplyAlertConfig,
  PurchaseInvoice,
  StartupAlertDigest,
} from '../types/purchasing';
import { InventoryService } from '../services/inventoryService';
import { PurchasingService } from '../services/purchasingService';
import {
  buildStartupAlertDigest,
  canRoleAccessPayableAlerts,
  getTodayLocalDateString,
  shouldAutoOpenStartupAlertsModal,
} from '../services/supplyAlertService';

const SNOOZE_STORAGE_KEY = 'puro_apure_startup_alerts_snoozed_until';
const SESSION_SEEN_KEY_PREFIX = 'puro_apure_startup_alerts_seen_';

interface UseStartupAlertsOptions {
  userRole?: string;
  autoOpenOnStartup?: boolean;
}

export function useStartupAlerts({
  userRole = 'USUARIO',
  autoOpenOnStartup = true,
}: UseStartupAlertsOptions = {}) {
  const canViewPayables = canRoleAccessPayableAlerts(userRole);
  const canViewInventoryAlerts =
    userRole === 'SUPERADMIN' || userRole === 'ADMIN' || userRole === 'OBRERO';
  const isObrero = userRole === 'OBRERO';

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [configsMap, setConfigsMap] = useState<Map<string, SupplyAlertConfig>>(new Map());
  const [invoices, setInvoices] = useState<PurchaseInvoice[]>([]);
  const [inventorySynced, setInventorySynced] = useState<boolean>(!canViewInventoryAlerts);
  const [invoicesSynced, setInvoicesSynced] = useState<boolean>(!canViewPayables);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [hasEvaluatedInitial, setHasEvaluatedInitial] = useState<boolean>(false);

  // 1. Subscribe to inventory (ADMIN/SUPERADMIN/OBRERO) & purchase invoices (ADMIN/SUPERADMIN)
  // VENDEDOR y USUARIO no se suscriben a colecciones restringidas para evitar PERMISSION_DENIED.
  useEffect(() => {
    setInventorySynced(!canViewInventoryAlerts);
    setInvoicesSynced(!canViewPayables);

    if (!canViewInventoryAlerts) {
      setItems([]);
      setConfigsMap(new Map());
    }
    if (!canViewPayables) {
      setInvoices([]);
    }

    let unsubInv = () => {};
    let unsubConfigs = () => {};
    if (canViewInventoryAlerts) {
      unsubInv = InventoryService.subscribeInventory((invList) => {
        setItems(invList);
        setInventorySynced(true);
      });

      unsubConfigs = PurchasingService.subscribeSupplyAlertConfigs((cfgList) => {
        const map = new Map<string, SupplyAlertConfig>();
        cfgList.forEach((c) => map.set(c.inventoryItemId, c));
        setConfigsMap(map);
      });
    }

    // Solo ADMIN y SUPERADMIN se suscriben a purchase_invoices (OBRERO, VENDEDOR y USUARIO bloqueados)
    let unsubInvoices = () => {};
    if (canViewPayables) {
      unsubInvoices = PurchasingService.subscribePurchaseInvoices((invList) => {
        setInvoices(invList);
        setInvoicesSynced(true);
      });
    }

    return () => {
      unsubInv();
      unsubConfigs();
      unsubInvoices();
    };
  }, [canViewInventoryAlerts, canViewPayables]);

  // 2. Build live digest
  const digest: StartupAlertDigest = useMemo(() => {
    const todayStr = getTodayLocalDateString();
    const openInvoices = canViewPayables ? invoices : [];
    return buildStartupAlertDigest(items, configsMap, openInvoices, todayStr);
  }, [items, configsMap, invoices, canViewPayables]);

  // Total alert count according to role permissions
  const totalAlertCount = useMemo(() => {
    const insumoCount = digest.insumosCriticosRojos.length + digest.insumosAlertaAmarillos.length;
    if (!canViewPayables) return insumoCount;
    return (
      insumoCount +
      digest.facturasVencidasRojas.length +
      digest.facturasPorVencerAmarillas.length
    );
  }, [digest, canViewPayables]);

  const hasCriticalAlert = useMemo(() => {
    if (digest.insumosCriticosRojos.length > 0) return true;
    if (canViewPayables && digest.facturasVencidasRojas.length > 0) return true;
    return false;
  }, [digest, canViewPayables]);

  // 3. Auto-open logic on app launch (once per session, respecting 24h snooze)
  // No bloquea cuando items.length === 0: evalúa en cuanto se completa la sincronización inicial.
  useEffect(() => {
    const initialSyncSettled = inventorySynced && (!canViewPayables || invoicesSynced);
    if (!autoOpenOnStartup || hasEvaluatedInitial || !initialSyncSettled) return;

    const todayStr = getTodayLocalDateString();
    const sessionKey = `${SESSION_SEEN_KEY_PREFIX}${todayStr}`;

    let isSnoozed = false;
    try {
      const snoozedUntilStr = localStorage.getItem(SNOOZE_STORAGE_KEY);
      if (snoozedUntilStr) {
        const snoozedUntil = Number(snoozedUntilStr);
        if (!isNaN(snoozedUntil) && Date.now() < snoozedUntil) {
          isSnoozed = true;
        }
      }
    } catch (e) {
      console.warn('Could not read snooze localStorage:', e);
    }

    let alreadySeenToday = false;
    try {
      alreadySeenToday = Boolean(sessionStorage.getItem(sessionKey));
    } catch (e) {
      console.warn('Could not read sessionStorage:', e);
    }

    const decision = shouldAutoOpenStartupAlertsModal({
      autoOpenOnStartup,
      hasEvaluatedInitial,
      initialSyncSettled,
      totalAlertCount,
      isSnoozed,
      alreadySeenToday,
    });

    if (decision.shouldOpen) {
      setIsModalOpen(true);
      try {
        sessionStorage.setItem(sessionKey, 'true');
      } catch {
        // ignore
      }
    }

    if (decision.markEvaluated) {
      setHasEvaluatedInitial(true);
    }
  }, [
    autoOpenOnStartup,
    hasEvaluatedInitial,
    inventorySynced,
    invoicesSynced,
    canViewPayables,
    totalAlertCount,
  ]);

  const closeModal = useCallback(() => {
    setIsModalOpen(false);
  }, []);

  const openModal = useCallback(() => {
    setIsModalOpen(true);
  }, []);

  const snooze24h = useCallback(() => {
    try {
      const tomorrowTimestamp = Date.now() + 24 * 60 * 60 * 1000;
      localStorage.setItem(SNOOZE_STORAGE_KEY, String(tomorrowTimestamp));
    } catch (e) {
      console.warn('Could not write snooze to localStorage:', e);
    }
    setIsModalOpen(false);
  }, []);

  return {
    digest,
    isModalOpen,
    openModal,
    closeModal,
    snooze24h,
    totalAlertCount,
    hasCriticalAlert,
    isObrero,
  };
}
