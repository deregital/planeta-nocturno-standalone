import {
  attendanceRate,
  type NightMetrics,
  sumNightMetrics,
} from '@/server/services/nightMetrics';

/**
 * Las cuentas de /control (el admin de una instalación) sobre las métricas de
 * la noche: qué noches van en "Esta noche", en qué estado está cada una, cómo
 * viene contra las noches anteriores de su productora y los totales del mes.
 * Todo sale de `NightMetrics`, así que da lo mismo que Pluto y que el panel de
 * cada productora. Acá no hay consultas: se prueban sin base.
 */

/** "Esta noche" muestra las que empiezan en las próximas horas… */
export const BOARD_HOURS_AHEAD = 18;
/** …y las que terminaron hace poco (para mirarlas a la mañana siguiente). */
export const BOARD_HOURS_AFTER_END = 8;
/**
 * Una noche dura a lo sumo esto para el tablero: un fin mal cargado (el mes
 * equivocado) no la deja "en curso" por semanas. Pluto usa el mismo tope.
 */
export const MAX_NIGHT_HOURS = 24;

/** Con cuántas noches anteriores se arma "lo esperado", como mucho. */
export const REFERENCE_MAX_NIGHTS = 6;
/** Cuánto para atrás se buscan esas noches. */
export const REFERENCE_LOOKBACK_DAYS = 120;
/** Noches más chicas o casi vacías (pruebas) no sirven para comparar. */
export const REFERENCE_MIN_VALID = 30;
export const REFERENCE_MIN_ATTENDANCE = 10;
/** La curva esperada va de 6 h antes del inicio a 18 h después, cada 10 min. */
export const CURVE_FROM_MIN = -6 * 60;
export const CURVE_TO_MIN = 18 * 60;
export const CURVE_STEP_MIN = 10;

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

export type NightSchedule = { startingDate: string; endingDate: string };

/**
 * - `upcoming`: todavía no empezó y nadie entró.
 * - `live`: empezó (o ya entró gente) y no terminó.
 * - `closed`: pasó su fin (con el tope de MAX_NIGHT_HOURS).
 */
export type NightStatus = 'upcoming' | 'live' | 'closed';

/** El fin de la noche para el tablero: el cargado, con el tope de MAX_NIGHT_HOURS. */
export function boardNightEnd({ startingDate, endingDate }: NightSchedule) {
  const start = new Date(startingDate).getTime();
  const end = new Date(endingDate).getTime();
  const capped = start + MAX_NIGHT_HOURS * HOUR_MS;
  return new Date(end > start ? Math.min(end, capped) : capped);
}

export function nightStatus(
  schedule: NightSchedule,
  entered: number,
  now: Date,
): NightStatus {
  if (now > boardNightEnd(schedule)) return 'closed';
  if (now >= new Date(schedule.startingDate) || entered > 0) return 'live';
  return 'upcoming';
}

/** Si la noche va en "Esta noche" a esta hora. */
export function isOnBoard(schedule: NightSchedule, now: Date) {
  const start = new Date(schedule.startingDate).getTime();
  return (
    start <= now.getTime() + BOARD_HOURS_AHEAD * HOUR_MS &&
    boardNightEnd(schedule).getTime() >=
      now.getTime() - BOARD_HOURS_AFTER_END * HOUR_MS
  );
}

/**
 * El rango para pedir la agenda del tablero, con margen: la agenda se guarda
 * unos minutos y después se filtra con `isOnBoard` a la hora de cada vuelta.
 */
export function boardAgendaRange(now: Date, marginMinutes = 15) {
  const margin = marginMinutes * MINUTE_MS;
  return {
    from: new Date(
      now.getTime() - BOARD_HOURS_AFTER_END * HOUR_MS - margin,
    ).toISOString(),
    to: new Date(
      now.getTime() + BOARD_HOURS_AHEAD * HOUR_MS + margin,
    ).toISOString(),
  };
}

/** Lo que se esperaba según las noches anteriores de la productora. */
export type ReferenceCurve = {
  /** Cuántas noches anteriores entran en el promedio. */
  nights: number;
  /** Con qué asistencia cerraron, en promedio (0 a 100). */
  finalRate: number;
  /**
   * La asistencia promedio (0 a 100) a cada paso desde el inicio: el primero
   * es CURVE_FROM_MIN y cada uno suma CURVE_STEP_MIN.
   */
  rates: number[];
};

const CURVE_STEPS = (CURVE_TO_MIN - CURVE_FROM_MIN) / CURVE_STEP_MIN + 1;

/** Si una noche anterior sirve para comparar: fechas bien cargadas y gente. */
export function isUsableReference(metrics: NightMetrics) {
  return (
    metrics.event.startingDate !== null &&
    metrics.entryWindow.fallback === null &&
    metrics.tickets.valid >= REFERENCE_MIN_VALID &&
    attendanceRate(metrics.tickets) >= REFERENCE_MIN_ATTENDANCE
  );
}

/**
 * Qué parte de las entradas ya había ingresado a cada paso desde el inicio
 * (0 a 100), según la curva por minuto de la noche.
 */
export function attendanceCurve(metrics: NightMetrics) {
  const start = new Date(metrics.event.startingDate!).getTime();
  const rates = new Array<number>(CURVE_STEPS).fill(0);
  if (metrics.tickets.valid === 0) return rates;

  const minutes = metrics.entriesPerMinute
    .map((point) => ({
      offset: (new Date(point.minute).getTime() - start) / MINUTE_MS,
      entries: point.entries,
    }))
    .sort((a, b) => a.offset - b.offset);

  let index = 0;
  let cumulative = 0;
  for (let step = 0; step < CURVE_STEPS; step++) {
    const offset = CURVE_FROM_MIN + step * CURVE_STEP_MIN;
    while (index < minutes.length && minutes[index].offset <= offset) {
      cumulative += minutes[index].entries;
      index++;
    }
    rates[step] = (cumulative / metrics.tickets.valid) * 100;
  }
  return rates;
}

/**
 * El promedio de las noches anteriores que sirven, de la más nueva a la más
 * vieja y hasta REFERENCE_MAX_NIGHTS. `null` si no hay ninguna.
 */
export function buildReferenceCurve(
  previous: NightMetrics[],
): ReferenceCurve | null {
  const usable = previous
    .filter(isUsableReference)
    .sort((a, b) => b.event.startingDate!.localeCompare(a.event.startingDate!))
    .slice(0, REFERENCE_MAX_NIGHTS);
  if (usable.length === 0) return null;

  const rates = new Array<number>(CURVE_STEPS).fill(0);
  for (const metrics of usable) {
    attendanceCurve(metrics).forEach((rate, step) => {
      rates[step] += rate / usable.length;
    });
  }
  const finalRate =
    usable.reduce((sum, metrics) => sum + attendanceRate(metrics.tickets), 0) /
    usable.length;

  return { nights: usable.length, finalRate, rates };
}

/** La asistencia esperada a tantos minutos del inicio (interpolada). */
export function expectedRateAt(
  curve: ReferenceCurve,
  minutesSinceStart: number,
) {
  const position = (minutesSinceStart - CURVE_FROM_MIN) / CURVE_STEP_MIN;
  if (position <= 0) return curve.rates[0];
  if (position >= curve.rates.length - 1) return curve.rates.at(-1)!;
  const lower = Math.floor(position);
  const weight = position - lower;
  return curve.rates[lower] * (1 - weight) + curve.rates[lower + 1] * weight;
}

/**
 * - `ahead` / `behind`: va más rápido o más lento que las noches anteriores.
 * - `onTrack`: parecido (menos de 3 puntos o del 10 % de lo esperado).
 * - `tooEarly`: las dos cuentas son tan chicas que comparar es ruido.
 */
export type PaceKind = 'ahead' | 'onTrack' | 'behind' | 'tooEarly';

export const PACE_MIN_RATE = 5;

export function paceOf(current: number, expected: number): PaceKind {
  if (Math.max(current, expected) < PACE_MIN_RATE) return 'tooEarly';
  const difference = current - expected;
  if (Math.abs(difference) < Math.max(3, expected * 0.1)) return 'onTrack';
  return difference > 0 ? 'ahead' : 'behind';
}

/** Si la noche cobra entradas: si no, no se muestra el recaudado. */
export function isPaidNight(metrics: Pick<NightMetrics, 'tickets' | 'raised'>) {
  return metrics.tickets.sold > 0 || metrics.raised > 0;
}

/** Lo que una tarjeta de "Esta noche" muestra de una noche con datos. */
export type BoardNightNumbers = {
  valid: number;
  entered: number;
  pending: number;
  attendance: number;
  sold: number;
  raised: number;
  paid: boolean;
  firstEntryAt: string | null;
  lastEntryAt: string | null;
};

export type BoardComparison = {
  /** Contra cuántas noches anteriores. */
  nights: number;
  /** En una noche en curso: lo esperado a esta hora (0 a 100). */
  expected: number | null;
  pace: PaceKind | null;
  /** Con qué asistencia cerraron las anteriores, en promedio. */
  finalRate: number;
};

export function boardNumbers(metrics: NightMetrics): BoardNightNumbers {
  return {
    valid: metrics.tickets.valid,
    entered: metrics.tickets.entered,
    pending: metrics.tickets.pending,
    attendance: attendanceRate(metrics.tickets),
    sold: metrics.tickets.sold,
    raised: metrics.raised,
    paid: isPaidNight(metrics),
    firstEntryAt: metrics.firstEntryAt,
    lastEntryAt: metrics.lastEntryAt,
  };
}

export function compareWithReference(
  metrics: NightMetrics,
  status: NightStatus,
  reference: ReferenceCurve | null,
  now: Date,
): BoardComparison | null {
  if (!reference || status === 'upcoming' || !metrics.event.startingDate) {
    return null;
  }
  if (status === 'closed') {
    return {
      nights: reference.nights,
      expected: null,
      pace: null,
      finalRate: reference.finalRate,
    };
  }
  const minutes =
    (now.getTime() - new Date(metrics.event.startingDate).getTime()) /
    MINUTE_MS;
  const expected = expectedRateAt(reference, minutes);
  return {
    nights: reference.nights,
    expected,
    pace: paceOf(attendanceRate(metrics.tickets), expected),
    finalRate: reference.finalRate,
  };
}

export type BoardTotals = {
  nights: number;
  live: number;
  upcoming: number;
  closed: number;
  tenants: number;
  valid: number;
  entered: number;
  /** Las que todavía pueden llegar: de noches en curso o por empezar. */
  pending: number;
  /** Asistencia de las noches que ya empezaron. */
  attendance: number;
  /** Lo que ya entró en las noches en curso. */
  insideLive: number;
};

/** Los totales de la instalación para "Esta noche" (sólo noches con datos). */
export function boardTotals(
  nights: { tenantSlug: string; status: NightStatus; metrics: NightMetrics }[],
): BoardTotals {
  const by = (status: NightStatus) =>
    nights.filter((night) => night.status === status);
  const all = sumNightMetrics(nights.map((night) => night.metrics));
  const started = sumNightMetrics(
    nights
      .filter((night) => night.status !== 'upcoming')
      .map((night) => night.metrics),
  );
  const open = sumNightMetrics(
    nights
      .filter((night) => night.status !== 'closed')
      .map((night) => night.metrics),
  );
  const live = sumNightMetrics(by('live').map((night) => night.metrics));

  return {
    nights: nights.length,
    live: by('live').length,
    upcoming: by('upcoming').length,
    closed: by('closed').length,
    tenants: new Set(nights.map((night) => night.tenantSlug)).size,
    valid: all.tickets.valid,
    entered: all.tickets.entered,
    pending: open.tickets.pending,
    attendance: attendanceRate(started.tickets),
    insideLive: live.tickets.entered,
  };
}

const STATUS_ORDER: Record<NightStatus, number> = {
  live: 0,
  upcoming: 1,
  closed: 2,
};

/**
 * Orden del tablero: en curso y por empezar por hora de inicio; las
 * terminadas, la más reciente primero.
 */
export function compareBoardNights(
  a: { status: NightStatus; schedule: NightSchedule },
  b: { status: NightStatus; schedule: NightSchedule },
) {
  if (a.status !== b.status) {
    return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
  }
  if (a.status === 'closed') {
    return (
      boardNightEnd(b.schedule).getTime() - boardNightEnd(a.schedule).getTime()
    );
  }
  return a.schedule.startingDate.localeCompare(b.schedule.startingDate);
}

export type PeriodTotals = {
  nights: number;
  /** Cuántas de esas noches siguen en curso. */
  live: number;
  valid: number;
  entered: number;
  attendance: number;
  raised: number;
};

/** El estado de una noche a partir de sus métricas (sin fin: dura el tope). */
export function metricsStatus(metrics: NightMetrics, now: Date): NightStatus {
  const startingDate = metrics.event.startingDate!;
  return nightStatus(
    { startingDate, endingDate: metrics.event.endingDate ?? startingDate },
    metrics.tickets.entered,
    now,
  );
}

function periodTotals(list: NightMetrics[], now: Date): PeriodTotals {
  const totals = sumNightMetrics(list);
  return {
    nights: list.length,
    live: list.filter((metrics) => metricsStatus(metrics, now) === 'live')
      .length,
    valid: totals.tickets.valid,
    entered: totals.tickets.entered,
    attendance: attendanceRate(totals.tickets),
    raised: totals.raised,
  };
}

export type TenantRanking = {
  tenantSlug: string;
  nights: number;
  /** Entradas de todas las noches del mes, hechas y por venir. */
  valid: number;
  /** Asistencia de las noches que ya empezaron; `null` si ninguna empezó. */
  attendance: number | null;
  raised: number;
};

export type MonthSummary = {
  /** Las noches del mes que ya empezaron (también las que siguen en curso). */
  past: PeriodTotals;
  /** Las que todavía no: lo vendido hasta ahora. */
  upcoming: PeriodTotals;
  ranking: TenantRanking[];
};

/**
 * El resumen de un mes: las noches que empiezan dentro de él (como cuentan los
 * rangos en todas las pantallas), separadas en lo que pasó y lo que viene, y
 * las productoras ordenadas por entradas.
 */
export function monthSummary(
  nights: { tenantSlug: string; metrics: NightMetrics }[],
  now: Date,
): MonthSummary {
  const started = (night: { metrics: NightMetrics }) =>
    metricsStatus(night.metrics, now) !== 'upcoming';
  const dated = nights.filter((night) => night.metrics.event.startingDate);

  const byTenant = new Map<string, typeof dated>();
  for (const night of dated) {
    byTenant.set(night.tenantSlug, [
      ...(byTenant.get(night.tenantSlug) ?? []),
      night,
    ]);
  }
  const ranking = [...byTenant.entries()]
    .map(([tenantSlug, list]): TenantRanking => {
      const all = sumNightMetrics(list.map((night) => night.metrics));
      const done = list.filter(started);
      return {
        tenantSlug,
        nights: list.length,
        valid: all.tickets.valid,
        attendance:
          done.length > 0
            ? attendanceRate(
                sumNightMetrics(done.map((night) => night.metrics)).tickets,
              )
            : null,
        raised: all.raised,
      };
    })
    .sort(
      (a, b) =>
        b.valid - a.valid ||
        b.raised - a.raised ||
        a.tenantSlug.localeCompare(b.tenantSlug),
    );

  return {
    past: periodTotals(
      dated.filter(started).map((night) => night.metrics),
      now,
    ),
    upcoming: periodTotals(
      dated.filter((night) => !started(night)).map((night) => night.metrics),
      now,
    ),
    ranking,
  };
}

/** La curva de ingresos de una noche, acumulada cada `stepMinutes`. */
export function entryCurve(
  metrics: NightMetrics,
  reference: ReferenceCurve | null,
  stepMinutes = 10,
) {
  const points = metrics.entriesPerMinute;
  if (points.length === 0 || !metrics.event.startingDate) return [];

  const step = stepMinutes * MINUTE_MS;
  const start = new Date(metrics.event.startingDate).getTime();
  const first = new Date(points[0].minute).getTime();
  const last = new Date(points.at(-1)!.minute).getTime();
  const from = Math.floor(Math.min(first, start) / step) * step;
  const to = Math.ceil((last + MINUTE_MS) / step) * step;

  const curve: {
    at: string;
    entries: number;
    cumulative: number;
    expected: number | null;
  }[] = [];
  let index = 0;
  let cumulative = 0;
  for (let bucket = from; bucket < to; bucket += step) {
    let entries = 0;
    while (
      index < points.length &&
      new Date(points[index].minute).getTime() < bucket + step
    ) {
      entries += points[index].entries;
      index++;
    }
    cumulative += entries;
    const end = bucket + step;
    curve.push({
      at: new Date(bucket).toISOString(),
      entries,
      cumulative,
      expected: reference
        ? Math.round(
            (expectedRateAt(reference, (end - start) / MINUTE_MS) / 100) *
              metrics.tickets.valid,
          )
        : null,
    });
  }
  return curve;
}
