/**
 * Lo que comparten el módulo de métricas de la noche (nightMetrics), las
 * pantallas de estadísticas, /control y Pluto: a qué fecha pertenece cada
 * evento, en qué estado está, cómo se redondea un porcentaje, el ritmo contra
 * las fechas anteriores y la asistencia de un rango. Una sola definición para
 * que las mismas consultas den los mismos números en todas las vistas.
 * Sin dependencias del servidor, para poder usarlo en el navegador.
 */

/** Zona en la que se arman las fechas: la de cada evento y los días de venta. */
export const NIGHT_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/**
 * La hora (en Argentina) en que cambia la fecha: un evento que empieza antes
 * de las 06:00 es de la fecha anterior (una fiesta de la 01:00 del domingo es
 * del sábado) y uno que empieza a las 06:00 o después, de ese día (una matiné
 * del domingo a las 11:00 es del domingo).
 */
export const NIGHT_DAY_CUTOFF_HOURS = 6;
/** Un escaneo cuenta como ingreso desde 6 horas antes del inicio… */
export const ENTRY_WINDOW_HOURS_BEFORE_START = 6;
/** …hasta 6 horas después del fin (celulares sin señal que suben tarde). */
export const ENTRY_WINDOW_HOURS_AFTER_END = 6;
/** Lo que dura un evento cuando falta una de sus fechas o el fin no sirve. */
export const DEFAULT_EVENT_HOURS = 12;
/** El fin se recorta a 24 horas del inicio: un evento no dura más que eso. */
export const MAX_EVENT_HOURS = 24;

const HOUR_MS = 3_600_000;

const dayKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: NIGHT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * La fecha (YYYY-MM-DD) de un evento según su inicio: el día en Argentina,
 * cortando a las 06:00 (ver NIGHT_DAY_CUTOFF_HOURS). Con ella se agrupan los
 * eventos de una fecha, se arman los rangos y se busca con qué comparar.
 */
export function nightKeyOf(startsAt: string | Date) {
  return dayKeyFormat.format(
    new Date(new Date(startsAt).getTime() - NIGHT_DAY_CUTOFF_HOURS * HOUR_MS),
  );
}

const wallClockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: NIGHT_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});

/**
 * Cuándo empieza una fecha: las 06:00 de ese día en Argentina. Los eventos
 * de la fecha `key` son los que empiezan desde `nightKeyStart(key)` y antes
 * de `nightKeyStart(addDays(key, 1))`.
 */
export function nightKeyStart(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, day, NIGHT_DAY_CUTOFF_HOURS);
  const parts = Object.fromEntries(
    wallClockFormat
      .formatToParts(new Date(guess))
      .map((part) => [part.type, Number(part.value)]),
  );
  const shown = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
  // La diferencia entre lo que marca el reloj en Argentina y UTC.
  return new Date(guess - (shown - guess));
}

/** Suma días a una fecha YYYY-MM-DD. */
export function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Las fechas de un evento, como están cargadas. */
export type EventDates = {
  startingDate: string | Date | null;
  endingDate: string | Date | null;
};

/**
 * El horario de un evento, como lo cuenta el módulo (la misma cuenta que en
 * la base):
 * - `start`: el inicio; sin inicio, DEFAULT_EVENT_HOURS antes del fin.
 * - `end`: el fin, recortado a MAX_EVENT_HOURS del inicio (`endCapped`). Sin
 *   fin, o con uno que no es posterior al inicio, DEFAULT_EVENT_HOURS después.
 * - `countsUntil`: hasta cuándo un escaneo suma como ingreso.
 * Sin ninguna de las dos fechas, todo `null`.
 */
export function nightSchedule({ startingDate, endingDate }: EventDates) {
  const startsAt = startingDate ? new Date(startingDate).getTime() : null;
  const endsAt = endingDate ? new Date(endingDate).getTime() : null;
  const endIsUsable =
    endsAt !== null && (startsAt === null || endsAt > startsAt);
  const start =
    startsAt ??
    (endsAt !== null ? endsAt - DEFAULT_EVENT_HOURS * HOUR_MS : null);
  if (start === null) {
    return { start: null, end: null, countsUntil: null, endCapped: false };
  }
  const maxEnd = start + MAX_EVENT_HOURS * HOUR_MS;
  const end = endIsUsable
    ? Math.min(endsAt, maxEnd)
    : start + DEFAULT_EVENT_HOURS * HOUR_MS;
  const iso = (value: number) => new Date(value).toISOString();
  return {
    start: iso(start),
    end: iso(end),
    countsUntil: iso(end + ENTRY_WINDOW_HOURS_AFTER_END * HOUR_MS),
    endCapped: endIsUsable && endsAt > maxEnd,
  };
}

/**
 * - `upcoming`: todavía no empezó.
 * - `live`: entre el inicio y el fin (el fin, recortado a 24 horas).
 * - `after`: terminó, pero un escaneo que suba tarde todavía cuenta: hasta
 *   6 horas después del fin.
 * - `closed`: los números ya no cambian.
 */
export type NightStatus = 'upcoming' | 'live' | 'after' | 'closed';

/**
 * El estado de un evento, o de varios juntos (los de una fecha): desde el
 * primer inicio hasta el último fin. Un evento sin fechas no tiene horario y
 * va como cerrado.
 */
export function nightStatus(
  events: EventDates | EventDates[],
  asOf: string | Date = new Date(),
): NightStatus {
  const schedules = (Array.isArray(events) ? events : [events])
    .map(nightSchedule)
    .filter((schedule) => schedule.start !== null);
  if (schedules.length === 0) return 'closed';
  const now = new Date(asOf).getTime();
  const time = (iso: string | null) => new Date(iso!).getTime();
  const start = Math.min(...schedules.map((item) => time(item.start)));
  const end = Math.max(...schedules.map((item) => time(item.end)));
  const countsUntil = Math.max(
    ...schedules.map((item) => time(item.countsUntil)),
  );
  if (now < start) return 'upcoming';
  if (now <= end) return 'live';
  if (now <= countsUntil) return 'after';
  return 'closed';
}

/**
 * Qué parte de `total` es `part`, como porcentaje entero (0 sin total). Todos
 * los porcentajes que se muestran salen de acá, para que 171 de 600 sea 29 %
 * en todas las pantallas.
 */
export function percentOf(part: number, total: number) {
  return total > 0 ? Math.round((part * 100) / total) : 0;
}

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

/** Una parte del total como porcentaje entero (ver percentOf): "71 %". */
export function formatShare(part: number, total: number) {
  return formatPercent(percentOf(part, total));
}

/** Un porcentaje (de 0 a 100), redondeado como percentOf. */
export function formatPercent(value: number) {
  return percentFormat.format(Math.round(value) / 100);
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

/** La fecha de hoy (YYYY-MM-DD), con el mismo corte de las 06:00 (ver nightKeyOf). */
export function todayNightKey(now = new Date()) {
  return nightKeyOf(now);
}

// ── Comparación con fechas anteriores ───────────────────────────────────────

/** Minutos de cada tramo de la curva de ingresos. */
export const ENTRY_CURVE_STEP_MINUTES = 15;

/**
 * Con qué se compara una fecha (lo arma `getBaseline` en nightMetrics):
 * hasta BASELINE_MAX_DATES fechas anteriores, cerradas, de otro día, con
 * BASELINE_MIN_ENTERED ingresos o más y de los últimos BASELINE_LOOKBACK_DAYS
 * días. Se prefieren las del mismo tipo (sólo invitaciones, o con venta).
 */
export type NightBaseline = {
  /** La fecha que se compara; `null` si sus eventos no tienen fechas. */
  nightKey: string | null;
  /** Si los eventos comparados son todos sólo con invitación. */
  invitationOnly: boolean;
  /**
   * Si las fechas elegidas son del mismo tipo. Si no hay ninguna del mismo
   * tipo, se compara con las del otro y va en `false`.
   */
  sameKind: boolean;
  /** Las fechas elegidas, de la más nueva a la más vieja. */
  dates: { key: string; startsAt: string; valid: number; entered: number }[];
  /**
   * La asistencia de cada fecha elegida (ingresaron / entradas, de 0 a 100,
   * sin redondear): promedio por fecha, mediana y cuartos. `null` sin fechas.
   */
  attendance: { mean: number; median: number; p25: number; p75: number } | null;
  /**
   * Por tramo de ENTRY_CURVE_STEP_MINUTES desde el inicio de la fecha: qué
   * parte de sus entradas ingresó en ese tramo, promedio por fecha (0 a 1).
   */
  curve: { offsetMinutes: number; share: number }[];
};

/**
 * Qué parte de sus entradas (0 a 1) había ingresado, en promedio por fecha,
 * a `minutes` minutos del inicio en las fechas de comparación. Dentro de un
 * tramo se interpola: a los 7 minutos de un tramo de 15 cuenta casi la mitad.
 */
export function expectedAt(
  baseline: Pick<NightBaseline, 'curve'>,
  minutes: number,
) {
  let share = 0;
  for (const step of baseline.curve) {
    const elapsed = minutes - step.offsetMinutes;
    if (elapsed <= 0) break;
    share += step.share * Math.min(1, elapsed / ENTRY_CURVE_STEP_MINUTES);
  }
  return share;
}

/**
 * Cómo viene la puerta contra las fechas de comparación, a `asOf`:
 * - `expectedShare`: qué parte de las entradas había ingresado a esta altura
 *   en esas fechas (0 a 1, ver expectedAt).
 * - `expected`: cuántos ingresos serían, con las entradas de esta fecha.
 * - `entered` y `difference`: los que ingresaron y cuántos de más (o de
 *   menos, en negativo) contra lo esperado.
 * - `percentOfExpected`: los que ingresaron contra lo esperado, en
 *   porcentaje entero (100 = el mismo ritmo); `null` si no se esperaba nadie.
 * `null` sin fechas de comparación o sin inicio.
 */
export function paceOf(
  baseline: Pick<NightBaseline, 'curve' | 'dates'>,
  tickets: { valid: number; entered: number },
  startsAt: string | null,
  asOf: string | Date,
) {
  if (!startsAt || baseline.dates.length === 0) return null;
  const minutes =
    (new Date(asOf).getTime() - new Date(startsAt).getTime()) / 60_000;
  const expectedShare = expectedAt(baseline, minutes);
  const expected = expectedShare * tickets.valid;
  return {
    minutes,
    expectedShare,
    expected,
    entered: tickets.entered,
    difference: tickets.entered - expected,
    percentOfExpected:
      expected > 0 ? percentOf(tickets.entered, expected) : null,
  };
}

// ── Asistencia de un rango de fechas ────────────────────────────────────────

/**
 * La asistencia de varias fechas juntas, ponderada: todos los que ingresaron
 * sobre todas las entradas (Σ ingresaron / Σ entradas), sólo con las fechas
 * cerradas, que ya no cambian. Las que están en curso (`live` o `after`) y
 * las que vienen se informan aparte y no entran en el porcentaje.
 */
export function rangeAttendance(
  dates: { status: NightStatus; valid: number; entered: number }[],
) {
  const closed = { dates: 0, valid: 0, entered: 0, percent: 0 };
  const open = { dates: 0, valid: 0, entered: 0 };
  const upcoming = { dates: 0, valid: 0 };
  for (const date of dates) {
    if (date.status === 'closed') {
      closed.dates += 1;
      closed.valid += date.valid;
      closed.entered += date.entered;
    } else if (date.status === 'upcoming') {
      upcoming.dates += 1;
      upcoming.valid += date.valid;
    } else {
      open.dates += 1;
      open.valid += date.valid;
      open.entered += date.entered;
    }
  }
  closed.percent = percentOf(closed.entered, closed.valid);
  return { closed, open, upcoming };
}

export type RangeAttendance = ReturnType<typeof rangeAttendance>;

/**
 * El pie de una tabla de fechas, con una sola asistencia para el rango (la de
 * rangeAttendance). Con alguna fecha sin cerrar, la fila "Fechas cerradas"
 * lleva el % y "Total" no (`totalPercent: null`): suma fechas que todavía
 * cambian. Con todas cerradas las dos filas serían iguales, así que va sólo
 * "Total", con el mismo % de las cerradas.
 */
export function rangeFooter(attendance: RangeAttendance) {
  const notClosed = attendance.open.dates + attendance.upcoming.dates;
  return {
    closedRow: attendance.closed.dates > 0 && notClosed > 0,
    totalPercent: notClosed === 0 ? attendance.closed.percent : null,
  };
}
