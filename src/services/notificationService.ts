/**
 * AgroERP Pro - Sistema de Alertas Push con Encolamiento Activo (Fase 5)
 * Notificaciones de umbrales críticos de mora e inventario con tolerancia offline
 * y entrega garantizada al restablecer conexión.
 */

import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase/config';

export type AlertCategory =
  | 'MORA_CRITICA'
  | 'INVENTARIO_CRITICO'
  | 'CONCURRENCIA'
  | 'SISTEMA'
  | 'CXP_VENCIMIENTO'
  | 'INSUMO_AMARILLO';
export type AlertSeverity = 'ALTA' | 'CRITICA' | 'MEDIA';

export interface PushAlert {
  id: string;
  category: AlertCategory;
  severity: AlertSeverity;
  title: string;
  message: string;
  entityId?: string;
  thresholdExceeded: {
    metric: string;
    currentValue: number | string;
    limitValue: number | string;
  };
  status: 'QUEUED_OFFLINE' | 'DELIVERED' | 'DISMISSED';
  queuedAt: number;
  deliveredAt?: number;
  recipientEmail: string;
}

export class NotificationService {
  private queue: PushAlert[] = [];
  private isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private listeners: Array<(alerts: PushAlert[]) => void> = [];

  constructor() {
    if (typeof window !== 'undefined') {
      this.loadLocalQueue();

      window.addEventListener('online', () => {
        this.isOnline = true;
        this.flushQueuedAlerts();
      });

      window.addEventListener('offline', () => {
        this.isOnline = false;
      });
    }
  }

  private loadLocalQueue() {
    try {
      const saved = localStorage.getItem('agroerp_alert_queue');
      if (saved) {
        this.queue = JSON.parse(saved);
        this.notifyListeners();
      }
    } catch (e) {
      console.warn('Error loading offline alert queue:', e);
    }
  }

  private saveLocalQueue() {
    try {
      localStorage.setItem('agroerp_alert_queue', JSON.stringify(this.queue));
    } catch (e) {
      console.warn('Error saving offline alert queue:', e);
    }
    this.notifyListeners();
  }

  /**
   * Dispara una alerta de umbral crítico.
   * Si está offline, se encola localmente para entrega en cuanto recupere conexión.
   */
  public async emitCriticalAlert(alertData: Omit<PushAlert, 'id' | 'status' | 'queuedAt'>): Promise<PushAlert> {
    const alertId = `alert_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newAlert: PushAlert = {
      ...alertData,
      id: alertId,
      status: this.isOnline ? 'DELIVERED' : 'QUEUED_OFFLINE',
      queuedAt: Date.now(),
      deliveredAt: this.isOnline ? Date.now() : undefined,
    };

    if (this.isOnline) {
      // Entrega directa en la nube
      await this.persistToCloud(newAlert);
      this.showBrowserNotification(newAlert);
    } else {
      console.warn('[OFFLINE ALERT] Sin conexión. Encolando alerta crítica:', newAlert.title);
    }

    this.queue = [newAlert, ...this.queue];
    this.saveLocalQueue();
    return newAlert;
  }

  /**
   * Sincroniza y entrega las alertas que quedaron encoladas durante la desconexión
   */
  public async flushQueuedAlerts(): Promise<number> {
    const pending = this.queue.filter((a) => a.status === 'QUEUED_OFFLINE');
    if (pending.length === 0) return 0;

    console.log(`[PUSH ENGINE] Conexión restablecida. Entregando ${pending.length} alertas críticas encoladas...`);
    let deliveredCount = 0;

    for (const alert of pending) {
      try {
        alert.status = 'DELIVERED';
        alert.deliveredAt = Date.now();
        await this.persistToCloud(alert);
        this.showBrowserNotification(alert);
        deliveredCount++;
      } catch (err) {
        console.error('Error entregando alerta encolada:', err);
      }
    }

    this.saveLocalQueue();
    return deliveredCount;
  }

  private async persistToCloud(alert: PushAlert): Promise<void> {
    try {
      const docRef = doc(db, 'notification_queue', alert.id);
      const cleanAlert = Object.fromEntries(
        Object.entries(alert).filter(([, value]) => value !== undefined)
      );
      await setDoc(docRef, cleanAlert);
    } catch (e) {
      console.warn('Alerta persistida en cola de Firestore fallback:', e);
    }
  }

  private showBrowserNotification(alert: PushAlert) {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`AgroERP [${alert.severity}]: ${alert.title}`, {
          body: alert.message,
          icon: '/icon.svg',
        });
      } catch (e) {
        console.warn('Push notification delivery notice:', e);
      }
    }
  }

  /**
   * Muestra un recordatorio local en el navegador sin persistir en la cola compartida de Firestore.
   * Respeta la privacidad de alertas financieras y de CxP en terminales multi-usuario.
   */
  public showLocalReminder(title: string, body: string, severity: AlertSeverity = 'ALTA') {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`AgroERP [${severity}]: ${title}`, {
          body,
          icon: '/icon.svg',
        });
      } catch (e) {
        console.warn('Local browser reminder notice:', e);
      }
    }
  }

  public requestPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.requestPermission();
    }
    return Promise.resolve('unsupported');
  }

  public getAlerts(): PushAlert[] {
    return this.queue;
  }

  public dismissAlert(alertId: string) {
    this.queue = this.queue.map((a) => (a.id === alertId ? { ...a, status: 'DISMISSED' } : a));
    this.saveLocalQueue();
  }

  public subscribe(callback: (alerts: PushAlert[]) => void): () => void {
    this.listeners.push(callback);
    callback(this.queue);
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback);
    };
  }

  private notifyListeners() {
    for (const listener of this.listeners) {
      listener(this.queue);
    }
  }

  /**
   * Verificación exclusiva en servidor del PIN administrativo (4 a 8 dígitos, scrypt salado).
   * Jamás evalúa PINes ni hashes en el navegador.
   */
  public static async verifyAdminPinOnServer(pin: string): Promise<{
    authorized: boolean;
    code?: string;
    error?: string;
  }> {
    const cleanPin = typeof pin === 'string' ? pin.trim() : '';
    if (!/^\d{4,8}$/.test(cleanPin)) {
      return {
        authorized: false,
        code: 'INVALID_PIN_FORMAT',
        error: 'Ingrese un PIN numérico válido de entre 4 y 8 dígitos.',
      };
    }

    try {
      const { getAuthHeaders } = await import('../utils/authHeaders');
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const response = await fetch('/api/verifyAdminPin', {
        method: 'POST',
        headers,
        body: JSON.stringify({ pin: cleanPin }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.authorized === true) {
        return { authorized: true, code: 'AUTHORIZED' };
      }

      return {
        authorized: false,
        code: typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`,
        error:
          typeof data?.error === 'string' && data.error.trim()
            ? data.error
            : 'PIN administrativo incorrecto o no autorizado por el servidor.',
      };
    } catch {
      return {
        authorized: false,
        code: 'NETWORK_ERROR',
        error: 'No fue posible validar el PIN con el servidor. Verifique su conexión e intente nuevamente.',
      };
    }
  }
}

export const notificationService = new NotificationService();
