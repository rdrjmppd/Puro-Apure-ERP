/**
 * Puro Apure ERP — Utilidades Matemáticas Puras (sin dependencias de SDK cliente)
 * Permite compartir la aritmética de centavos entre frontend y servidor Node sin
 * acoplar el backend al SDK cliente de Firebase.
 */

/**
 * Función de Aritmética de Centavos (centsRound / round2):
 * Redondea con precisión bancaria eliminando el ruido del último bit IEEE 754 (ULP)
 * incluso en montos altos (ej. 1845.5 * 4.35 = 8027.924999999999 -> 8027.93).
 */
export function centsRound(val: number): number {
  if (typeof val !== 'number' || isNaN(val) || !isFinite(val)) return 0;
  if (val === 0) return 0;
  const sign = val < 0 ? -1 : 1;
  const normalized = Number(Math.abs(val).toPrecision(15));
  const scaled = Number((normalized * 100).toPrecision(15));
  const rounded = (sign * Math.floor(scaled + 0.5)) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export const round2 = centsRound;
