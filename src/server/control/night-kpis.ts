import {
  addDays,
  ENTRY_CURVE_STEP_MINUTES,
  ENTRY_WINDOW_HOURS_AFTER_END,
  type EventDates,
  expectedAt,
  type NightBaseline,
  nightKeyOf,
  nightKeyStart,
  nightSchedule,
  type NightStatus,
  nightStatus,
  paceOf,
  percentOf,
  type RangeAttendance,
  rangeAttendance,
} from '@/lib/night-stats';
import {
  entryCurve as moduleEntryCurve,
  type NightMetrics,
  sumNightMetrics,
} from '@/server/services/nightMetrics';

/**
 * Las cuentas de /control (el admin de una instalación) sobre las métricas
 * compartidas: qué eventos van en "Hoy", cómo viene cada uno contra sus
 * fechas anteriores y los totales del mes. Las definiciones (la fecha de un
 * evento, su estado, el ritmo, la asistencia de un rango, los porcentajes)
 * son las de '@/lib/night-stats', las mismas del panel de cada productora y
 * de Pluto. Acá no hay consultas: se prueba sin base.
 */

const HOUR_MS = 3_600_000;
const STEP_MS = ENTRY_CURVE_STEP_MINUTES * 60_000;

export { type NightStatus, nightStatus };

/**
 * Si el evento va en "Hoy" a `now`: los de la fecha de hoy (la del día en
 * Argentina, que cambia a las 06:00: ver nightKeyOf), en el estado que
 * estén, y los de otra fecha que siguen abiertos (`live` o `after`).
 */
export function isOnBoard(event: EventDates, now: Date) {
  const { start } = nightSchedule(event);
  if (start === null) return false;
  const status = nightStatus(event, now);
  return (
    status === 'live' ||
    status === 'after' ||
    nightKeyOf(start) === nightKeyOf(now)
  );
}

/**
 * El rango para pedir la agenda de "Hoy": desde el comienzo de la fecha de
 * hoy (o antes, para los abiertos de otra fecha) hasta el de la siguiente.
 * La agenda se guarda unos minutos y después se filtra con `isOnBoard`.
 */
export function boardAgendaRange(now: Date) {
  const today = nightKeyOf(now);
  const todayStart = nightKeyStart(today).getTime();
  const openSince = now.getTime() - ENTRY_WINDOW_HOURS_AFTER_END * HOUR_MS;
  return {
    from: new Date(Math.min(todayStart, openSince)).toISOString(),
    to: new Date(nightKeyStart(addDays(today, 1)).getTime() - 1).toISOString(),
  };
}

/**
 * - `ahead` / `behind`: va más rápido o más lento que sus fechas anteriores.
 * - `onTrack`: parecido (menos de 3 puntos o del 10 % de lo esperado).
 * - `tooEarly`: las dos cuentas son tan chicas que comparar es ruido.
 * Se compara lo que se muestra: los dos porcentajes ya redondeados.
 */
export type PaceKind = 'ahead' | 'onTrack' | 'behind' | 'tooEarly';

export const PACE_MIN_PERCENT = 5;

export function paceKind(current: number, expected: number): PaceKind {
  if (Math.max(current, expected) < PACE_MIN_PERCENT) return 'tooEarly';
  const difference = current - expected;
  if (Math.abs(difference) < Math.max(3, expected * 0.1)) return 'onTrack';
  return difference > 0 ? 'ahead' : 'behind';
}

/** Si el evento cobra entradas: si no, no se muestra lo recaudado. */
export function isPaidNight(metrics: Pick<NightMetrics, 'tickets' | 'raised'>) {
  return metrics.tickets.sold > 0 || metrics.raised > 0;
}

/** Lo que una tarjeta de "Hoy" muestra de un evento con datos. */
export type BoardNightNumbers = {
  valid: number;
  entered: number;
  pending: number;
  /** Ingresaron sobre entradas, entero (ver percentOf). */
  attendance: number;
  sold: number;
  raised: number;
  paid: boolean;
  firstEntryAt: string | null;
  lastEntryAt: string | null;
};

export function boardNumbers(metrics: NightMetrics): BoardNightNumbers {
  return {
    valid: metrics.tickets.valid,
    entered: metrics.tickets.entered,
    pending: metrics.tickets.pending,
    attendance: percentOf(metrics.tickets.entered, metrics.tickets.valid),
    sold: metrics.tickets.sold,
    raised: metrics.raised,
    paid: isPaidNight(metrics),
    firstEntryAt: metrics.firstEntryAt,
    lastEntryAt: metrics.lastEntryAt,
  };
}

/** Cómo viene un evento contra sus fechas anteriores (ver getBaseline). */
export type BoardComparison = {
  /** Con cuántas fechas anteriores se compara. */
  dates: number;
  /** Si son del mismo tipo (sólo invitaciones, o con venta). */
  sameKind: boolean;
  invitationOnly: boolean;
  /** En vivo: qué porcentaje de las entradas se esperaba adentro a esta hora. */
  expected: number | null;
  pace: PaceKind | null;
  /** La asistencia de esas fechas, promedio por fecha (0 a 100, sin redondear). */
  attendanceMean: number;
};

/**
 * La comparación de un evento, con la misma cuenta que el panel de la
 * productora: `paceOf` sobre la curva de sus fechas anteriores, sólo con el
 * evento en curso. `null` sin fechas para comparar.
 */
export function compareWithBaseline(
  tickets: { valid: number; entered: number },
  status: NightStatus,
  baseline: NightBaseline | null,
  startsAt: string | null,
  asOf: Date,
): BoardComparison | null {
  if (!baseline?.attendance || baseline.dates.length === 0) return null;
  const pace =
    status === 'live' ? paceOf(baseline, tickets, startsAt, asOf) : null;
  const expected = pace ? percentOf(pace.expectedShare, 1) : null;
  return {
    dates: baseline.dates.length,
    sameKind: baseline.sameKind,
    invitationOnly: baseline.invitationOnly,
    expected,
    pace:
      expected === null
        ? null
        : paceKind(percentOf(tickets.entered, tickets.valid), expected),
    attendanceMean: baseline.attendance.mean,
  };
}

export type BoardTotals = {
  /** Eventos en "Hoy" con datos, por estado. */
  nights: number;
  live: number;
  after: number;
  upcoming: number;
  closed: number;
  tenants: number;
  /**
   * Adentro, por llegar y asistencia: sólo de los eventos en curso (`live`).
   * Los que terminaron o todavía no empezaron no suman.
   */
  inside: number;
  pending: number;
  liveValid: number;
  /** `null` sin eventos en curso. */
  attendance: number | null;
  /** Las entradas de los eventos que todavía no empezaron, aparte. */
  upcomingValid: number;
};

/** Los totales de la instalación para "Hoy" (sólo eventos con datos). */
export function boardTotals(
  nights: { tenantSlug: string; status: NightStatus; metrics: NightMetrics }[],
): BoardTotals {
  const by = (status: NightStatus) =>
    nights.filter((night) => night.status === status);
  const live = sumNightMetrics(by('live').map((night) => night.metrics));
  const upcoming = sumNightMetrics(
    by('upcoming').map((night) => night.metrics),
  );

  return {
    nights: nights.length,
    live: by('live').length,
    after: by('after').length,
    upcoming: by('upcoming').length,
    closed: by('closed').length,
    tenants: new Set(nights.map((night) => night.tenantSlug)).size,
    inside: live.tickets.entered,
    pending: live.tickets.pending,
    liveValid: live.tickets.valid,
    attendance:
      by('live').length > 0
        ? percentOf(live.tickets.entered, live.tickets.valid)
        : null,
    upcomingValid: upcoming.tickets.valid,
  };
}

const STATUS_ORDER: Record<NightStatus, number> = {
  live: 0,
  upcoming: 1,
  after: 2,
  closed: 3,
};

/**
 * Orden de "Hoy": en curso y por empezar por hora de inicio; los que
 * terminaron, el más reciente primero.
 */
export function compareBoardNights(
  a: { status: NightStatus; schedule: EventDates },
  b: { status: NightStatus; schedule: EventDates },
) {
  if (a.status !== b.status) {
    return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
  }
  const { start: startA, end: endA } = nightSchedule(a.schedule);
  const { start: startB, end: endB } = nightSchedule(b.schedule);
  if (a.status === 'after' || a.status === 'closed') {
    return (endB ?? '').localeCompare(endA ?? '');
  }
  return (startA ?? '').localeCompare(startB ?? '');
}

/** Una fecha de una productora en el mes: todos sus eventos juntos. */
export type MonthDate = {
  tenantSlug: string;
  key: string;
  status: NightStatus;
  events: number;
  valid: number;
  entered: number;
  raised: number;
};

/**
 * Las fechas de cada productora (por nightKey), con su estado: el de todos
 * sus eventos juntos (ver nightStatus). Los eventos sin fechas no van.
 */
export function monthDates(
  nights: { tenantSlug: string; metrics: NightMetrics }[],
  now: Date,
): MonthDate[] {
  const byKey = new Map<
    string,
    { tenantSlug: string; key: string; list: NightMetrics[] }
  >();
  for (const { tenantSlug, metrics } of nights) {
    if (!metrics.nightKey) continue;
    const id = `${tenantSlug}:${metrics.nightKey}`;
    const date = byKey.get(id) ?? {
      tenantSlug,
      key: metrics.nightKey,
      list: [],
    };
    date.list.push(metrics);
    byKey.set(id, date);
  }
  return [...byKey.values()]
    .map(({ tenantSlug, key, list }) => {
      const totals = sumNightMetrics(list);
      return {
        tenantSlug,
        key,
        status: nightStatus(
          list.map((metrics) => metrics.event),
          now,
        ),
        events: list.length,
        valid: totals.tickets.valid,
        entered: totals.tickets.entered,
        raised: totals.raised,
      };
    })
    .sort(
      (a, b) =>
        a.key.localeCompare(b.key) || a.tenantSlug.localeCompare(b.tenantSlug),
    );
}

/** Lo que suman las fechas de un estado (cuántas, eventos y recaudado). */
export type MonthPart = { dates: number; events: number; raised: number };

export type TenantRanking = {
  tenantSlug: string;
  events: number;
  /** Entradas de todos sus eventos del mes, hechos y por venir. */
  valid: number;
  /** Asistencia de sus fechas cerradas (rangeAttendance); `null` sin ninguna. */
  attendance: number | null;
  raised: number;
};

export type MonthSummary = {
  /** La asistencia del mes: sólo las fechas cerradas (ver rangeAttendance). */
  attendance: RangeAttendance;
  closed: MonthPart;
  /** En curso o recién terminadas (`live` o `after`): todavía cambian. */
  open: MonthPart;
  upcoming: MonthPart;
  ranking: TenantRanking[];
};

function partOf(dates: MonthDate[]): MonthPart {
  return {
    dates: dates.length,
    events: dates.reduce((sum, date) => sum + date.events, 0),
    raised: dates.reduce((sum, date) => sum + date.raised, 0),
  };
}

/**
 * El resumen de un mes: los eventos que empiezan dentro de él (de las 06:00
 * del día 1 a las 06:00 del día 1 siguiente), agrupados en fechas. La
 * asistencia es la de las fechas cerradas; las abiertas y las que vienen se
 * cuentan aparte. Las productoras van ordenadas por entradas.
 */
export function monthSummary(
  nights: { tenantSlug: string; metrics: NightMetrics }[],
  now: Date,
): MonthSummary {
  const dates = monthDates(nights, now);

  const byTenant = new Map<string, MonthDate[]>();
  for (const date of dates) {
    byTenant.set(date.tenantSlug, [
      ...(byTenant.get(date.tenantSlug) ?? []),
      date,
    ]);
  }
  const ranking = [...byTenant.entries()]
    .map(([tenantSlug, list]): TenantRanking => {
      const { closed } = rangeAttendance(list);
      return {
        tenantSlug,
        events: list.reduce((sum, date) => sum + date.events, 0),
        valid: list.reduce((sum, date) => sum + date.valid, 0),
        attendance: closed.dates > 0 ? closed.percent : null,
        raised: list.reduce((sum, date) => sum + date.raised, 0),
      };
    })
    .sort(
      (a, b) =>
        b.valid - a.valid ||
        b.raised - a.raised ||
        a.tenantSlug.localeCompare(b.tenantSlug),
    );

  return {
    attendance: rangeAttendance(dates),
    closed: partOf(dates.filter((date) => date.status === 'closed')),
    open: partOf(
      dates.filter((date) => date.status === 'live' || date.status === 'after'),
    ),
    upcoming: partOf(dates.filter((date) => date.status === 'upcoming')),
    ranking,
  };
}

export type EntryCurvePoint = {
  at: string;
  entries: number;
  cumulative: number;
  /** Cuántos se esperaban adentro al final del tramo; `null` sin comparación. */
  expected: number | null;
};

/**
 * La curva de ingresos de un evento por tramos de ENTRY_CURVE_STEP_MINUTES
 * desde su inicio (los mismos tramos del panel de la productora), acumulada,
 * con lo esperado según sus fechas anteriores (`expectedAt` por sus
 * entradas). Con `until` (un evento en curso) llega hasta ese momento aunque
 * no haya entrado nadie.
 */
export function entryCurvePoints(
  metrics: Pick<NightMetrics, 'entriesPerMinute' | 'tickets'>,
  startsAt: string,
  baseline: Pick<NightBaseline, 'curve' | 'dates'> | null,
  until: string | null = null,
): EntryCurvePoint[] {
  const { perStep } = moduleEntryCurve(metrics.entriesPerMinute, startsAt);
  const base = new Date(startsAt).getTime();
  const indexes = perStep.map(
    (step) => step.offsetMinutes / ENTRY_CURVE_STEP_MINUTES,
  );
  if (until && new Date(until).getTime() > base) {
    indexes.push(Math.floor((new Date(until).getTime() - base) / STEP_MS));
  }
  if (indexes.length === 0) return [];
  const reference =
    baseline && baseline.dates.length > 0 && metrics.tickets.valid > 0
      ? baseline
      : null;
  if (reference) indexes.push(0);

  const entriesAt = new Map(
    perStep.map((step) => [
      step.offsetMinutes / ENTRY_CURVE_STEP_MINUTES,
      step.entries,
    ]),
  );
  const first = Math.min(...indexes);
  const last = Math.max(...indexes);
  const points: EntryCurvePoint[] = [];
  let cumulative = 0;
  for (let index = first; index <= last; index++) {
    const entries = entriesAt.get(index) ?? 0;
    cumulative += entries;
    points.push({
      at: new Date(base + index * STEP_MS).toISOString(),
      entries,
      cumulative,
      expected: reference
        ? Math.round(
            expectedAt(reference, (index + 1) * ENTRY_CURVE_STEP_MINUTES) *
              metrics.tickets.valid,
          )
        : null,
    });
  }
  return points;
}
