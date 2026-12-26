/**
 * Puro Apure ERP — Tipos de Dominio del Módulo Ventas y Cobranza
 * Rol VENDEDOR (registro propio) + Seguimiento Consolidado CRM (ADMIN / SUPERADMIN)
 */

export type CondicionCliente = 'PRIMERA_VEZ' | 'RECURRENTE';
export type ModalidadVenta = 'CONTADO' | 'CREDITO' | 'CUOTAS';
export type EstadoCuotaCobro = 'PENDIENTE' | 'COBRADO_AL_DIA' | 'ATRASADO';
export type EstadoCobranzaVenta = 'PENDIENTE' | 'PARCIAL' | 'SALDADO' | 'ATRASADO';

export type MetodoCobroComercial =
  | 'TRANSFERENCIA'
  | 'PAGO_MOVIL'
  | 'EFECTIVO_USD'
  | 'EFECTIVO_VES'
  | 'ZELLE'
  | 'BINANCE_USDT'
  | 'INTERNACIONAL'
  | 'OTRO';

export const METODOS_COBRO_COMERCIAL: readonly { value: MetodoCobroComercial; label: string }[] = [
  { value: 'TRANSFERENCIA', label: 'Transferencia Bancaria' },
  { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
  { value: 'EFECTIVO_USD', label: 'Efectivo USD' },
  { value: 'EFECTIVO_VES', label: 'Efectivo Bs. (Equiv. USD)' },
  { value: 'ZELLE', label: 'Zelle' },
  { value: 'BINANCE_USDT', label: 'Binance / USDT' },
  { value: 'INTERNACIONAL', label: 'Transferencia Internacional' },
  { value: 'OTRO', label: 'Otro Medio' },
];

export type TipoActividadAgenda = 'VISITA' | 'LLAMADA';
export type EstadoActividadAgenda = 'PLANIFICADA' | 'REALIZADA' | 'REPROGRAMADA' | 'NO_LOCALIZADO';

/**
 * Directorio básico de clientes visible para VENDEDOR (SIN saldos, SIN cuentas por cobrar).
 * Se sincroniza 1:1 con dual_entities (CRM/BRM).
 */
export interface ClienteBasico {
  id: string;
  name: string;
  rifCedula: string;
  city?: string;
  phone?: string;
  source: 'DUAL_ENTITY' | 'VENDEDOR';
  createdByVendedorUid?: string;
  createdAt: string;
  updatedAt: string;
  pendingOfflineSync?: boolean;
}

export interface CuotaPlanPago {
  numero: number; // 0 = Inicial (si aplica), 1..N = Cuotas o pago único
  concepto: string;
  fechaPlanificada: string; // YYYY-MM-DD
  montoPlanificadoUSD: number;
  montoCobradoUSD: number;
  estado: EstadoCuotaCobro;
  fechaCobroReal?: string; // YYYY-MM-DD
  diasAtraso?: number;
}

export interface VentaComercial {
  id: string;
  // Metadatos automáticos inmutables para el vendedor
  vendedorUid: string;
  vendedorNombre: string;
  vendedorTelefono?: string;
  registradoEn: string; // ISO 8601 timestamp
  // Cliente y condición automática
  clienteId: string;
  clienteNombre: string;
  clienteRifCedula: string;
  condicionCliente: CondicionCliente;
  // Qué vendió (manual — catálogo oficial pendiente de confirmar)
  productoNombre: string;
  cantidad: number;
  unidad?: string;
  precioUnitarioUSD: number;
  montoTotalUSD: number;
  fechaVenta: string; // YYYY-MM-DD
  // Cómo lo vendió (campo obligatorio)
  modalidadVenta: ModalidadVenta;
  montoInicialUSD?: number;
  numeroCuotas?: number;
  fechaVencimiento?: string; // YYYY-MM-DD (para CREDITO)
  notas?: string;
  // Plan de pagos generado automáticamente y avance de cobranza
  planPagos: CuotaPlanPago[];
  montoCobradoUSD: number;
  saldoPendienteUSD: number;
  estadoCobranza: EstadoCobranzaVenta;
  ultimoCobroEn?: string;
  updatedAt?: string;
  pendingOfflineSync?: boolean;
}

export interface CobroComercial {
  id: string;
  ventaId: string;
  cuotaNumero?: number;
  vendedorUid: string;
  vendedorNombre: string;
  clienteId: string;
  clienteNombre: string;
  montoCobradoUSD: number;
  fechaPlanificada?: string; // YYYY-MM-DD
  fechaCobro: string; // YYYY-MM-DD
  horaCobro: string; // HH:mm
  registradoEn: string; // ISO 8601
  metodoPago: MetodoCobroComercial;
  referencia?: string;
  comprobanteUrl?: string;
  comprobanteNombre?: string;
  estadoPuntualidad: 'COBRADO_AL_DIA' | 'ATRASADO';
  diasAtraso: number;
  observaciones?: string;
  pendingOfflineSync?: boolean;
}

export interface AgendaCobranzaItem {
  id: string;
  vendedorUid: string;
  vendedorNombre: string;
  clienteId: string;
  clienteNombre: string;
  ventaId?: string;
  tipo: TipoActividadAgenda;
  fechaPlanificada: string; // YYYY-MM-DD
  horaPlanificada?: string; // HH:mm
  estado: EstadoActividadAgenda;
  resultado?: string;
  notas?: string;
  registradoEn: string; // ISO 8601
  updatedAt?: string;
  pendingOfflineSync?: boolean;
}

export interface ResumenEvolucionVendedor {
  vendedorUid: string;
  vendedorNombre: string;
  vendedorEmail?: string;
  vendedorTelefono: string;
  totalVentasCount: number;
  montoVendidoUSD: number;
  montoCobradoUSD: number;
  saldoPendienteUSD: number;
  porcentajeRecuperacion: number;
  clientesPrimeraVez: number;
  clientesRecurrentes: number;
  cobrosAlDia: number;
  cobrosAtrasados: number;
  cuotasPendientesVencidas: number;
  visitasPlanificadas: number;
  visitasRealizadas: number;
  llamadasPlanificadas: number;
  llamadasRealizadas: number;
  ultimaActividadEn?: string;
}
