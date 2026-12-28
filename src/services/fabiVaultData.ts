/**
 * ============================================================================
 * PURO APURE ERP — VAULT CENTRAL DE CONOCIMIENTO ESTRUCTURADO: ASISTENTE FABI
 * ============================================================================
 * Fuente de verdad operativa para los 10 dominios reales de Puro Apure ERP.
 * Cada módulo documenta: propósito, flujos paso a paso, campos y significado,
 * errores frecuentes con causa probable y solución, reglas de negocio con
 * valores configurables (nunca inventados) y preguntas frecuentes por rol.
 * ============================================================================
 */

export type FabiRole = 'SUPERADMIN' | 'ADMIN' | 'VENDEDOR' | 'OBRERO' | 'USUARIO';

export type FabiVaultModuleId =
  | 'DASHBOARD'
  | 'INVENTARIOS'
  | 'VENTAS_COBRANZA'
  | 'MENSAJERIA'
  | 'FINANZAS'
  | 'COMPRAS_CXP'
  | 'CRM'
  | 'OCR'
  | 'ALERTAS'
  | 'RRHH'
  | 'GOBERNANZA'
  | 'OFFLINE';

export interface FabiVaultFlow {
  name: string;
  roles: readonly FabiRole[];
  steps: string[];
  nextAction: string;
}

export interface FabiVaultField {
  name: string;
  meaning: string;
  validation?: string;
}

export interface FabiVaultErrorGuide {
  id: string;
  symptom: string;
  keywords: string[];
  probableCause: string;
  solutionSteps: string[];
  nextAction: string;
}

export interface FabiVaultBusinessRule {
  name: string;
  detail: string;
  configurableValues: string;
}

export interface FabiVaultRoleFaq {
  question: string;
  roles: readonly FabiRole[];
  keywords: string[];
  directAnswer: string;
  steps: string[];
  nextAction: string;
}

export interface FabiVaultModuleDoc {
  id: FabiVaultModuleId;
  title: string;
  appModuleKeys: string[];
  allowedRoles: readonly FabiRole[];
  restrictedToAdmin: boolean;
  summary: string;
  keywords: string[];
  flows: FabiVaultFlow[];
  fields: FabiVaultField[];
  frequentErrors: FabiVaultErrorGuide[];
  businessRules: FabiVaultBusinessRule[];
  roleFaqs: FabiVaultRoleFaq[];
}

export const FABI_VAULT_VERSION = 'v3.2-vault-12-modulos-2026-12-28';

export const FABI_VAULT_MODULES: Record<FabiVaultModuleId, FabiVaultModuleDoc> = {
  // ==========================================================================
  // 1. DASHBOARD EJECUTIVO & ANALÍTICA FINANCIERA P&L
  // ==========================================================================
  DASHBOARD: {
    id: 'DASHBOARD',
    title: 'Panel Ejecutivo y Analítica Financiera (P&L)',
    appModuleKeys: ['PANEL_CONTROL', 'ANALITICA'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Consolida en tiempo real los ingresos, egresos operativos, margen EBITDA, valuación del inventario biológico vivo, balance general y rentabilidad histórica por camada o lote.',
    keywords: [
      'dashboard', 'panel ejecutivo', 'panel de control', 'ebitda', 'margen',
      'utilidad', 'rentabilidad', 'analitica', 'p&l', 'estado de resultados',
      'balance general', 'valuacion', 'inventario vivo', 'kpi', 'costo por kilo',
      'excel', 'exportar balance', 'lote historico', 'ganancia limpia',
    ],
    flows: [
      {
        name: 'Consultar rentabilidad EBITDA y Balance General',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre **"Panel Ejecutivo"** o **"Analítica Financiera"** en el menú lateral.',
          'Selecciona el período a evaluar (mes, trimestre, año o acumulado histórico).',
          'Revisa el bloque de **EBITDA** (ingresos operativos menos egresos operativos antes de intereses, impuestos y depreciación) y el **Costo Real por Kilo Producido ($/kg)**.',
          'Si deseas el respaldo gerencial, pulsa **"Exportar Reporte (PDF / Excel)"**.',
        ],
        nextAction: 'Verifica si el costo real por kilo está por debajo de tu precio facturable actual.',
      },
      {
        name: 'Auditar rentabilidad de un lote histórico cerrado',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Ingresa en **"Panel Ejecutivo"** o **"Analítica Financiera"**.',
          'Abre la sección de **Lotes Históricos (P&L por Camada/Parida)**.',
          'Selecciona el lote cerrado para inspeccionar mortalidad, ganancia de peso, costos de alimento/vacunas/nómina y utilidad neta.',
        ],
        nextAction: 'Compara el rendimiento real contra el ciclo anterior para ajustar compras de insumos.',
      },
    ],
    fields: [
      { name: 'Margen EBITDA (%)', meaning: 'Porcentaje de utilidad operativa pura sobre los ingresos del período antes de intereses, impuestos y depreciaciones.' },
      { name: 'Valuación Biológica Viva (USD)', meaning: 'Valor estimado de lotes avícolas y porcinos activos calculado con su peso y tarifa vigente.' },
      { name: 'Costo Real por Kilo ($/kg)', meaning: 'Total de costos de alimentación, sanidad, mano de obra y gastos asignados dividido entre los kilos netos producidos.' },
      { name: 'Saldo Bimonetario Consolidado', meaning: 'Resumen en USD y su equivalente en VES a la tasa oficial BCV vigente.' },
    ],
    frequentErrors: [
      {
        id: 'dash_ebitda_zero',
        symptom: 'El EBITDA o Balance General aparece en cero o incompleto',
        keywords: ['ebitda en cero', 'balance en cero', 'no muestra ingresos', 'sin datos en panel'],
        probableCause: 'No hay asientos contables o pagos conciliados en el rango de fechas filtrado, o el dispositivo aún tiene operaciones pendientes por sincronizar en la cola offline.',
        solutionSteps: [
          'Revisa el filtro de período en la cabecera de Analítica Financiera y amplíalo.',
          'Verifica en la barra superior si el indicador offline muestra operaciones pendientes por subir.',
          'Confirma en **Finanzas → Libro Contable** que existan movimientos registrados dentro del período.',
        ],
        nextAction: 'Comprueba el filtro de fechas y la barra de sincronización antes de exportar el balance.',
      },
      {
        id: 'dash_export_empty',
        symptom: 'El reporte exportado a Excel XML sale vacío o sin movimientos del mes',
        keywords: ['exportar vacio', 'excel vacio', 'reporte sin datos', 'error exportar excel'],
        probableCause: 'El período seleccionado en Analítica Financiera no tiene asientos registrados o se filtró una moneda/categoría sin movimientos.',
        solutionSteps: [
          'Verifica el rango de fechas activo en **"Analítica Financiera"**.',
          'Confirma que los pagos y ventas del mes ya fueron guardados y sincronizados.',
          'Pulsa nuevamente **"Exportar Reporte (PDF / Excel XML)"**.',
        ],
        nextAction: 'Amplía el filtro de fechas y repite la exportación.',
      },
    ],
    businessRules: [
      {
        name: 'Aritmética de centavos exacta (centsRound)',
        detail: 'Todos los totales de P&L, balance, márgenes y valuaciones usan redondeo exacto a dos decimales sin desvío IEEE 754.',
        configurableValues: 'Períodos de corte y tasas BCV de referencia según fecha del asiento.',
      },
      {
        name: 'Separación estricta de roles ejecutivos',
        detail: 'Los roles OBRERO y USUARIO no tienen acceso al Panel Ejecutivo ni a Analítica Financiera P&L.',
        configurableValues: 'Acceso controlado por ABAC en Firestore y redirección automática al panel operativo.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo interpretar el margen EBITDA en el Panel Ejecutivo?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['ebitda', 'margen operativo', 'rentabilidad'],
        directAnswer: 'El EBITDA te dice cuánta ganancia operativa pura está generando la granja antes de intereses bancarios, impuestos y depreciaciones.',
        steps: [
          'Entra en **"Panel Ejecutivo"** o **"Analítica Financiera"** en el menú lateral.',
          'Compara tus **Ingresos Operativos** contra tus **Egresos Operativos** (alimento, insumos, nómina y gastos de campo).',
          'Revisa el **Costo por Kilo ($/kg)** frente al precio de venta vigente para confirmar que tu margen cubre reposición de insumos.',
        ],
        nextAction: 'Si necesitas el soporte para gerencia, usa **"Exportar Reporte (PDF / Excel)"** en la misma vista.',
      },
      {
        question: '¿Cómo se valúa el inventario biológico vivo en Analítica?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['valua', 'valuacion', 'inventario vivo', 'biomasa'],
        directAnswer: 'El inventario biológico vivo se valúa tomando el peso real registrado de cada lote activo (peso vivo en aves y peso neto tras merma en cerdos) multiplicado por su tarifa facturable configurada.',
        steps: [
          'Abre **"Analítica Financiera"** en el menú lateral.',
          'Ubica la tarjeta de **Valuación de Inventario Vivo**.',
          'Verifica que los lotes activos tengan su último pesaje cargado en **"Inventarios & Granja"** para que el valor refleje la realidad del galpón.',
        ],
        nextAction: 'Actualiza los pesajes semanales pendientes en Inventarios para afinar la valuación.',
      },
      {
        question: '¿Cómo exportar reportes a Excel XML y PDF desde Analítica?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['exportar reportes', 'excel xml', 'descargar excel', 'exportar balance'],
        directAnswer: 'Puedes descargar el Balance General y Estado de Resultados en formato Excel XML o PDF directamente desde "Analítica Financiera".',
        steps: [
          'Entra en **"EBITDA & Export." (Analítica Financiera)** en el menú lateral.',
          'Selecciona el período que deseas respaldar (mes, trimestre, año o histórico).',
          'Pulsa **"Exportar a Excel XML"** o **"Descargar PDF"** para bajar el archivo listo para contabilidad.',
        ],
        nextAction: 'Abre el archivo descargado en Excel o LibreOffice para compartirlo con tu contador.',
      },
      {
        question: '¿Cómo audito la rentabilidad de un lote histórico cerrado?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['lote historico', 'lotes historicos', 'rentabilidad de un lote', 'camada cerrada'],
        directAnswer: 'Desde "Panel Ejecutivo" o "Analítica Financiera" entras a Lotes Históricos para ver el estado de resultados completo de cualquier camada o parida cerrada.',
        steps: [
          'Abre **"Panel Ejecutivo"** o **"Analítica Financiera"** en el menú lateral.',
          'Ingresa a la sección **Lotes Históricos (P&L por Camada/Parida)**.',
          'Selecciona el lote cerrado para auditar población inicial, mortalidad, peso neto vendible, costos de alimento/vacunas/nómina y utilidad neta real.',
        ],
        nextAction: 'Compara el rendimiento real del lote histórico contra tus lotes activos actuales.',
      },
    ],
  },

  // ==========================================================================
  // 2. INVENTARIO, ALMACÉN Y LOTES BIOLÓGICOS (AVÍCOLA / PORCINO)
  // ==========================================================================
  INVENTARIOS: {
    id: 'INVENTARIOS',
    title: 'Inventarios, Almacén y Lotes Biológicos (Aves y Cerdos)',
    appModuleKeys: ['INVENTARIOS'],
    allowedRoles: ['SUPERADMIN', 'ADMIN', 'OBRERO'],
    restrictedToAdmin: false,
    summary:
      'Gestiona el inventario de insumos (alimentos, vacunas, vitaminas), el ciclo de lotes avícolas y porcinos, los controles diarios de mortalidad/pesaje/consumo y la sala de beneficio.',
    keywords: [
      'inventario', 'granja', 'lote', 'lotes', 'ave', 'aves', 'pollo', 'pollos', 'avicola',
      'cerdo', 'cerdos', 'porcino', 'porcinos', 'cochino', 'cochinos', 'merma', 'peso',
      'pesaje', 'romana', 'balanza', 'bascula', 'control diario', 'mortalidad', 'bajas',
      'saco', 'sacos', 'alimento', 'comida', 'beneficio', 'matadero', 'canal', 'desposte',
      'curva de crecimiento', 'gdp', 'fcr', 'adquisicion externa', 'nacimiento interno',
      'registrar lote pasado', 'lote pasado', 'lotes pasados', 'historial y rentabilidad',
      'carga historica', 'historico libreta', 's/n-historico', 'cuenta aparte', 'monto del libro',
    ],
    flows: [
      {
        name: 'Registrar control diario y pesaje en corral o galpón',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'Entra a **"Inventarios & Granja"** en el menú lateral izquierdo.',
          'Elige la pestaña **"Aves"** o **"Cerdos"** según el lote.',
          'Pulsa **"+ Registrar Control Diario"** (o **"+ Registrar Pesaje"**).',
          'Selecciona el lote, anota las **bajas del día** (coloca `0` si no murió ninguno), los **sacos/kilos servidos** y el **peso promedio (kg)** medido en romana.',
          'Pulsa **"Guardar"**. Sin internet queda respaldado en el teléfono y sube solo al volver la señal.',
        ],
        nextAction: 'Revisa en la ficha del lote que la curva de crecimiento se actualizó con tu registro.',
      },
      {
        name: 'Crear un nuevo lote avícola o porcino',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'Ve a **"Inventarios & Granja"** y selecciona **"Aves"** o **"Cerdos"**.',
          'Pulsa **"+ Nuevo Lote"** (o **"+ Nuevo Grupo Porcino"**).',
          'Indica tipo de ingreso (**Nacimiento Interno** o **Adquisición Externa** con edad inicial en días), población inicial, corral/galpón y parámetros de precio/merma configurables.',
          'Pulsa **"Guardar Lote"** para iniciar el conteo de ciclo restante.',
        ],
        nextAction: 'Registra el primer control diario de consumo y estado sanitario del lote.',
      },
      {
        name: 'Registrar orden en Sala de Beneficio',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'En **"Inventarios & Granja"**, abre la pestaña **"Beneficio"**.',
          'Pulsa **"+ Nueva Orden de Beneficio"** y elige el lote a procesar.',
          'Carga los kilos vivos de entrada y los kilos netos de carne limpia en canal obtenidos.',
          'Guarda para calcular rendimiento en canal (%) y asignar a cava o despacho.',
        ],
        nextAction: 'Verifica el porcentaje de rendimiento en canal y descarga la ficha si corresponde.',
      },
      {
        name: 'Registrar Lote Pasado en Historial y Rentabilidad (Carga Histórica)',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Entra en **"Inventarios & Granja"** y abre la pestaña **"Historial y Rentabilidad"**.',
          'Pulsa **"Registrar Lote Pasado"** (habilitado para cuentas **ADMIN** y **SUPERADMIN** sin necesidad de PIN; el PIN es exclusivo para gobernanza sensible).',
          'Completa especie, fechas (marcando fechas estimadas si aplica), cantidades, costos y ventas; puedes dejar campos opcionales vacíos (como `notas`, raza o `cantidadSacosOKilosAlimento`) porque la corrección publicada el 28 dic 2026 guarda sin errores.',
          'Aplica los criterios oficiales de carga histórica: proveedor **HISTÓRICO LIBRETA** y factura **S/N-HISTORICO** en gastos sin factura, ceros declarados, cerdos marcados **CUENTA APARTE**, descripción libre consistente hasta catálogo oficial, saldos como cuentas por cobrar con cliente y fecha, y en fichas que no cuadran **el monto del libro manda**.',
        ],
        nextAction: 'Confirma el mensaje de guardado exitoso y revisa la rentabilidad consolidada del lote en Historial y Rentabilidad.',
      },
    ],
    fields: [
      { name: 'Tipo de Ingreso', meaning: 'Define si el lote nació en granja (NACIMIENTO_INTERNO) o llegó ya iniciado (ADQUISICION_EXTERNA con edad inicial).' },
      { name: 'Días en Ciclo / Ciclo Restante', meaning: 'Edad operativa del lote y días restantes frente al límite biológico (máx. 40 días en aves, máx. 150 días en cerdos).' },
      { name: 'Peso Bruto (kg) y Deducción de Merma (kg)', meaning: 'En aves no se descuenta merma; en cerdos se resta la merma configurable (0 a 35 kg; valor base 18 kg) para obtener peso neto facturable.', validation: 'En cerdos, peso bruto debe superar la merma.' },
      { name: 'Bajas / Mortalidad del Día', meaning: 'Cantidad de animales fallecidos en la jornada; obligatorio escribir 0 si no hubo bajas.', validation: 'Entero >= 0.' },
      { name: 'Sacos de Alimento y Precio por Saco', meaning: 'Consumo de alimento del lote; el precio por saco es configurable (valor base $40.00 USD si no se personaliza).' },
      { name: 'Campos opcionales en Registrar Lote Pasado', meaning: 'Notas, línea genética/raza y cantidad de sacos o kilos de alimento pueden quedar vacíos sin generar error al guardar (corrección del 28 dic 2026).' },
    ],
    frequentErrors: [
      {
        id: 'inv_cycle_limit',
        symptom: 'El sistema rechaza guardar el lote indicando que supera el ciclo permitido o ciclo restante',
        keywords: ['ciclo excedido', 'supera el ciclo', 'no me deja guardar lote', 'dias en granja', 'edad inicial'],
        probableCause: 'En aves el ciclo máximo es de 40 días y en cerdos de 150 días; en Adquisición Externa los días en granja no pueden superar (ciclo máximo - edad inicial).',
        solutionSteps: [
          'Verifica el campo **Tipo de Ingreso** (Nacimiento Interno vs Adquisición Externa).',
          'Comprueba que **Edad Inicial** sea menor a 40 días (aves) o menor a 150 días (cerdos).',
          'Ajusta los **Días en Granja** dentro del ciclo restante o cierra el lote si ya cumplió su ciclo para pasarlo a Beneficio.',
        ],
        nextAction: 'Corrige la edad o cierra el lote en la pestaña Beneficio si ya está listo para salida.',
      },
      {
        id: 'inv_merma_gt_weight',
        symptom: 'Error al calcular peso neto porcino: el peso bruto debe superar la merma',
        keywords: ['peso bruto', 'merma mayor', 'peso neto negativo', 'error merma'],
        probableCause: 'El peso bruto ingresado es menor o igual a la deducción de merma configurada (por defecto 18 kg; rango válido 0 a 35 kg).',
        solutionSteps: [
          'Confirma que el peso bruto esté expresado en kilogramos totales del animal o muestra correcta.',
          'Si son lechones o animales livianos, ajusta la **Deducción de Merma (kg)** dentro del rango válido (0 a 35 kg) acorde a su etapa.',
        ],
        nextAction: 'Vuelve a ingresar el peso bruto verificado en la romana y guarda el control.',
      },
      {
        id: 'inv_obrero_blocked_finance',
        symptom: 'Como obrero no puedo editar precios o eliminar un lote cerrado',
        keywords: ['no puedo borrar lote', 'no puedo cambiar precio', 'permiso denegado inventario'],
        probableCause: 'Por seguridad RBAC, el perfil OBRERO puede registrar existencias, pesajes, consumo y bajas en lotes activos, pero no modificar datos financieros ni editar lotes con estado FINALIZADO.',
        solutionSteps: [
          'Verifica si el lote ya figura como **FINALIZADO**.',
          'Si necesitas corregir un costo o reabrir un lote cerrado, solicítalo a un **ADMIN** o **SUPERADMIN**.',
        ],
        nextAction: 'Continúa registrando tus controles diarios en los lotes con estado activo.',
      },
    ],
    businessRules: [
      {
        name: 'Ciclo Avícola (Pollos de Engorde)',
        detail: 'Ciclo biológico de 35 a 40 días (máximo 40). Sin deducción de merma: facturación sobre peso vivo con redondeo exacto centsRound.',
        configurableValues: 'Precio facturable USD/kg configurable por lote (valor base de referencia: $4.00 USD/kg si no se especifica otro).',
      },
      {
        name: 'Ciclo Porcino (Ceba)',
        detail: 'Ciclo biológico máximo de 5 meses (150 días). Aplica merma de canal configurable y facturación sobre peso neto con centsRound.',
        configurableValues: 'Merma configurable de 0.00 a 35.00 kg (base 18.00 kg), precio neto configurable (base $6.00 USD/kg), sacos y precio por saco configurables (base 4 sacos × $40.00 USD).',
      },
      {
        name: 'Registrar Lote Pasado sin PIN y con campos opcionales vacíos (28 dic 2026)',
        detail: 'En Inventarios & Granja → Historial y Rentabilidad, Registrar Lote Pasado guarda camadas históricas con campos opcionales vacíos y con cuenta ADMIN sin PIN; el PIN es exclusivo para gobernanza sensible.',
        configurableValues: 'Permitido para ADMIN y SUPERADMIN en la colección lotes_historicos (corrección publicada el 28 dic 2026).',
      },
      {
        name: 'Convenciones Oficiales de Carga Histórica (28 dic 2026)',
        detail: 'Gastos sin factura: proveedor HISTÓRICO LIBRETA y factura S/N-HISTORICO; fechas estimadas marcadas; ceros declarados; cerdos marcados CUENTA APARTE; descripción libre consistente hasta catálogo oficial; saldos como cuentas por cobrar con cliente y fecha; en fichas que no cuadran, el monto del libro manda.',
        configurableValues: 'Reglas vigentes de trazabilidad contable histórica en Puro Apure ERP.',
      },
      {
        name: 'Control de stock concurrente',
        detail: 'Los descuentos y recepciones de almacén usan transacciones atómicas para evitar descuadres cuando dos operadores registran a la vez.',
        configurableValues: 'Stock siempre >= 0; alerta roja automática al llegar a 0 o bajo punto crítico.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo anoto un pesaje de cerdos o aves paso a paso?',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        keywords: ['anoto un pesaje', 'registro el peso', 'hacer el registro del peso', 'pesar cerdos', 'romana'],
        directAnswer: 'Lo registras en "Inventarios & Granja" usando el botón "+ Registrar Control Diario" sobre el lote activo.',
        steps: [
          'Abre **"Inventarios & Granja"** en el menú lateral y entra a **"Cerdos"** o **"Aves"**.',
          'Pulsa **"+ Registrar Control Diario"** (o **"+ Registrar Pesaje"**) y elige el lote.',
          'Escribe el **Peso Promedio (kg)** directo de la romana; en cerdos el sistema descuenta automáticamente la merma configurada (por defecto 18 kg, ajustable de 0 a 35 kg).',
          'Anota bajas del día (`0` si no hubo) y sacos servidos, y pulsa **"Guardar"**.',
        ],
        nextAction: 'Confirma en la tarjeta del lote que quedó registrada la fecha del pesaje de hoy.',
      },
      {
        question: '¿Cuál es la duración del ciclo de aves de engorde y cerdos?',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN', 'USUARIO'],
        keywords: ['ciclo de las aves', 'ciclo avicola', 'ciclo porcino', 'cuantos dias dura'],
        directAnswer: 'Las aves de engorde manejan un ciclo de 35 a 40 días (sin merma) y los cerdos de ceba hasta 150 días / 5 meses (con merma configurable).',
        steps: [
          'En **Aves**: ciclo máximo de 40 días; si ingresan por Adquisición Externa, el sistema calcula el ciclo restante (`40 - edad inicial`).',
          'En **Cerdos**: ciclo máximo de 150 días; en Adquisición Externa el ciclo restante es `150 - edad inicial`, aplicando merma configurable (base 18 kg) sobre el peso bruto.',
        ],
        nextAction: 'Abre la pestaña de la especie en **"Inventarios & Granja"** para ver el ciclo restante de tus lotes activos.',
      },
      {
        question: '¿Cómo funciona Registrar Lote Pasado en Historial y Rentabilidad?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['registrar lote pasado', 'lote pasado', 'historial y rentabilidad', 'campos vacios lote pasado', 'admin sin pin'],
        directAnswer: 'Registrar Lote Pasado (en Inventarios & Granja → Historial y Rentabilidad) ya guarda camadas históricas incluso con campos opcionales vacíos y con cuenta ADMIN sin necesidad de PIN (corrección publicada el 28 dic 2026).',
        steps: [
          'Entra a **"Inventarios & Granja"** y abre la pestaña **"Historial y Rentabilidad"**.',
          'Pulsa **"Registrar Lote Pasado"** con tu cuenta **ADMIN** o **SUPERADMIN** (no requiere PIN; el PIN es solo para gobernanza sensible).',
          'Completa los datos de la camada cerrada; los campos opcionales como notas o cantidad de sacos/kilos de alimento pueden quedar vacíos sin fallar.',
          'Pulsa guardar y espera la confirmación real en pantalla.',
        ],
        nextAction: 'Abre **"Historial y Rentabilidad"** y registra tu próxima camada pasada aplicando las convenciones de carga histórica.',
      },
      {
        question: '¿Cuáles son las reglas para la carga histórica (gastos sin factura, cerdos, saldos y fichas que no cuadran)?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['carga historica', 'historico libreta', 's/n-historico', 'cuenta aparte', 'monto del libro', 'gastos sin factura', 'fechas estimadas', 'ceros declarados', 'fichas que no cuadran'],
        directAnswer: 'La carga histórica sigue 7 reglas oficiales al 28 dic 2026 para mantener trazabilidad contable exacta sin inventar ni distorsionar el libro.',
        steps: [
          '**Gastos sin factura:** usa proveedor **HISTÓRICO LIBRETA** y factura **S/N-HISTORICO**.',
          '**Fechas estimadas:** déjalas siempre **marcadas** explícitamente como estimadas.',
          '**Ceros:** los **ceros van declarados** explícitamente (no omitidos).',
          '**Cerdos:** márcalos como **CUENTA APARTE**.',
          '**Descripción:** usa **descripción libre consistente** hasta contar con el catálogo oficial.',
          '**Saldos pendientes:** cárgalos como **cuentas por cobrar con cliente y fecha**.',
          '**Fichas que no cuadran:** **el monto del libro manda** como cifra oficial.',
        ],
        nextAction: 'Aplica estas 7 convenciones al cargar tus registros históricos en Historial y Rentabilidad, Compras o Ventas.',
      },
    ],
  },

  // ==========================================================================
  // 2B. VENTAS Y COBRANZA COMERCIAL (ROL VENDEDOR + SEGUIMIENTO ADMIN EN CRM)
  // ==========================================================================
  VENTAS_COBRANZA: {
    id: 'VENTAS_COBRANZA',
    title: 'Ventas y Cobranza Comercial',
    appModuleKeys: ['VENTAS_COBRANZA'],
    allowedRoles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR'],
    restrictedToAdmin: false,
    summary:
      'Registra ventas comerciales con detección automática de cliente de primera vez o recurrente, generación automática del plan de pagos (contado, crédito o cuotas), registro de cobros con comprobante opcional, cálculo automático de atrasos y agenda de visitas y llamadas con soporte offline.',
    keywords: [
      'ventas', 'venta', 'cobranza', 'cobro', 'cobros', 'vendedor', 'cliente primera vez',
      'cliente recurrente', 'cuota', 'cuotas', 'plan de pagos', 'contado', 'credito',
      'agenda de cobranza', 'visita planificada', 'llamada planificada', 'comprobante',
      'atrasado', 'cobrado al dia', 'saldo pendiente', 'cartera comercial',
    ],
    flows: [
      {
        name: 'Registrar una venta comercial con plan de pagos automático',
        roles: ['VENDEDOR', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre **"Ventas y Cobranza"** en el menú lateral y entra a la pestaña **"Registrar Venta"**.',
          'Busca al cliente en el directorio básico (nombre y RIF/cédula, sin saldos) o registra un cliente nuevo; el sistema marca automáticamente **Primera Vez** o **Recurrente**.',
          'Ingresa el producto y precio unitario en USD manualmente (la lista oficial de precios está **pendiente de confirmar**), cantidad y fecha de venta.',
          'Elige la modalidad obligatoria (**De Contado**, **A Crédito** con fecha de vencimiento, o **Por Cuotas** con inicial opcional y número de cuotas); el plan de pagos se genera automáticamente.',
          'Pulsa **"Guardar Venta"**: quedan grabados automáticamente vendedor, fecha/hora y condiciones sin edición posterior.',
        ],
        nextAction: 'Verifica el plan de cuotas generado en la pestaña **"Mis Ventas y Cobros"**.',
      },
      {
        name: 'Registrar un cobro y adjuntar comprobante opcional',
        roles: ['VENDEDOR', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'En **"Ventas y Cobranza" → "Mis Ventas y Cobros"**, ubica la venta pendiente y pulsa **"Registrar Cobro"**.',
          'Selecciona la cuota o pago correspondiente, ingresa el monto cobrado en USD, fecha/hora y el medio de cobro del ERP.',
          'Opcionalmente añade el número de referencia y carga la foto o PDF del comprobante (máx. 5 MB).',
          'Guarda el cobro: el sistema calcula automáticamente si quedó **Cobrado al día** o **Atrasado** comparando la fecha real contra la fecha planificada.',
        ],
        nextAction: 'Revisa el saldo pendiente actualizado o programa el próximo seguimiento en **"Agenda de Cobranza"**.',
      },
      {
        name: 'Planificar y registrar visitas o llamadas de cobranza',
        roles: ['VENDEDOR', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre la pestaña **"Agenda de Cobranza"** dentro de **"Ventas y Cobranza"**.',
          'Elige **Visita Planificada** o **Llamada Planificada**, selecciona cliente, fecha y resultado esperado.',
          'Cuando realices la gestión, actualiza el estado y resultado real; funciona incluso sin internet y sincroniza sin duplicados al volver la señal.',
        ],
        nextAction: 'Mantén al día tus visitas y llamadas para que la administración vea tu evolución en CRM.',
      },
    ],
    fields: [
      { name: 'Condición del Cliente', meaning: 'Detectada automáticamente por el sistema: PRIMERA_VEZ (cliente nuevo) o RECURRENTE (ya registrado en la plataforma o con ventas previas).' },
      { name: 'Producto y Precio Unitario (USD)', meaning: 'Carga manual por el vendedor (catálogo oficial de productos y precios pendiente de confirmar).' },
      { name: 'Modalidad de Venta', meaning: 'Campo obligatorio: CONTADO, CREDITO (con fecha de vencimiento) o CUOTAS (con número de cuotas, fechas y monto inicial opcional).' },
      { name: 'Estado del Pago Planificado', meaning: 'PENDIENTE, COBRADO_AL_DIA o ATRASADO (calculado automáticamente comparando fecha real de cobro vs. fecha planificada).' },
      { name: 'Comprobante y Referencia', meaning: 'Referencia bancaria opcional y archivo adjunto opcional (imagen o PDF hasta 5 MB).' },
    ],
    frequentErrors: [
      {
        id: 'ventas_immutable_fields',
        symptom: 'No puedo editar el producto, precio o fecha de una venta ya guardada',
        keywords: ['no puedo editar venta', 'editar venta', 'modificar venta', 'campos bloqueados venta'],
        probableCause: 'Por trazabilidad comercial y reglas de Firestore, los datos base de la venta (vendedor, fecha/hora, cliente, condición, qué vendió y cómo lo vendió) no son editables por el vendedor una vez guardados.',
        solutionSteps: [
          'Verifica el detalle exacto en el modal de trazabilidad de la venta.',
          'Si cometiste un error de carga, comunícalo a un **ADMIN** o **SUPERADMIN** para su revisión desde el módulo **CRM → Seguimiento Ventas y Cobranza**.',
        ],
        nextAction: 'Registra únicamente los cobros y gestiones de agenda correspondientes sobre esa venta.',
      },
      {
        id: 'ventas_offline_sync',
        symptom: 'Registré una venta o cobro sin internet y quiero confirmar si se duplicará al volver la red',
        keywords: ['venta sin internet', 'cobro sin internet', 'venta duplicada', 'offline ventas'],
        probableCause: 'El módulo usa identificadores deterministas y cola local offline (IndexedDB) para evitar duplicados al reconectar.',
        solutionSteps: [
          'Comprueba la etiqueta de **pendiente de sincronizar** en tu vista de Ventas y Cobranza.',
          'Al recuperar señal, espera unos segundos o pulsa **"Sincronizar ahora"** para confirmar que subió sin duplicarse.',
        ],
        nextAction: 'No borres los datos del navegador mientras tengas ventas o cobros pendientes por subir.',
      },
    ],
    businessRules: [
      {
        name: 'Aislamiento estricto por vendedor',
        detail: 'Cada VENDEDOR solo ve y gestiona sus propias ventas, sus propios cobros y su propia agenda; nunca ve ventas de otros vendedores ni datos financieros de la empresa.',
        configurableValues: 'Impuesto por Firestore Rules, Storage Rules y filtros de interfaz.',
      },
      {
        name: 'Catálogo de productos y precios',
        detail: 'La entrada de producto y precio unitario es manual hasta confirmar la lista oficial de precios.',
        configurableValues: 'Lista oficial de productos y precios: pendiente de confirmar.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo registro una venta por cuotas o a crédito?',
        roles: ['VENDEDOR', 'ADMIN', 'SUPERADMIN'],
        keywords: ['venta por cuotas', 'venta a credito', 'plan de pagos', 'como registro una venta'],
        directAnswer: 'Desde "Ventas y Cobranza" → "Registrar Venta", eliges cliente, producto, precio manual y la modalidad (Contado, Crédito o Cuotas) y el sistema arma el plan de pagos automáticamente.',
        steps: [
          'Selecciona el cliente del directorio básico o crea uno nuevo (el sistema marca **Primera Vez** o **Recurrente** solo).',
          'Anota producto, cantidad y precio unitario en USD.',
          'Marca **Por Cuotas** (indicando cuántas cuotas, fechas e inicial si hubo) o **A Crédito** (indicando fecha de vencimiento) y guarda.',
        ],
        nextAction: 'Abre **"Mis Ventas y Cobros"** para verificar las fechas del plan de pagos generado.',
      },
      {
        question: '¿Cómo calcula el sistema si un cobro está al día o atrasado?',
        roles: ['VENDEDOR', 'ADMIN', 'SUPERADMIN'],
        keywords: ['atrasado', 'cobrado al dia', 'como calcula el atraso', 'dias de atraso'],
        directAnswer: 'El sistema compara automáticamente la fecha planificada de cada cuota contra la fecha real del cobro (o la fecha de hoy si sigue pendiente).',
        steps: [
          'Si el cobro se registra en o antes de la fecha planificada, queda marcado **Cobrado al día** (0 días de atraso).',
          'Si se cobra después de la fecha planificada o la fecha ya venció sin cobro total, el sistema lo marca **Atrasado** e indica los días exactos de atraso.',
        ],
        nextAction: 'Registra cada cobro apenas lo recibas para mantener tu indicador de cobros al día exacto.',
      },
    ],
  },

  // ==========================================================================
  // 2C. MENSAJERÍA INTERNA DEL EQUIPO (CHAT GRUPAL Y PRIVADOS INMUTABLES)
  // ==========================================================================
  MENSAJERIA: {
    id: 'MENSAJERIA',
    title: 'Mensajería Interna (Chat Grupal y Privados)',
    appModuleKeys: ['MENSAJERIA', 'CHAT_INTERNO'],
    allowedRoles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
    restrictedToAdmin: false,
    summary:
      'Canal interno en tiempo real con Chat Grupal General para todos y chats privados 1:1, mensajes inmutables con autor y fecha/hora, límite de 500 mensajes por chat con rotación automática, menciones @Fabi bajo demanda y solo mensajes de texto sin adjuntos (proyecto sin plan Blaze).',
    keywords: [
      'mensajeria', 'mensajeria interna', 'chat interno', 'chat grupal', 'chat privado',
      'mensajes privados', 'menciones', 'mencion', '@fabi', '500 mensajes', 'inmutable',
      'borrar mensaje', 'editar mensaje', 'adjuntos chat', 'plan blaze', 'blaze', 'equipo',
    ],
    flows: [
      {
        name: 'Escribir en el Chat Grupal General o iniciar un chat privado 1:1',
        roles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
        steps: [
          'Abre **"Mensajería Interna"** en el menú lateral izquierdo.',
          'Elige **"Chat Grupal General"** (todos los usuarios entran, escriben y leen) o inicia un **chat privado 1:1** con otro integrante del equipo.',
          'Escribe tu mensaje de texto (actualmente solo texto sin archivos adjuntos porque el proyecto no tiene plan Blaze). Puedes usar `@usuario`, `@Fabi` (solo responde bajo mención) o enlazar un registro concreto (`#LOTE`, `#VENTA`, `#COBRO`, `#COMPRA`).',
          'Envía el mensaje: queda guardado con tu usuario registrado, fecha y hora exacta, sin posibilidad de editar ni borrar.',
        ],
        nextAction: 'Si necesitas corregir algo que escribiste, envía un mensaje nuevo aclaratorio para mantener la trazabilidad intacta.',
      },
    ],
    fields: [
      { name: 'Chat Grupal General y Privados 1:1', meaning: 'El grupal es visible para todos los usuarios; los privados son visibles solo entre sus dos participantes (únicamente SUPERADMIN puede auditar privados ajenos en modo solo lectura).' },
      { name: 'Inmutabilidad y Trazabilidad', meaning: 'Ningún mensaje se puede editar ni borrar; cada mensaje registra autor autenticado, rol y fecha/hora exacta.' },
      { name: 'Tope de 500 mensajes por chat', meaning: 'El chat grupal y cada chat privado conservan hasta 500 mensajes por separado; al superar 500 se rota automáticamente el mensaje más antiguo.' },
      { name: 'Adjuntos (Estado Actual)', meaning: 'Actualmente solo se permiten mensajes de texto sin adjuntos porque el proyecto Firebase no tiene plan Blaze activo.' },
    ],
    frequentErrors: [
      {
        id: 'chat_no_attachments_blaze',
        symptom: 'No puedo subir archivos o adjuntos en Mensajería Interna',
        keywords: ['adjunto chat', 'subir archivo chat', 'no puedo adjuntar', 'plan blaze', 'storage chat'],
        probableCause: 'Actualmente el chat interno funciona únicamente con mensajes de texto sin adjuntos porque el proyecto Firebase no cuenta con plan Blaze (Storage no activo en producción).',
        solutionSteps: [
          'Envía la información por texto en el hilo indicando el código del registro o usando el enlace directo (`#LOTE`, `#VENTA`, `#COBRO` o `#COMPRA`).',
          'Cuando se active el plan Blaze en Firebase se podrán habilitar los adjuntos permitidos.',
        ],
        nextAction: 'Deja la trazabilidad escrita directamente en el chat enlazando el registro correspondiente.',
      },
      {
        id: 'chat_cannot_edit_delete',
        symptom: 'No aparece botón para editar o borrar un mensaje del chat interno',
        keywords: ['borrar mensaje', 'eliminar mensaje', 'editar mensaje', 'corregir mensaje chat'],
        probableCause: 'Por política de trazabilidad y auditoría, todos los mensajes del chat interno (grupal y privados) son estrictamente inmutables.',
        solutionSteps: [
          'No es posible borrar ni editar mensajes ya enviados.',
          'Envía un mensaje nuevo indicando la corrección o aclaratoria para que quede registrado con fecha y hora.',
        ],
        nextAction: 'Publica un mensaje nuevo con la aclaratoria en el mismo hilo.',
      },
    ],
    businessRules: [
      {
        name: 'Chat grupal, privados e inmutabilidad total',
        detail: 'Todos los usuarios participan en el Chat Grupal General y pueden abrir privados 1:1; ningún mensaje se borra ni se edita y todos muestran autor y fecha/hora.',
        configurableValues: 'Solo SUPERADMIN puede auditar chats privados ajenos.',
      },
      {
        name: 'Tope 500, @Fabi bajo mención y sin adjuntos por falta de Blaze',
        detail: 'Cada chat guarda hasta 500 mensajes con rotación automática del más antiguo; @Fabi interviene solo si la mencionan explícitamente; actualmente opera solo con mensajes de texto sin adjuntos porque no hay plan Blaze.',
        configurableValues: 'Incluye avisos al iniciar sesión por menciones/mensajes pendientes y cola offline sin duplicados.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo funciona el chat interno (Mensajería Interna) y permite adjuntos?',
        roles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
        keywords: ['chat interno', 'mensajeria interna', 'permite adjuntos', 'como funciona el chat', 'blaze', '500 mensajes'],
        directAnswer: 'Sí existe Mensajería Interna: tiene Chat Grupal General para todos y chats privados 1:1 con mensajes inmutables (autor y fecha/hora), límite de 500 mensajes por chat, @Fabi solo bajo mención, y actualmente solo mensajes de texto sin adjuntos porque no hay plan Blaze.',
        steps: [
          'Entra a **"Mensajería Interna"** en el menú lateral para usar el **Chat Grupal General** o un **chat privado 1:1**.',
          'Los mensajes no se pueden editar ni borrar (correcciones como mensajes nuevos) y cada chat conserva hasta **500 mensajes** con rotación automática del más antiguo.',
          'Menciona **@Fabi** solo cuando quieras mi apoyo en el hilo; los adjuntos no están activos hoy porque el proyecto no tiene plan **Blaze**.',
          'Solo **SUPERADMIN** puede auditar privados ajenos; si escribes sin internet, queda en cola y se envía sin duplicados al volver la señal.',
        ],
        nextAction: 'Abre **"Mensajería Interna"** en el menú lateral para escribir en el Chat Grupal o iniciar un privado.',
      },
      {
        question: '¿Cuándo participa Fabi en el chat interno?',
        roles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
        keywords: ['fabi en el chat', 'mencionar a fabi', '@fabi', 'participa fabi'],
        directAnswer: 'En Mensajería Interna solo participo cuando alguien me menciona explícitamente con @Fabi dentro del mensaje, para responder sin interrumpir ni reemplazar la conversación humana.',
        steps: [
          'Escribe `@Fabi` seguido de tu pregunta o duda en el Chat Grupal o en un privado.',
          'Si quieres hablar de un dato exacto, enlaza también el registro con `#LOTE`, `#VENTA`, `#COBRO` o `#COMPRA`.',
        ],
        nextAction: 'Mencióname con `@Fabi` únicamente cuando necesites apoyo puntual dentro del hilo.',
      },
    ],
  },

  // ==========================================================================
  // 3. LIBRO FINANCIERO BIMONETARIO, TASA BCV Y CRUCE DUAL
  // ==========================================================================
  FINANZAS: {
    id: 'FINANZAS',
    title: 'Libro Financiero Bimonetario, Tasa BCV y Cruce Dual (CRM/VRM)',
    appModuleKeys: ['FINANZAS'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Administra el libro contable bimonetario (USD y VES), facturación, sincronización oficial con la tasa BCV, cálculo del Delta de Devaluación (Mark-to-Market) y compensación bilateral de cuentas (Cruce Dual).',
    keywords: [
      'finanzas', 'libro contable', 'asiento', 'bcv', 'tasa', 'bolivares', 'dolares',
      'bimonetario', 'ves', 'delta', 'devaluacion', 'mark to market', 'mark-to-market',
      'mtm', 'cruce', 'cruce dual', 'contraparte', 'vrm', 'compensar', 'neteo',
      'facturacion', 'proforma', 'conciliacion', 'banco', 'pago movil', 'binance', 'usdt', 'gasto operativo',
    ],
    flows: [
      {
        name: 'Registrar un asiento contable, cobro o pago bimonetario',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Entra al módulo **"Finanzas"** y abre la pestaña **"Libro Contable"**.',
          'Pulsa **"+ Nuevo Asiento Contable"**.',
          'Elige la cuenta o método (Efectivo Divisas, Banco Nacional VES, Pago Móvil, Zelle o Binance USDT) e ingresa el monto.',
          'Verifica la **Tasa Oficial BCV** aplicada para el contravalor y pulsa **"Guardar Asiento"**.',
        ],
        nextAction: 'Verifica en la lista de movimientos que el contravalor USD/VES quedó conciliado.',
      },
      {
        name: 'Ejecutar un Cruce Dual de Cuentas (Cliente + Proveedor)',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Ve a **"Finanzas"** → pestaña **"Cruce Dual"** (Entidades Duales).',
          'Selecciona la contraparte para revisar su saldo a favor nuestro vs. saldo a favor de la entidad.',
          'Pulsa **"Realizar Cruce de Cuentas"** para compensar deudas mutuas sin mover bancos y descarga el **Estado de Cuenta Dual (PDF)** si lo necesitas.',
        ],
        nextAction: 'Revisa el saldo neto bilateral restante tras el cruce.',
      },
    ],
    fields: [
      { name: 'Tasa BCV (VES/USD)', meaning: 'Tipo de cambio oficial del Banco Central de Venezuela sincronizado automáticamente (cron 17:00) o manual por fecha.' },
      { name: 'Delta de Devaluación (MtM)', meaning: 'Diferencia cambiaria entre la tasa BCV congelada al emitir una factura y la tasa oficial vigente al cobrar o revaluar.' },
      { name: 'Saldo Neto Bilateral', meaning: 'Diferencia entre cuentas por cobrar y cuentas por pagar con una misma contraparte en Cruce Dual.' },
    ],
    frequentErrors: [
      {
        id: 'fin_bcv_stale',
        symptom: 'La tasa BCV aparece desactualizada o falla al sincronizar',
        keywords: ['tasa bcv no actualiza', 'error bcv', 'tasa vieja', 'sincronizar bcv'],
        probableCause: 'El portal oficial del BCV puede estar intermitente o el dispositivo está sin conexión a internet.',
        solutionSteps: [
          'Pulsa el botón de sincronización BCV en la cabecera de **Finanzas** para forzar la lectura en vivo (`/api/fetchBCVRate`).',
          'Si el portal BCV no responde, conserva la última tasa oficial guardada o registra la tasa oficial publicada con su fuente en el panel de tasas (solo ADMIN/SUPERADMIN).',
        ],
        nextAction: 'Confirma que la fecha de la tasa BCV coincida con la jornada antes de emitir facturas.',
      },
      {
        id: 'fin_cruce_unavailable',
        symptom: 'No aparece una empresa disponible para Cruce Dual de Cuentas',
        keywords: ['no aparece en cruce dual', 'no puedo hacer cruce', 'error cruce cuentas'],
        probableCause: 'La entidad registrada solo tiene marcado un rol (únicamente CLIENTE o únicamente PROVEEDOR) o no posee saldos pendientes en ambas vías.',
        solutionSteps: [
          'Entra a **"Finanzas" → "Cruce Dual"** y abre la ficha de la contraparte.',
          'Marca ambos roles (**CLIENTE** y **PROVEEDOR**) para habilitar la compensación bilateral.',
          'Verifica que tenga facturas abiertas por cobrar y por pagar antes de ejecutar el cruce.',
        ],
        nextAction: 'Actualiza los roles de la entidad dual y vuelve a pulsar **"Realizar Cruce de Cuentas"**.',
      },
    ],
    businessRules: [
      {
        name: 'Precisión bimonetaria sin errores IEEE 754',
        detail: 'Toda conversión USD ↔ VES y todo cálculo de Delta Mark-to-Market usa centsRound a 2 decimales exactos.',
        configurableValues: 'Tasa BCV vigente por fecha y cuentas bancarias/divisas habilitadas.',
      },
      {
        name: 'Exclusividad administrativa',
        detail: 'El libro contable, gastos operativos, facturación y cruce dual son exclusivos de ADMIN y SUPERADMIN.',
        configurableValues: 'Protegidos en Firestore (`payments`, `invoices`, `gastos_operativos`) y en el asistente.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo funciona la tasa oficial BCV en Puro Apure ERP?',
        roles: ['ADMIN', 'SUPERADMIN', 'OBRERO', 'USUARIO'],
        keywords: ['tasa oficial bcv', 'como funciona la tasa bcv', 'bimonetario'],
        directAnswer: 'El sistema sincroniza automáticamente la tasa oficial del BCV y la usa para convertir y auditar operaciones entre Dólares (USD) y Bolívares (VES).',
        steps: [
          'El servidor consulta el tipo de cambio oficial del BCV y lo distribuye en tiempo real.',
          'Cada operación financiera congela la tasa BCV de su fecha para calcular el contravalor exacto con redondeo de centavos.',
          'Si eres administrador, puedes forzar actualización o consultar el historial en **"Finanzas"**.',
        ],
        nextAction: 'Revisa el indicador de tasa BCV activa en la parte superior antes de registrar tu próxima operación.',
      },
      {
        question: '¿Qué es el Delta de Devaluación (Mark-to-Market)?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['delta de devaluacion', 'mark to market', 'mtm', 'diferencia cambiaria'],
        directAnswer: 'El Delta de Devaluación mide la ganancia o pérdida cambiaria real comparando la tasa BCV original de una operación contra la tasa BCV actual.',
        steps: [
          'Entra a **"Finanzas"** → pestaña **"Mark-to-Market"**.',
          'Revisa las operaciones abiertas en VES valoradas a tasa histórica vs. tasa vigente.',
          'Usa el porcentaje de variación para priorizar cobranzas o compras de reposición.',
        ],
        nextAction: 'Revisa las partidas con mayor delta negativo para agilizar su liquidación.',
      },
      {
        question: '¿Qué métodos de pago soporta el Libro Contable Bimonetario?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['metodos de pago', 'libro contable', 'efectivo divisas', 'pago movil', 'binance'],
        directAnswer: 'El Libro Contable soporta Efectivo Divisas (USD), Bancos Nacionales en Bolívares (Transferencia y Pago Móvil), Zelle/Internacional, Binance USDT, Cruce de Cuentas y Retenciones.',
        steps: [
          'Abre **"Finanzas BCV" → pestaña "Libro Contable"** y pulsa **"+ Nuevo Asiento Contable"**.',
          'Elige el método de pago real (Efectivo Divisas, Transferencia VES, Pago Móvil, Binance USDT, Zelle o Cruce de Cuentas).',
          'Indica el monto y valida la **Tasa Oficial BCV** para guardar el contravalor exacto en USD y VES.',
        ],
        nextAction: 'Selecciona el método de pago correspondiente al comprobante antes de guardar el asiento.',
      },
    ],
  },

  // ==========================================================================
  // 4. COMPRAS, PROVEEDORES, DÍAS CALLE Y CUENTAS POR PAGAR (CxP)
  // ==========================================================================
  COMPRAS_CXP: {
    id: 'COMPRAS_CXP',
    title: 'Compras, Proveedores, Días Calle y Cuentas por Pagar (CxP)',
    appModuleKeys: ['COMPRAS_CXP', 'FINANZAS'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Controla facturas de compra a proveedores (contado o crédito), plazos de Días Calle, días de gracia, proyección de mora, abonos parciales e ingreso automático de insumos al almacén.',
    keywords: [
      'compra', 'compras', 'cxp', 'cuenta por pagar', 'cuentas por pagar', 'proveedor',
      'proveedores', 'dias calle', 'dias de credito', 'credito', 'gracia', 'mora',
      'factura de compra', 'abonar factura', 'vencimiento', 'factura vencida', 'por vencer',
    ],
    flows: [
      {
        name: 'Registrar una factura de compra a crédito con Días Calle',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Entra en **"Finanzas"** y abre la pestaña **"Compras & CxP"**.',
          'Pulsa **"+ Registrar Factura de Compra"**.',
          'Selecciona o crea el proveedor (con RIF), ingresa número de factura, fecha de emisión y los **Días Calle** (plazo de crédito acordado).',
          'Carga los insumos recibidos con cantidad y costo unitario, y pulsa **"Guardar Factura"**.',
        ],
        nextAction: 'Comprueba que el stock se sumó en **Inventarios & Granja** y que la fecha de vencimiento apareció en el semáforo CxP.',
      },
      {
        name: 'Registrar un abono o pago total de factura a proveedor',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'En **"Finanzas" → "Compras & CxP"**, ubica la factura pendiente o vencida.',
          'Pulsa **"Abonar / Pagar Factura"**, indica monto, moneda (USD/VES) y método de pago.',
          'Confirma el pago para descontar el saldo pendiente y generar el asiento automático.',
        ],
        nextAction: 'Verifica que el saldo pendiente y el semáforo de vencimiento se actualizaron.',
      },
    ],
    fields: [
      { name: 'Días Calle', meaning: 'Días de crédito concedidos por el proveedor desde la emisión hasta la fecha de vencimiento.' },
      { name: 'Días de Gracia', meaning: 'Margen adicional posterior al vencimiento antes de aplicar intereses de mora.' },
      { name: 'Tasa y Periodicidad de Mora', meaning: 'Porcentaje de recargo por atraso (DIARIA, SEMANAL, MENSUAL o UNICA) más penalización fija opcional.' },
      { name: 'Estado de Vencimiento', meaning: 'AL_DIA (verde), POR_VENCER / VENCE_HOY (amarillo), EN_GRACIA o VENCIDA (rojo).' },
    ],
    frequentErrors: [
      {
        id: 'cxp_mora_unexpected',
        symptom: 'La mora proyectada aparece en cero aunque la factura ya venció',
        keywords: ['mora en cero', 'no calcula mora', 'no suma mora'],
        probableCause: 'La factura aún está dentro de sus **Días de Gracia** o las condiciones del proveedor tienen `aplicaMora` desactivado.',
        solutionSteps: [
          'Abre el detalle de la factura en **"Finanzas" → "Compras & CxP"**.',
          'Revisa los campos **Días de Gracia** y **Aplica Mora** en las condiciones del proveedor.',
          'Actualiza las condiciones si pactaste recargo por mora con ese proveedor.',
        ],
        nextAction: 'Confirma si el proveedor otorgó días de gracia antes de ajustar la mora.',
      },
      {
        id: 'cxp_not_overdue_yet',
        symptom: 'Una factura no aparece vencida aunque ya pasó su fecha de vencimiento',
        keywords: ['no aparece vencida', 'paso su fecha', 'factura no sale vencida', 'dias de gracia'],
        probableCause: 'La factura puede seguir dentro de sus **Días de Gracia**, tener saldo en cero (estado PAGADA) o una fecha de vencimiento mal cargada en el formato local.',
        solutionSteps: [
          'Abre **"Finanzas" → "Compras & CxP"** y busca el número de factura.',
          'Comprueba el **Saldo Pendiente**, la **Fecha de Vencimiento** y los **Días de Gracia** configurados.',
          'Si aún tiene saldo y ya venció el plazo sin gracia, ajusta las condiciones del proveedor y guarda.',
        ],
        nextAction: 'Verifica el estado de la factura en la tabla de **Compras & CxP**.',
      },
    ],
    businessRules: [
      {
        name: 'Semáforo automático de Días Calle y Mora',
        detail: 'Clasifica facturas abiertas en AL_DIA, POR_VENCER, VENCE_HOY, EN_GRACIA y VENCIDA usando diferencias de fecha local (sin desfase UTC) y calcula riesgo total con centsRound.',
        configurableValues: 'Días Calle, días de gracia, tasa de mora, periodicidad y penalización fija configurables por proveedor/factura.',
      },
      {
        name: 'Privacidad financiera CxP',
        detail: 'Los perfiles OBRERO y USUARIO nunca se suscriben ni reciben datos de facturas de compra ni deudas a proveedores.',
        configurableValues: 'Bloqueo aplicado en `firestore.rules`, `useStartupAlerts` y el asistente Fabi.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Qué son los Días Calle y cómo funcionan sus semáforos?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['dias calle', 'semaforos de dias calle', 'credito proveedor'],
        directAnswer: 'Los Días Calle son los días de crédito que te otorga un proveedor para cancelar una factura, vigilados automáticamente por semáforos de vencimiento.',
        steps: [
          '🟢 **Al día:** Queda plazo holgado antes del vencimiento.',
          '🟡 **Por vencer / Vence hoy:** Entra en la ventana de anticipación (hasta 5 días o el plazo de crédito) para programar el pago.',
          '🔴 **En gracia / Vencida:** Pasó la fecha límite y entra en alerta prioritaria con proyección de mora si aplica.',
        ],
        nextAction: 'Revisa tus facturas en rojo o amarillo dentro de **"Finanzas" → "Compras & CxP"**.',
      },
      {
        question: '¿Cómo registro un abono parcial a una factura de proveedor?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['abono parcial', 'abonar factura', 'pago parcial proveedor', 'registrar abono'],
        directAnswer: 'Desde "Compras & CxP" abres la factura pendiente, pulsas "Abonar / Pagar Factura" y registras solo el monto parcial abonado para descontar el saldo.',
        steps: [
          'Entra en **"Finanzas BCV" → pestaña "Compras & CxP"**.',
          'Ubica la factura abierta del proveedor y pulsa **"Abonar / Pagar Factura"**.',
          'Escribe el monto del abono parcial, elige moneda (USD/VES) y método de pago (referencia bancaria o efectivo).',
          'Confirma el abono: el sistema recalcula automáticamente el saldo restante con redondeo exacto a centavos.',
        ],
        nextAction: 'Verifica que el estado pasó a **PARCIAL** y que quedó el nuevo saldo pendiente actualizado.',
      },
    ],
  },

  // ==========================================================================
  // 5. CRM WHATSAPP WEB QR MULTI-DISPOSITIVO
  // ==========================================================================
  CRM: {
    id: 'CRM',
    title: 'CRM WhatsApp Web QR Multi-Dispositivo',
    appModuleKeys: ['CRM'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Pasarela oficial multi-dispositivo (Baileys) para gestionar conversaciones de clientes y cobranzas en hasta 3 líneas (Cobranzas, Ventas y BRM), con vinculación por QR, cifrado AES-256-GCM de sesiones y cola offline.',
    keywords: [
      'crm', 'whatsapp', 'qr', 'codigo qr', 'vincular', 'vincular telefono', 'desvincular',
      'baileys', 'linea cobranzas', 'linea ventas', 'linea brm', 'chat', 'mensajes whatsapp',
      'qr expirado', 'sesion whatsapp', 'contactos whatsapp', 'enviar mensaje',
    ],
    flows: [
      {
        name: 'Vincular una línea de WhatsApp con código QR',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre el módulo **"CRM WhatsApp"** en el menú lateral (exclusivo ADMIN/SUPERADMIN).',
          'Selecciona la línea deseada (`Cobranzas`, `Ventas` o `BRM`).',
          'Pulsa **"Generar QR"** y escanéalo desde WhatsApp en tu teléfono (*Dispositivos vinculados → Vincular un dispositivo*).',
          'Espera la confirmación de estado **CONECTADO** y el resguardo cifrado de la sesión.',
        ],
        nextAction: 'Envía un mensaje de prueba o revisa la sincronización de tus chats activos.',
      },
      {
        name: 'Enviar un comprobante recibido por WhatsApp al lector OCR',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre el chat del cliente dentro de **"CRM WhatsApp"**.',
          'Ubica la imagen del comprobante de pago recibido y pulsa el botón manual **"Analizar con OCR"**.',
          'Revisa los datos extraídos en el modal forense antes de aprobar o conciliar.',
        ],
        nextAction: 'Valida referencia y monto en el modal OCR antes de impactar el saldo.',
      },
    ],
    fields: [
      { name: 'Línea Activa', meaning: 'Canal operativo seleccionado: `linea_cobranzas`, `linea_ventas` o `linea_brm`.' },
      { name: 'Estado de Conexión', meaning: 'DESCONECTADO, ESPERANDO_QR, CONECTADO, QR_EXPIRADO o ERROR (sin números ficticios).' },
      { name: 'Teléfono Normalizado (E.164)', meaning: 'Convierte números venezolanos (ej. 0414...) al formato internacional `+58...` y limpia sufijos `@lid`.' },
    ],
    frequentErrors: [
      {
        id: 'crm_qr_expired',
        symptom: 'El código QR dejó de rotar y muestra estado QR_EXPIRADO',
        keywords: ['qr expirado', 'qr dejo de rotar', 'no escanea qr', 'cortacircuitos qr'],
        probableCause: 'El cortacircuitos anti-bucle detiene automáticamente el socket tras 5 rotaciones consecutivas sin escaneo para proteger la cuenta y el servidor.',
        solutionSteps: [
          'Asegúrate de tener WhatsApp abierto en tu teléfono en *Dispositivos vinculados* antes de generar un nuevo QR.',
          'Pulsa **"Reiniciar / Forzar Nuevo QR"** en la línea correspondiente.',
          'Escanea el código dentro de los primeros intentos.',
        ],
        nextAction: 'Genera un nuevo QR cuando tengas el teléfono listo frente a la pantalla.',
      },
      {
        id: 'crm_session_secret_missing',
        symptom: 'Se desconecta la sesión de WhatsApp CRM o falla su respaldo cifrado',
        keywords: ['whatsapp_session_secret', 'error cifrar sesion', 'sesion no se guarda', 'desconecta la sesion', 'desconectado whatsapp'],
        probableCause: 'El teléfono cerró el dispositivo vinculado, hubo pérdida de red prolongada o falta la variable de servidor `WHATSAPP_SESSION_SECRET` (mínimo 16 caracteres) requerida para cifrar la sesión con AES-256-GCM.',
        solutionSteps: [
          'Revisa en tu teléfono (*WhatsApp → Dispositivos vinculados*) si la sesión sigue activa.',
          'Verifica que `WHATSAPP_SESSION_SECRET` esté configurada en el servidor (mínimo 16 caracteres) si el problema ocurre al reiniciar.',
          'Pulsa **"Reiniciar / Forzar Nuevo QR"** en la línea afectada y escanea de nuevo.',
        ],
        nextAction: 'Confirma el estado **CONECTADO** en la línea después de escanear el nuevo QR.',
      },
    ],
    businessRules: [
      {
        name: 'Pre-conciliación separada de la verdad contable',
        detail: 'Un comprobante recibido en WhatsApp entra siempre como `pendiente_revision` y exige disparo manual del OCR; nunca altera saldos contables automáticamente.',
        configurableValues: 'Líneas activas (`linea_cobranzas`, `linea_ventas`, `linea_brm`) y plantillas de respuesta.',
      },
      {
        name: 'Cortacircuitos anti-bucle QR y cifrado obligatorio',
        detail: 'Máximo 5 rotaciones QR por intento y cifrado AES-256-GCM obligatorio para respaldo de sesión en Firestore.',
        configurableValues: 'Secreto de cifrado configurado exclusivamente vía variable de servidor `WHATSAPP_SESSION_SECRET`.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo vinculo WhatsApp Web QR en el CRM?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['vincular whatsapp', 'conectar whatsapp', 'escanear qr', 'linea de whatsapp'],
        directAnswer: 'Desde el módulo "CRM WhatsApp", elige tu línea, genera el QR y escanéalo desde Dispositivos Vinculados en tu teléfono.',
        steps: [
          'Ingresa a **"CRM WhatsApp"** en el menú lateral.',
          'Selecciona la línea (`Cobranzas`, `Ventas` o `BRM`) y haz clic en **"Generar QR"**.',
          'En tu teléfono ve a *WhatsApp → Dispositivos vinculados → Vincular dispositivo* y escanea antes de 5 rotaciones.',
        ],
        nextAction: 'Verifica que el indicador cambie a **CONECTADO** con el número real vinculado.',
      },
      {
        question: '¿Qué líneas de WhatsApp maneja el CRM y cómo paso un comprobante al lector OCR?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['lineas de whatsapp', 'comprobante whatsapp', 'pasar al lector ocr', 'cobranzas ventas brm'],
        directAnswer: 'El CRM soporta tres líneas operativas (Cobranzas, Ventas y BRM) y te permite enviar cualquier captura de pago al lector OCR con un clic manual.',
        steps: [
          'En **"CRM & WhatsApp"** cambia entre las líneas **Cobranzas** (`linea_cobranzas`), **Ventas** (`linea_ventas`) y **BRM** (`linea_brm`).',
          'Abre el chat donde el cliente envió la foto del pago.',
          'Pulsa **"Analizar con OCR"** sobre la imagen para abrir el modal forense y validar referencia y monto antes de conciliar.',
        ],
        nextAction: 'Revisa los campos extraídos en el modal OCR antes de confirmar el abono.',
      },
    ],
  },

  // ==========================================================================
  // 6. LECTOR FORENSE OCR Y BANDEJA DE PRE-CONCILIACIÓN
  // ==========================================================================
  OCR: {
    id: 'OCR',
    title: 'Lector Forense OCR y Bandeja de Pre-Conciliación de Pagos',
    appModuleKeys: ['OCR', 'FINANZAS', 'CRM'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Extrae de forma asistida banco emisor/receptor, referencia, monto, fecha y cédula/RIF desde comprobantes bancarios (Pago Móvil, Transferencia, Zelle, Binance, Retenciones), con validación forense y conciliación atómica hacia audit_trail.',
    keywords: [
      'ocr', 'comprobante', 'comprobantes', 'lector ocr', 'pago movil', 'referencia bancaria',
      'pre-conciliacion', 'preconciliacion', 'bandeja ocr', 'forense', 'recibo bancario',
      'bdv', 'banesco', 'mercantil', 'bancamiga', 'zelle', 'audit_trail', 'tesseract',
    ],
    flows: [
      {
        name: 'Analizar y conciliar un comprobante de pago con OCR',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre el comprobante desde **"CRM WhatsApp"** o en **"Finanzas" → "Bandeja Pre-Conciliación OCR"**.',
          'Pulsa el botón manual **"Analizar Comprobante (OCR)"** (el servidor usa Gemini Vision y respaldo Tesseract si hace falta).',
          'Verifica en pantalla banco emisor, número de referencia limpio, fecha y monto en VES o USD.',
          'Asocia la factura/cliente correspondiente y confirma **"Aprobar y Conciliar"** para registrar el pago y su pista inmutable en `audit_trail`.',
        ],
        nextAction: 'Verifica que el comprobante pasó de `pendiente_revision` a conciliado sin duplicar referencias.',
      },
    ],
    fields: [
      { name: 'Número de Referencia', meaning: 'Código canónico exacto impreso en el comprobante (normalizado para evitar dígitos espurios o duplicados).' },
      { name: 'Banco Emisor vs. Banco Receptor', meaning: 'Identifica origen y destino sin intercambiarlos (ej. Banesco → Banco de Venezuela, con código SUDEBAN de 4 dígitos).' },
      { name: 'Monto Original y Moneda', meaning: 'Importe parseado desde formato venezolano (ej. `13.201,00 Bs`) o internacional (`USD`) a decimal puro.' },
      { name: 'Indicadores Forenses', meaning: 'Banderas de consistencia tipográfica, halos de color y validez del patrón bancario.' },
    ],
    frequentErrors: [
      {
        id: 'ocr_unreadable_image',
        symptom: 'El OCR devuelve campos vacíos o monto en cero al leer una captura oscura o borrosa',
        keywords: ['ocr no lee', 'ocr vacio', 'monto cero ocr', 'comprobante oscuro', 'borroso'],
        probableCause: 'Imagen con muy baja resolución, recorte incompleto o ausencia temporal de `GEMINI_API_KEY` en el servidor (quedando solo la capa local).',
        solutionSteps: [
          'Solicita al cliente la captura original sin reenviar comprimida ni recortada.',
          'Reintenta el análisis manual y, si algún campo quedó vacío, corrígelo directamente en el formulario de revisión antes de conciliar (el OCR nunca inventa datos faltantes).',
        ],
        nextAction: 'Confirma visualmente referencia y monto contra tu estado de cuenta bancario antes de aprobar.',
      },
      {
        id: 'ocr_auth_401',
        symptom: 'El análisis OCR responde error de autenticación (401/403)',
        keywords: ['ocr 401', 'ocr 403', 'ocr no autorizado', 'fallo analizar ocr'],
        probableCause: 'El endpoint `/api/ocr-analyze` es exclusivo de ADMIN/SUPERADMIN con token Bearer vigente; la sesión pudo expirar o el rol no tiene permiso.',
        solutionSteps: [
          'Verifica que iniciaste sesión con un usuario **ADMIN** o **SUPERADMIN**.',
          'Recarga la sesión si llevaba mucho tiempo abierta y vuelve a disparar el análisis.',
        ],
        nextAction: 'Reintenta el análisis OCR con tu sesión administrativa activa.',
      },
      {
        id: 'ocr_duplicate_reference',
        symptom: 'Error de referencia duplicada al conciliar un pago OCR',
        keywords: ['referencia duplicada', 'pago duplicado', 'ya fue conciliada', 'comprobante repetido'],
        probableCause: 'Ese mismo número de referencia bancaria ya fue registrado y conciliado previamente en `pagos_reportados_ocr` o en el Libro Contable; el sistema bloquea el duplicado para evitar acreditar el mismo pago dos veces.',
        solutionSteps: [
          'Busca ese número de referencia en **"Finanzas" → "Libro Contable"** o en **"Bandeja Pre-Conciliación OCR"**.',
          'Verifica si el cliente reenvió una captura vieja por error o si el OCR recortó algún dígito de la referencia real.',
          'Si es un comprobante distinto, corrige los dígitos exactos de la referencia antes de volver a conciliar.',
        ],
        nextAction: 'Contrasta la referencia contra tu estado de cuenta bancario antes de rechazar o corregir.',
      },
    ],
    businessRules: [
      {
        name: 'Disparo manual y cero invención de datos',
        detail: 'El análisis OCR siempre se activa manualmente y deja vacíos los campos no legibles en lugar de adivinarlos.',
        configurableValues: 'Bandeja `pagos_reportados_ocr` y pista de auditoría inmutable `audit_trail` (solo ADMIN/SUPERADMIN).',
      },
      {
        name: 'Conciliación atómica con auditoría inmutable',
        detail: 'Al aprobar un comprobante, el registro del pago y la entrada en `audit_trail` se guardan de forma coordinada sin permitir editar ni borrar la traza de auditoría.',
        configurableValues: 'Reglas de validación y cuentas destino configuradas en Finanzas.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo funciona la Bandeja de Pre-Conciliación OCR?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['como funciona el ocr', 'pre-conciliacion ocr', 'conciliar comprobante', 'audit_trail'],
        directAnswer: 'Recibe los comprobantes pendientes, extrae sus datos bancarios al disparar el análisis manual y solo actualiza saldos y la pista `audit_trail` cuando un administrador valida y aprueba la conciliación.',
        steps: [
          'Abre **"Bandeja Pre-Conciliación OCR"** desde Finanzas o directamente desde un chat en **CRM WhatsApp**.',
          'Ejecuta el análisis OCR y revisa banco emisor, referencia, fecha y monto.',
          'Asocia el pago a su factura o entidad y confirma la conciliación atómica hacia `audit_trail`.',
        ],
        nextAction: 'Revisa los comprobantes marcados como `pendiente_revision` para mantener la caja al día.',
      },
      {
        question: '¿El OCR aprueba el pago automáticamente o requiere confirmación humana?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['aprueba el pago automaticamente', 'confirmacion humana', 'concilia solo'],
        directAnswer: 'Nunca aprueba pagos automáticamente: todo comprobante queda en `pendiente_revision` y exige confirmación humana de un ADMIN o SUPERADMIN antes de impactar saldos.',
        steps: [
          'El lector OCR solo sugiere banco, referencia, fecha y monto para ahorrarte transcripción manual.',
          'Debes confirmar visualmente que los datos coinciden con tu banco y pulsar **"Aprobar y Conciliar"**.',
          'Al confirmar, se graba el pago y su registro inmutable en `audit_trail`.',
        ],
        nextAction: 'Valida cada referencia contra tu banca en línea antes de aprobar.',
      },
    ],
  },

  // ==========================================================================
  // 7. ALERTAS PROACTIVAS DE ARRANQUE Y SEMÁFOROS
  // ==========================================================================
  ALERTAS: {
    id: 'ALERTAS',
    title: 'Alertas Proactivas de Arranque y Semáforos de Almacén/CxP',
    appModuleKeys: ['ALERTAS', 'PANEL_CONTROL', 'COMPRAS_CXP'],
    allowedRoles: ['SUPERADMIN', 'ADMIN', 'OBRERO'],
    restrictedToAdmin: false,
    summary:
      'Evalúa al abrir la aplicación los insumos en nivel crítico/preventivo (visible para OBRERO, ADMIN y SUPERADMIN) y las facturas por vencer o vencidas (visible solo para ADMIN y SUPERADMIN), con opción de posponer 24 horas.',
    keywords: [
      'alerta', 'alertas', 'alarma', 'alarmas', 'semaforo', 'semaforos', 'nivel critico',
      'niveles criticos', 'punto critico', 'calibrar', 'alerta roja', 'alerta amarilla',
      'posponer', 'snooze', 'sin comida', 'tareas pendientes', 'pendientes', 'notificaciones',
    ],
    flows: [
      {
        name: 'Calibrar niveles críticos de un insumo',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Entra en **"Finanzas"** → pestaña **"Compras & CxP"** → panel **"Niveles Críticos de Insumos"**.',
          'Selecciona el insumo de almacén (alimento, vacunas, vitaminas o desinfectante).',
          'Define el **Punto Crítico Rojo** (cantidad mínima de emergencia), el **Porcentaje Amarillo** (preventivo, base 20%) y el **Consumo Diario Estimado**.',
          'Guarda los cambios para activar el semáforo automático en el arranque.',
        ],
        nextAction: 'Revisa el icono de alertas en la barra superior para verificar el nuevo color del semáforo.',
      },
      {
        name: 'Revisar alertas operativas y tareas pendientes del día',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        steps: [
          'Pulsa el botón de **Alertas** en la barra superior para ver insumos en rojo o amarillo.',
          'Entra a **"Inventarios & Granja"** y verifica cada lote activo que aún no tiene control diario registrado hoy.',
          'Si eres administrador, revisa también el bloque de facturas CxP vencidas o próximas a vencer.',
        ],
        nextAction: 'Atiende primero los avisos en 🔴 rojo antes de continuar con labores rutinarias.',
      },
    ],
    fields: [
      { name: 'Punto Crítico (C)', meaning: 'Cantidad mínima de inventario a partir de la cual se dispara 🔴 Alerta Roja.' },
      { name: 'Porcentaje Amarillo (p)', meaning: 'Margen preventivo sobre el punto crítico (`C × (1 + p/100)`, base 20%) para 🟡 Alerta Amarilla.' },
      { name: 'Días de Cobertura', meaning: 'Existencia actual dividida entre consumo diario estimado; si quedan ≤ 3 días con alta rotación, se eleva automáticamente a 🔴 Roja.' },
      { name: 'Posponer 24h (Snooze)', meaning: 'Silencia la apertura automática del modal durante 24 horas en el navegador actual sin borrar las alertas.' },
    ],
    frequentErrors: [
      {
        id: 'alert_not_opening',
        symptom: 'El modal de alertas no apareció al abrir la aplicación hoy',
        keywords: ['no sale el modal de alertas', 'no abre alertas', 'no me aviso'],
        probableCause: 'Se activó **Posponer 24h**, ya se mostró una vez en la sesión de hoy, o no existen insumos/facturas fuera de umbral verde.',
        solutionSteps: [
          'Pulsa directamente el icono de **Alertas** en la barra superior para abrir el resumen manualmente en cualquier momento.',
          'Verifica en **Niveles Críticos de Insumos** que la configuración del insumo tenga el estado **Activo**.',
        ],
        nextAction: 'Abre el panel desde el icono de alertas en la barra superior para revisar el estado actual.',
      },
      {
        id: 'alert_item_missing',
        symptom: 'Un insumo no aparece en las alertas críticas del almacén',
        keywords: ['no me aparece un insumo', 'insumo no sale en alertas', 'no avisa insumo', 'faltante no alerta'],
        probableCause: 'Ese insumo todavía no tiene un **Punto Crítico Rojo** configurado en *Niveles Críticos de Insumos*, su alerta está desactivada o su existencia actual sigue por encima del umbral amarillo.',
        solutionSteps: [
          'Verifica la existencia actual del insumo en **"Inventarios & Granja"**.',
          'Pide a Administración (o entra en **Finanzas → Compras & CxP → Niveles Críticos**) que configure y active el **Punto Crítico Rojo** y el **Consumo Diario Estimado** de ese producto.',
        ],
        nextAction: 'Confirma el conteo físico del insumo y registra su punto crítico para que avise a tiempo.',
      },
    ],
    businessRules: [
      {
        name: 'Aislamiento por rol en alertas',
        detail: 'OBRERO solo ve alertas de insumos de almacén; ADMIN y SUPERADMIN ven insumos más facturas CxP vencidas/por vencer (incluso si el inventario está vacío).',
        configurableValues: 'Punto crítico, porcentaje amarillo (base 20%), consumo diario estimado y nota de reorden por insumo.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo calibrar los niveles críticos de insumos?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['calibrar', 'niveles criticos', 'nivel critico', 'alerta roja', 'alerta amarilla'],
        directAnswer: 'Los calibras en Finanzas → Compras & CxP → panel "Niveles Críticos de Insumos", fijando el punto crítico rojo y el margen preventivo amarillo.',
        steps: [
          'Entra en **"Finanzas"** → pestaña **"Compras & CxP"** → **"Niveles Críticos de Insumos"**.',
          'Elige el insumo (sacos de alimento, vacunas, vitaminas o desinfectantes).',
          'Configura el **Punto Crítico Rojo**, el **Porcentaje Amarillo** (base 20%) y el **Consumo Diario Estimado** (alerta roja automática si quedan ≤ 3 días de cobertura).',
          'Guarda para activar el semáforo en el arranque.',
        ],
        nextAction: 'Verifica de inmediato en el icono de alertas si algún insumo ya requiere orden de compra.',
      },
      {
        question: '¿Cómo veo mis tareas pendientes del día?',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        keywords: ['tareas pendientes', 'mis tareas', 'pendientes', 'que debo hacer hoy'],
        directAnswer: 'Tus tareas pendientes del día se concentran en el aviso de alertas superiores y en los lotes activos sin control diario en "Inventarios & Granja".',
        steps: [
          'Revisa el icono de **Alertas** en la barra superior para detectar insumos en 🔴 rojo o 🟡 amarillo.',
          'Entra en **"Inventarios & Granja"** y comprueba qué lotes activos de Aves o Cerdos no tienen registro del día.',
          'Pulsa **"+ Registrar Control Diario"** para anotar mortalidad (`0` si no hubo bajas), sacos servidos y pesaje.',
        ],
        nextAction: 'Abre **"Inventarios & Granja"** y completa primero el control diario del lote más cercano a cierre.',
      },
      {
        question: '¿Dónde reviso las alertas de alimento si cerré el aviso inicial o activé Posponer 24h?',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN'],
        keywords: ['cerre el aviso', 'posponer 24', 'campana de alertas', 'revisar alertas', 'donde reviso las alertas'],
        directAnswer: 'Puedes volver a abrir el resumen completo en cualquier momento tocando la campana de alertas en la barra superior.',
        steps: [
          'Ubica el icono de **campana / alertas** arriba en la barra de navegación.',
          'Al tocarlo verás al instante los insumos en 🔴 rojo y 🟡 amarillo (y facturas CxP solo si eres ADMIN/SUPERADMIN).',
          'La opción **Posponer 24 horas** solo silencia la apertura automática al entrar, pero nunca borra las alertas ni bloquea la campana.',
        ],
        nextAction: 'Pulsa la campana superior ahora para comprobar si hay alimento en semáforo rojo.',
      },
    ],
  },

  // ==========================================================================
  // 8. TALENTO HUMANO Y NÓMINA BIMONETARIA
  // ==========================================================================
  RRHH: {
    id: 'RRHH',
    title: 'Talento Humano y Nómina Bimonetaria',
    appModuleKeys: ['RRHH'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Administra el personal fijo de granja (obreros, galponeros, encargados) y honorarios profesionales (veterinarios/asesores), nóminas semanales o quincenales indexadas en USD pagaderas en VES a tasa BCV, bonos, adelantos y recibos PDF.',
    keywords: [
      'rrhh', 'talento humano', 'nomina', 'empleado', 'empleados', 'trabajador', 'trabajadores',
      'sueldo', 'salario', 'cesta ticket', 'bono', 'adelanto', 'prestamo', 'islr',
      'honorarios', 'veterinario', 'recibo de pago', 'quincena', 'liquidar nomina',
    ],
    flows: [
      {
        name: 'Registrar un trabajador o profesional y generar nómina',
        roles: ['ADMIN', 'SUPERADMIN'],
        steps: [
          'Abre **"Talento Humano & Nómina"** en el menú lateral (exclusivo ADMIN/SUPERADMIN).',
          'Pulsa **"+ Nuevo Empleado"** para cargar cédula, nombre, cargo, tipo de contrato (Fijo de campo u Honorarios profesionales) y sueldo pactado en USD.',
          'Al cierre del período, pulsa **"Generar Nómina Quincenal"** para calcular bonos, deducciones/adelantos o retención ISLR y el contravalor en VES a tasa BCV.',
          'Pulsa **"Imprimir Recibos de Pago (PDF)"** para recabar firmas.',
        ],
        nextAction: 'Verifica la tasa BCV del día antes de emitir los recibos PDF definitivos.',
      },
    ],
    fields: [
      { name: 'Modalidad de Personal', meaning: 'Trabajador fijo de campo (sueldo + cesta tickets/bonos) o Honorarios profesionales (con retención ISLR aplicable).' },
      { name: 'Sueldo Base USD y Liquidación VES', meaning: 'Salario pactado en dólares y liquidado en bolívares a la tasa oficial BCV del pago.' },
      { name: 'Adelantos y Deducciones', meaning: 'Préstamos o descuentos descontados automáticamente al generar la nómina.' },
    ],
    frequentErrors: [
      {
        id: 'rrhh_role_restricted',
        symptom: 'Un obrero intenta abrir Nómina o consultar sueldos de otros trabajadores',
        keywords: ['ver sueldo de otro', 'nomina obrero', 'no puedo entrar a rrhh'],
        probableCause: 'La colección `human_resources` es estrictamente confidencial y exclusiva de ADMIN y SUPERADMIN.',
        solutionSteps: [
          'Si eres **OBRERO**, solicita tu recibo de pago en PDF o consulta de adelantos directamente a Administración.',
          'Si eres **ADMIN/SUPERADMIN**, verifica que tu sesión tenga el rol correspondiente asignado en Gobernanza IAM.',
        ],
        nextAction: 'Coordina con Administración la entrega de tu comprobante de pago.',
      },
      {
        id: 'rrhh_bcv_variation',
        symptom: 'El monto en bolívares de la nómina no coincide con la quincena pasada',
        keywords: ['no coincide con la quincena', 'monto en bolivares de la nomina', 'diferencia nomina bolivares'],
        probableCause: 'Los sueldos están fijados en dólares (USD) y se liquidan a la **tasa oficial BCV** del día de pago; además puede haber bonos, adelantos o retenciones ISLR distintos en esta quincena.',
        solutionSteps: [
          'Revisa la **tasa BCV** aplicada al generar la nómina actual frente a la quincena anterior.',
          'Abre el detalle del trabajador en **"Talento Humano & Nómina"** para comprobar si tiene adelantos, préstamos o bonos cargados en este corte.',
          'Verifica el sueldo base en USD para confirmar que el cálculo bimonetario es exacto.',
        ],
        nextAction: 'Compara los recibos PDF de ambas quincenas en **"Talento Humano & Nómina"**.',
      },
    ],
    businessRules: [
      {
        name: 'Confidencialidad absoluta de nómina',
        detail: 'Ningún usuario con rol OBRERO o USUARIO puede consultar salarios, nóminas ni fichas de terceros.',
        configurableValues: 'Sueldos base USD, frecuencia (semanal/quincenal), bonos, cesta tickets y porcentajes de retención configurables por trabajador.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Cómo liquidar la nómina bimonetaria y emitir recibos PDF?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['liquidar nomina', 'generar nomina', 'recibos de pago', 'nomina bimonetaria', 'imprimir recibos'],
        directAnswer: 'Desde "Talento Humano & Nómina", generas la nómina del período a tasa BCV vigente e imprimes los recibos PDF listos para firma.',
        steps: [
          'Entra a **"Talento Humano & Nómina"** en el menú lateral.',
          'Confirma que los trabajadores activos tengan al día bonos, adelantos o retenciones ISLR.',
          'Pulsa **"Generar Nómina Quincenal"** y luego **"Imprimir Recibos de Pago (PDF)"**.',
        ],
        nextAction: 'Revisa los totales consolidados antes de pasar el egreso al Libro Contable.',
      },
      {
        question: '¿Cuál es la diferencia entre personal fijo y honorarios profesionales en RRHH?',
        roles: ['ADMIN', 'SUPERADMIN'],
        keywords: ['personal fijo', 'honorarios profesionales', 'islr', 'veterinario'],
        directAnswer: 'El personal fijo de granja liquida sueldo base USD en bolívares al BCV más cesta tickets y bonos, mientras que los honorarios profesionales (como veterinarios) aplican retención de ISLR sin carga de beneficios fijos.',
        steps: [
          'Al pulsar **"+ Nuevo Empleado"** en **Talento Humano & Nómina**, elige la modalidad: **Personal Fijo** u **Honorarios Profesionales**.',
          'Para **Personal Fijo**, configura sueldo semanal/quincenal en USD, cesta tickets y bonos.',
          'Para **Honorarios Profesionales**, define el porcentaje de **retención ISLR** aplicable a sus recibos.',
        ],
        nextAction: 'Verifica la modalidad en la ficha de cada trabajador antes de generar la próxima quincena.',
      },
    ],
  },

  // ==========================================================================
  // 9. GOBERNANZA IAM, BRANDING Y ESQUEMAS DINÁMICOS
  // ==========================================================================
  GOBERNANZA: {
    id: 'GOBERNANZA',
    title: 'Gobernanza IAM, Roles, Branding y Esquemas Dinámicos',
    appModuleKeys: ['GOBERNANZA', 'ESQUEMAS'],
    allowedRoles: ['SUPERADMIN', 'ADMIN'],
    restrictedToAdmin: true,
    summary:
      'Controla cuentas de usuario, matriz RBAC/ABAC (SUPERADMIN, ADMIN, VENDEDOR, OBRERO, USUARIO), teléfono obligatorio para vendedores, verificación de correo, logotipo oficial de la empresa (System Branding) y campos dinámicos de formularios (Constructor de Esquemas).',
    keywords: [
      'gobernanza', 'iam', 'usuario', 'usuarios', 'rol', 'roles', 'permiso', 'permisos',
      'acceso', 'crear usuario', 'branding', 'logo', 'logotipo', 'pin', 'esquema', 'esquemas',
      'campos personalizados', 'schema', 'superadmin', 'admin', 'vendedor', 'obrero', 'cambiar contrasena',
    ],
    flows: [
      {
        name: 'Crear un usuario con rol OBRERO, VENDEDOR o ADMIN',
        roles: ['SUPERADMIN'],
        steps: [
          'Entra en **"Gobernanza IAM"** (gestión de cuentas root exclusiva de SUPERADMIN).',
          'Completa correo, nombre, contraseña inicial y selecciona el rol (`OBRERO`, `VENDEDOR`, `ADMIN` o `USUARIO`). Si el rol es `VENDEDOR`, el campo **Teléfono** es obligatorio.',
          'Confirma la creación; el servidor valida criptográficamente tu token de SUPERADMIN antes de crear la cuenta.',
        ],
        nextAction: 'Pide al nuevo usuario iniciar sesión y confirmar que solo ve los módulos de su rol.',
      },
      {
        name: 'Actualizar el logotipo oficial de la empresa',
        roles: ['SUPERADMIN'],
        steps: [
          'En la barra superior o en **"Gobernanza IAM"**, abre **Gestión de Branding / Logotipo**.',
          'Sube una imagen oficial (PNG/SVG/JPG) o usa **"Restaurar Logo Oficial"** si deseas volver al predeterminado.',
        ],
        nextAction: 'Recarga la vista o imprime un PDF para confirmar el logotipo actualizado.',
      },
    ],
    fields: [
      { name: 'Rol (RBAC)', meaning: 'SUPERADMIN (autoridad total + creación de cuentas/branding/esquemas), ADMIN (gestión operativa, financiera, CxP, CRM, OCR y RRHH), VENDEDOR (Panel Comercial y módulo Ventas y Cobranza con sus propios registros y teléfono obligatorio), OBRERO (operación de granja, pesajes, consumo y alertas de insumos), USUARIO (acceso básico mínimo).' },
      { name: 'Correo Verificado (`email_verified`)', meaning: 'Requisito obligatorio de seguridad para privilegios root en Firestore y Storage.' },
      { name: 'Esquemas Dinámicos (`system_schemas`)', meaning: 'Campos adicionales configurables por SUPERADMIN para formularios zootécnicos.' },
    ],
    frequentErrors: [
      {
        id: 'gov_create_user_403',
        symptom: 'Al crear un usuario o cambiar el logo aparece error 403 Acceso Denegado',
        keywords: ['no puedo crear usuario', 'error 403 usuario', 'no puedo subir logo', 'acceso denegado gobernanza'],
        probableCause: 'Solo el perfil **SUPERADMIN** (con token autenticado y correo verificado) puede crear cuentas, cambiar roles o modificar el branding corporativo.',
        solutionSteps: [
          'Confirma en el encabezado que tu rol actual es **SUPERADMIN**.',
          'Cierra sesión e inicia nuevamente si acabas de verificar tu correo o actualizar tus permisos.',
        ],
        nextAction: 'Si eres ADMIN, solicita al SUPERADMIN crear la cuenta o actualizar el logotipo.',
      },
      {
        id: 'gov_schema_blocked',
        symptom: 'Acceso denegado al intentar editar esquemas dinámicos o permisos root',
        keywords: ['editar esquemas', 'acceso denegado', 'no puedo editar esquemas', 'constructor esquemas'],
        probableCause: 'El **Constructor Dinámico de Esquemas** y la creación de cuentas root están restringidos exclusivamente al rol **SUPERADMIN** con correo verificado.',
        solutionSteps: [
          'Confirma tu rol en la barra superior del ERP.',
          'Si tienes rol **ADMIN**, pide al **SUPERADMIN** que publique el nuevo campo personalizado en **Constructor Esquemas**.',
        ],
        nextAction: 'Coordina con el SUPERADMIN el ajuste de esquema o permiso necesario.',
      },
    ],
    businessRules: [
      {
        name: 'Cero auto-escalación de privilegios',
        detail: 'Ningún usuario puede cambiarse su propio rol a ADMIN o SUPERADMIN ni leer el listado completo de usuarios si no es administrador.',
        configurableValues: 'Roles permitidos: SUPERADMIN, ADMIN, VENDEDOR, OBRERO, USUARIO.',
      },
      {
        name: 'Alcance del PIN Administrativo (solo gobernanza sensible)',
        detail: 'El PIN administrativo se exige únicamente para acciones sensibles de gobernanza (Gobernanza IAM). NO se pide PIN para Registrar Lote Pasado ni para carga operativa diaria (lotes históricos, ventas, cobros, gastos e insumos) en cuentas ADMIN o SUPERADMIN.',
        configurableValues: 'Corrección de permisos publicada el 28 dic 2026.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Qué permisos tiene cada rol en Puro Apure ERP?',
        roles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
        keywords: ['que permisos tiene', 'matriz de roles', 'roles y permisos', 'diferencia entre obrero y admin'],
        directAnswer: 'Cada rol solo ve y edita lo que necesita: OBRERO opera granja e insumos, VENDEDOR registra sus propias ventas, cobros y agenda comercial, ADMIN gestiona finanzas/compras/CRM/OCR/RRHH, SUPERADMIN controla además cuentas, branding y esquemas, y USUARIO solo accede a su perfil básico.',
        steps: [
          '• **OBRERO:** Lotes activos, controles diarios, pesajes, uso de insumos y alertas de almacén.',
          '• **VENDEDOR:** Panel Comercial y Ventas y Cobranza (solo sus propias ventas, cobros y agenda, sin acceso a finanzas ni granja).',
          '• **ADMIN:** Todo lo operativo y comercial más Panel Ejecutivo, Finanzas BCV, Compras & CxP, CRM WhatsApp/Seguimiento Comercial, OCR y Nómina.',
          '• **SUPERADMIN:** Autoridad total incluyendo creación de usuarios, branding oficial y esquemas dinámicos.',
          '• **USUARIO:** Acceso restringido únicamente a su perfil y orientación general.',
        ],
        nextAction: 'Si necesitas un permiso adicional para tus funciones, solicítalo al SUPERADMIN.',
      },
      {
        question: '¿Cómo funciona el Constructor Dinámico de Esquemas y el cambio de logotipo?',
        roles: ['SUPERADMIN'],
        keywords: ['constructor dinamico de esquemas', 'actualizar el logotipo', 'cambiar logo', 'esquemas dinamicos'],
        directAnswer: 'Desde tu sesión SUPERADMIN puedes añadir campos personalizados a los formularios zootécnicos en Constructor de Esquemas y actualizar el logotipo oficial en Gestión de Branding.',
        steps: [
          'Para **Esquemas**: entra en **"Constructor Esquemas"**, agrega el nombre del campo, tipo y validación, y publica la versión.',
          'Para **Logotipo**: pulsa el botón de **Branding / Logo** en la barra superior, sube la imagen oficial (PNG/SVG/JPG) o usa **"Restaurar Logo Oficial"**.',
        ],
        nextAction: 'Abre **"Constructor Esquemas"** o el botón de branding en la cabecera para aplicar el cambio.',
      },
    ],
  },

  // ==========================================================================
  // 10. RESILIENCIA OFFLINE-FIRST, SINCRONIZACIÓN Y AUDITORÍA
  // ==========================================================================
  OFFLINE: {
    id: 'OFFLINE',
    title: 'Resiliencia Offline-First, Sincronización y Auditoría',
    appModuleKeys: ['OFFLINE', 'AUDITORIA', 'TELEMETRIA'],
    allowedRoles: ['SUPERADMIN', 'ADMIN', 'VENDEDOR', 'OBRERO', 'USUARIO'],
    restrictedToAdmin: false,
    summary:
      'Permite trabajar sin internet en potreros y galpones guardando cambios localmente en IndexedDB con compresión RLE segura, deduplicación por documento, espera inteligente de 30s (debounce), resolución de conflictos y limpieza TTL de 90 días.',
    keywords: [
      'offline', 'sin internet', 'sin conexion', 'sincronizar', 'sincronizacion', 'cola',
      'cola offline', 'indexeddb', 'debounce', 'deduplicacion', 'conflicto', 'concurrencia',
      'ttl', '90 dias', 'auditoria', 'telemetria', 'potrero', 'galpon', 'telefono', 'guardar sin senal',
      'modo claro', 'modo oscuro', 'sol', 'luna', 'tema',
    ],
    flows: [
      {
        name: 'Trabajar sin señal en granja y verificar sincronización',
        roles: ['OBRERO', 'VENDEDOR', 'ADMIN', 'SUPERADMIN', 'USUARIO'],
        steps: [
          'Registra normalmente tus pesajes, bajas o consumos en **"Inventarios & Granja"** aunque el teléfono muestre modo **Offline**.',
          'Cada cambio queda comprimido y protegido en la memoria local del equipo (IndexedDB).',
          'Al recuperar señal, el motor espera 30 segundos tras tu última escritura (para agrupar cambios y evitar repeticiones) y envía todo en lote a la nube.',
          'Verifica en la barra superior que el contador de operaciones pendientes llegue a `0`.',
        ],
        nextAction: 'No borres los datos del navegador mientras tengas operaciones pendientes por sincronizar.',
      },
    ],
    fields: [
      { name: 'Operaciones Pendientes', meaning: 'Cantidad de registros guardados en tu equipo esperando señal para subir a Firestore.' },
      { name: 'Deduplicación por Documento', meaning: 'Si editas 5 veces el mismo lote sin internet, el motor sube la versión más reciente y evita colisiones.' },
      { name: 'TTL de 90 Días', meaning: 'Limpieza automática de caché local inactiva mayor a 90 días para no llenar la memoria del teléfono.' },
    ],
    frequentErrors: [
      {
        id: 'off_pending_not_syncing',
        symptom: 'Los registros tardan 30 segundos o no terminan de sincronizar',
        keywords: ['no sincroniza', 'pendientes no suben', 'cola atascada', 'tarda en sincronizar', 'tarda 30 segundos', '30 segundos'],
        probableCause: 'El motor offline aplica una ventana inteligente de espera (**debounce de 30 segundos**) después de tu última edición para agrupar cambios y deduplicar escrituras, o la señal celular sigue intermitente.',
        solutionSteps: [
          'Espera 30 segundos sin editar nuevos formularios con datos móviles o Wi-Fi estable para que el lote suba automáticamente.',
          'Si necesitas enviarlo al instante, entra en **"Telemetría Sync"** y pulsa **"Sincronizar Ahora"**.',
          'Comprueba que el contador de pendientes llegue a `0` antes de cerrar la sesión.',
        ],
        nextAction: 'Abre **"Telemetría Sync"** para ver la cuenta regresiva o forzar el envío manual.',
      },
      {
        id: 'off_concurrency_conflict',
        symptom: 'Aparece un conflicto de concurrencia al guardar un pesaje o insumo',
        keywords: ['conflicto de concurrencia', 'conflicto al guardar', 'otro usuario modifico', 'version en la nube'],
        probableCause: 'Otro compañero guardó una versión más reciente del mismo lote o insumo en la nube mientras tu dispositivo trabajaba sin señal.',
        solutionSteps: [
          'Lee en el **Modal de Conflicto de Concurrencia** la comparación campo por campo entre tu valor local y el valor en la nube.',
          'Elige conservar la versión de la nube si el dato del otro usuario es más nuevo, o sobrescribe con tu valor local solo si verificaste el conteo físico real.',
        ],
        nextAction: 'Confirma cuál lectura de romana es la definitiva y resuelve el conflicto desde el modal.',
      },
    ],
    businessRules: [
      {
        name: 'Motor local de respaldo para Fabi',
        detail: 'Cuando no hay señal o falta conexión con la nube, Fabi continúa activa usando el Vault local con tus datos disponibles en memoria, avisando solo si una consulta en vivo requiere conexión.',
        configurableValues: 'Ventana debounce de 30 segundos y limpieza TTL de 90 días.',
      },
    ],
    roleFaqs: [
      {
        question: '¿Qué pasa si registro un pesaje sin internet en el galpón?',
        roles: ['OBRERO', 'ADMIN', 'SUPERADMIN', 'USUARIO'],
        keywords: ['sin internet', 'sin senal', 'modo offline', 'se guardo mi pesaje'],
        directAnswer: 'No pierdes ningún dato: tu registro se guarda al instante en la memoria local del teléfono (IndexedDB) y se sube automáticamente a la nube apenas regresa la señal.',
        steps: [
          'Llena y guarda tu control diario normalmente en **"Inventarios & Granja"**.',
          'Verás el contador de **pendientes** en la barra superior confirmando que quedó resguardado en IndexedDB.',
          'Al volver el internet, la sincronización automática (tras 30 segundos de pausa) envía el lote completo sin duplicar registros.',
        ],
        nextAction: 'Mantén la app abierta unos segundos al volver a zona con señal hasta ver `0` pendientes.',
      },
      {
        question: '¿Cómo cambio entre Modo Claro (Sol) y Modo Oscuro (Luna)?',
        roles: ['OBRERO', 'VENDEDOR', 'ADMIN', 'SUPERADMIN', 'USUARIO'],
        keywords: ['modo oscuro', 'modo claro', 'sol', 'luna', 'tema', 'pantalla blanca', 'pantalla negra'],
        directAnswer: 'Usa el botón de Sol y Luna en la barra superior para adaptar la pantalla a luz solar en galpón o trabajo nocturno.',
        steps: [
          'Ubica el icono de **Sol / Luna** en la parte superior derecha.',
          '☀️ **Modo Claro:** Mejor contraste bajo sol directo en corrales o potreros.',
          '🌙 **Modo Oscuro:** Descansa la vista de noche y ahorra batería.',
        ],
        nextAction: 'Pulsa el botón una vez y la preferencia quedará guardada en tu dispositivo.',
      },
    ],
  },
};

/**
 * Metadatos UI y chips sugeridos por módulo y rol para FloatingAIAssistant.tsx
 */
export interface FabiModuleUiMetadata {
  label: string;
  iconDesc: string;
  vaultId: FabiVaultModuleId;
  obreroSuggestions: string[];
  vendedorSuggestions?: string[];
  usuarioSuggestions: string[];
  adminSuggestions: string[];
}

export const FABI_MODULE_UI_METADATA: Record<string, FabiModuleUiMetadata> = {
  PANEL_CONTROL: {
    label: 'Panel Ejecutivo / Resumen',
    iconDesc: 'Resumen consolidado de operaciones, alertas y rentabilidad',
    vaultId: 'DASHBOARD',
    obreroSuggestions: [
      '¿Cómo veo mis tareas pendientes?',
      '¿Qué pasa si no hay internet en la granja?',
      '¿Dónde registro un pesaje de granja?',
    ],
    vendedorSuggestions: [
      '¿Cómo están mis ventas y cobros pendientes?',
      '¿Cómo registro una venta por cuotas?',
      '¿Qué pasa si registro una venta sin internet?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona la tasa oficial BCV?',
      '¿Cómo cambio entre modo claro y oscuro?',
    ],
    adminSuggestions: [
      '¿Cómo interpretar el margen EBITDA?',
      '¿Tengo facturas vencidas o insumos en alerta roja?',
      '¿Cómo funciona la tasa oficial BCV?',
    ],
  },
  VENTAS_COBRANZA: {
    label: 'Ventas y Cobranza',
    iconDesc: 'Registro de ventas, plan de pagos automático, cobros y agenda comercial',
    vaultId: 'VENTAS_COBRANZA',
    obreroSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo veo mis tareas pendientes?',
    ],
    vendedorSuggestions: [
      '¿Cómo registro una venta por cuotas o a crédito?',
      '¿Cómo calcula el sistema si un cobro está atrasado?',
      '¿Cómo están mis ventas y cobros pendientes?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona el modo offline?',
    ],
    adminSuggestions: [
      '¿Cómo registro una venta por cuotas o a crédito?',
      '¿Cómo calcula el sistema si un cobro está atrasado?',
      '¿Dónde hago seguimiento comercial por vendedor?',
    ],
  },
  MENSAJERIA: {
    label: 'Mensajería Interna',
    iconDesc: 'Chat grupal y privados inmutables (500 mensajes, @Fabi bajo mención, solo texto sin Blaze)',
    vaultId: 'MENSAJERIA',
    obreroSuggestions: [
      '¿Cómo funciona el chat interno y permite adjuntos?',
      '¿Cuándo participa Fabi en el chat interno?',
      '¿Por qué no puedo borrar un mensaje del chat?',
    ],
    vendedorSuggestions: [
      '¿Cómo funciona el chat interno y permite adjuntos?',
      '¿Cuándo participa Fabi en el chat interno?',
      '¿Qué pasa si envío un mensaje sin internet?',
    ],
    usuarioSuggestions: [
      '¿Cómo funciona el chat interno y permite adjuntos?',
      '¿Cuándo participa Fabi en el chat interno?',
    ],
    adminSuggestions: [
      '¿Cómo funciona el chat interno y permite adjuntos?',
      '¿Cuándo participa Fabi en el chat interno?',
      '¿Quién puede ver los chats privados de otros usuarios?',
    ],
  },
  INVENTARIOS: {
    label: 'Inventarios & Granja Biológica',
    iconDesc: 'Lotes avícolas, porcinos, controles diarios, almacén y beneficio',
    vaultId: 'INVENTARIOS',
    obreroSuggestions: [
      '¿Cómo anoto un pesaje de cerdos o aves?',
      '¿Cuál es el ciclo de las aves de engorde?',
      '¿Qué hago si el sistema rechaza el peso por merma?',
    ],
    usuarioSuggestions: [
      '¿Cuál es el ciclo de las aves de engorde?',
      '¿Qué permisos tiene mi usuario?',
      '¿Qué pasa si trabajo sin internet?',
    ],
    adminSuggestions: [
      '¿Cómo están mis lotes activos e insumos críticos?',
      '¿Cómo se calcula la merma porcina configurable?',
      '¿Cómo dar de alta un nuevo lote?',
    ],
  },
  FINANZAS: {
    label: 'Finanzas Bimonetarias, BCV & CxP',
    iconDesc: 'Libro contable, tasa BCV, Compras/CxP, Días Calle y Cruce Dual',
    vaultId: 'FINANZAS',
    obreroSuggestions: [
      '¿Cómo veo mis tareas pendientes?',
      '¿Qué significa la tasa oficial BCV?',
      '¿Dónde veo si un insumo está en alerta roja?',
    ],
    usuarioSuggestions: [
      '¿Qué significa la tasa oficial BCV?',
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo cambio entre modo claro y oscuro?',
    ],
    adminSuggestions: [
      '¿Qué son los Días Calle y sus semáforos?',
      '¿Qué es el Delta de Devaluación (Mark-to-Market)?',
      '¿Cómo opera el Cruce Dual de cuentas?',
    ],
  },
  COMPRAS_CXP: {
    label: 'Compras & Cuentas por Pagar (CxP)',
    iconDesc: 'Facturas a crédito/contado, Días Calle, mora y niveles críticos',
    vaultId: 'COMPRAS_CXP',
    obreroSuggestions: [
      '¿Cómo veo si falta alimento en almacén?',
      '¿Cómo veo mis tareas pendientes?',
      '¿Qué pasa si registro sin internet?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona la tasa oficial BCV?',
      '¿Qué pasa si trabajo sin internet?',
    ],
    adminSuggestions: [
      '¿Tengo facturas vencidas o por vencer hoy?',
      '¿Cómo registrar una factura de compra con Días Calle?',
      '¿Cómo calibrar los niveles críticos de insumos?',
    ],
  },
  CRM: {
    label: 'CRM WhatsApp Web QR',
    iconDesc: 'Líneas Cobranzas/Ventas/BRM, vinculación QR y recepción OCR',
    vaultId: 'CRM',
    obreroSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo veo mis tareas pendientes?',
      '¿Dónde registro un pesaje?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo cambio el tema claro u oscuro?',
      '¿Cómo funciona el modo offline?',
    ],
    adminSuggestions: [
      '¿Cómo vinculo WhatsApp Web QR?',
      '¿Por qué salió QR_EXPIRADO y cómo lo resuelvo?',
      '¿Cómo paso un comprobante de WhatsApp al lector OCR?',
    ],
  },
  OCR: {
    label: 'Lector Forense OCR & Pre-Conciliación',
    iconDesc: 'Lectura asistida de comprobantes y conciliación atómica',
    vaultId: 'OCR',
    obreroSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo veo mis tareas pendientes?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona la tasa oficial BCV?',
    ],
    adminSuggestions: [
      '¿Cómo funciona la Bandeja de Pre-Conciliación OCR?',
      '¿Qué hago si el OCR no lee un comprobante oscuro?',
      '¿Cómo se concilia un pago hacia audit_trail?',
    ],
  },
  RRHH: {
    label: 'Talento Humano & Nómina',
    iconDesc: 'Personal fijo, honorarios, nómina bimonetaria y recibos PDF',
    vaultId: 'RRHH',
    obreroSuggestions: [
      '¿Cómo solicito mi recibo de pago?',
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo veo mis tareas pendientes?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona el modo offline?',
    ],
    adminSuggestions: [
      '¿Cómo liquidar la nómina bimonetaria?',
      '¿Cómo registrar un nuevo trabajador u honorarios?',
      '¿Cómo imprimir recibos de pago en PDF?',
    ],
  },
  ANALITICA: {
    label: 'Analítica Financiera P&L',
    iconDesc: 'Balance General, EBITDA y valuación de inventario vivo',
    vaultId: 'DASHBOARD',
    obreroSuggestions: [
      '¿Cómo veo mis tareas pendientes?',
      '¿Dónde registro un pesaje de granja?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo funciona la tasa oficial BCV?',
    ],
    adminSuggestions: [
      '¿Cómo se valúa el inventario biológico vivo?',
      '¿Cómo interpretar el margen EBITDA?',
      '¿Por qué el balance aparece en cero?',
    ],
  },
  GOBERNANZA: {
    label: 'Gobernanza IAM & Branding',
    iconDesc: 'Usuarios, roles RBAC/ABAC y logotipo oficial',
    vaultId: 'GOBERNANZA',
    obreroSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo veo mis tareas pendientes?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo cambio entre modo claro y oscuro?',
    ],
    adminSuggestions: [
      '¿Qué permisos tiene cada rol en el ERP?',
      '¿Cómo crear un usuario OBRERO o ADMIN?',
      '¿Cómo actualizar el logotipo oficial?',
    ],
  },
  AUDITORIA: {
    label: 'Auditoría DevSecOps & Trazabilidad',
    iconDesc: 'Sincronización offline, cola IndexedDB y auditoría',
    vaultId: 'OFFLINE',
    obreroSuggestions: [
      '¿Cómo sé si se guardó mi pesaje sin internet?',
      '¿Por qué tengo operaciones pendientes por sincronizar?',
      '¿Cómo veo mis tareas pendientes?',
    ],
    usuarioSuggestions: [
      '¿Qué pasa si trabajo sin internet?',
      '¿Qué permisos tiene mi usuario?',
    ],
    adminSuggestions: [
      '¿Cómo opera la deduplicación y el TTL de 90 días?',
      '¿Qué hago si la cola offline no termina de subir?',
      '¿Cómo funciona la pista inmutable audit_trail?',
    ],
  },
  TELEMETRIA: {
    label: 'Telemetría & Concurrencia',
    iconDesc: 'Estado de red, cola IndexedDB y resolución de conflictos',
    vaultId: 'OFFLINE',
    obreroSuggestions: [
      '¿Por qué tarda en sincronizar la red?',
      '¿Qué pasa si registro sin internet?',
    ],
    usuarioSuggestions: [
      '¿Qué pasa si trabajo sin internet?',
      '¿Cómo cambio entre modo claro y oscuro?',
    ],
    adminSuggestions: [
      '¿Cómo funciona el debounce de 30 segundos?',
      '¿Qué hago si sale un conflicto de concurrencia?',
      '¿Cómo saber si tengo operaciones pendientes?',
    ],
  },
  ESQUEMAS: {
    label: 'Constructor Dinámico de Esquemas',
    iconDesc: 'Campos personalizados para formularios zootécnicos',
    vaultId: 'GOBERNANZA',
    obreroSuggestions: [
      '¿Qué permisos tiene mi usuario?',
      '¿Cómo anoto un pesaje en Inventarios?',
    ],
    usuarioSuggestions: [
      '¿Qué permisos tiene mi usuario?',
    ],
    adminSuggestions: [
      '¿Quién puede editar esquemas dinámicos?',
      '¿Cómo se validan los campos personalizados?',
      '¿Qué permisos tiene cada rol?',
    ],
  },
};

export function resolveVaultModuleId(appModuleKey?: string): FabiVaultModuleId {
  const key = String(appModuleKey || 'PANEL_CONTROL').toUpperCase().trim();
  const direct = FABI_MODULE_UI_METADATA[key]?.vaultId;
  if (direct) return direct;
  if (key.includes('MENSAJ') || key.includes('CHAT')) return 'MENSAJERIA';
  if (key.includes('VENTA') || key.includes('COBRAN')) return 'VENTAS_COBRANZA';
  if (key.includes('COMPRAS') || key.includes('CXP')) return 'COMPRAS_CXP';
  if (key.includes('OCR')) return 'OCR';
  if (key.includes('CRM') || key.includes('WHATSAPP')) return 'CRM';
  if (key.includes('ALERT')) return 'ALERTAS';
  if (key.includes('RRHH') || key.includes('NOMINA')) return 'RRHH';
  if (key.includes('INVENT') || key.includes('GRANJA') || key.includes('HISTOR')) return 'INVENTARIOS';
  if (key.includes('FINANZ') || key.includes('BCV')) return 'FINANZAS';
  if (key.includes('GOBERN') || key.includes('ESQUEM')) return 'GOBERNANZA';
  if (key.includes('OFFLINE') || key.includes('AUDIT') || key.includes('TELEM')) return 'OFFLINE';
  return 'DASHBOARD';
}
