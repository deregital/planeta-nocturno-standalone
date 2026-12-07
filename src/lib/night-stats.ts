/**
 * Lo que comparten el módulo de métricas de la noche y las pantallas de
 * estadísticas: la zona horaria de las fechas y cómo se escriben los números.
 * Sin dependencias del servidor, para poder usarlo en el navegador.
 */

/** Zona en la que se arman las fechas: la noche de cada evento y los días de venta. */
export const NIGHT_TIME_ZONE = 'America/Argentina/Buenos_Aires';

const numberFormat = new Intl.NumberFormat('es-AR');
const percentFormat = new Intl.NumberFormat('es-AR', {
  style: 'percent',
  maximumFractionDigits: 0,
});
const moneyFormat = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 0,
});
const decimalFormat = new Intl.NumberFormat('es-AR', {
  maximumFractionDigits: 1,
});
const dayPartsFormat = new Intl.DateTimeFormat('es-AR', {
  timeZone: NIGHT_TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('es-AR', {
  timeZone: NIGHT_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const timeWithSecondsFormat = new Intl.DateTimeFormat('es-AR', {
  timeZone: NIGHT_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatCount(value: number) {
  return numberFormat.format(value);
}

/** Una parte del total (de 0 a 1) como porcentaje entero: "71 %". */
export function formatShare(part: number, total: number) {
  return percentFormat.format(total > 0 ? part / total : 0);
}

/** Un porcentaje ya calculado (de 0 a 100). */
export function formatPercent(value: number) {
  return percentFormat.format(value / 100);
}

export function formatMoney(value: number) {
  return moneyFormat.format(value).replace(/\s/g, ' ');
}

/** Para los ejes: "$ 1,2 M", "$ 800 mil". */
export function formatMoneyCompact(value: number) {
  const size = Math.abs(value);
  if (size >= 1_000_000) {
    return `$ ${decimalFormat.format(value / 1_000_000)} M`;
  }
  if (size >= 1_000) return `$ ${decimalFormat.format(value / 1_000)} mil`;
  return `$ ${decimalFormat.format(value)}`;
}

/** "23:05", en Argentina. */
export function formatTime(iso: string) {
  return timeFormat.format(new Date(iso));
}

export function formatTimeWithSeconds(iso: string) {
  return timeWithSecondsFormat.format(new Date(iso));
}

/** "vie 20/11 23:00". */
/** "sáb 12/12 a las 23:30", en Argentina. */
export function formatDateTime(iso: string) {
  const date = new Date(iso);
  const parts = Object.fromEntries(
    dayPartsFormat.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.weekday.replace('.', '')} ${parts.day}/${parts.month} a las ${formatTime(iso)}`;
}

/** Una fecha YYYY-MM-DD (de la noche o de un día de venta) como "vie 20/11". */
export function formatDay(day: string, { year = false } = {}) {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const weekday = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'UTC',
    weekday: 'short',
  })
    .format(date)
    .replace('.', '');
  return `${weekday} ${d}/${m}${year ? `/${y}` : ''}`;
}

/** Cómo se llama cada grupo de anticipación (ver ANTICIPATION_BUCKETS). */
export const ANTICIPATION_LABELS = {
  lastDay: 'El último día',
  days1to2: '1 a 2 días antes',
  days3to7: '3 a 7 días antes',
  moreThan7: 'Más de 7 días antes',
} as const;

export const GENDER_LABELS: Record<string, string> = {
  female: 'Mujeres',
  male: 'Varones',
  other: 'Otro',
  unknown: 'Sin dato',
};

/** La fecha de la noche de hoy (YYYY-MM-DD): el día en Argentina, de 12 a 12. */
export function todayNightKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: NIGHT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now.getTime() - 12 * 3_600_000));
}

/** Suma días a una fecha YYYY-MM-DD. */
export function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
