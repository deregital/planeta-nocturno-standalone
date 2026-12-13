/**
 * Las cuentas de /control sobre las métricas compartidas (night-kpis.ts): qué
 * eventos van en "Hoy" y en qué estado, el ritmo contra las fechas
 * anteriores (con la misma cuenta del panel de la productora), los totales de
 * "Hoy" y del mes, la fecha de las 06:00 en el calendario, la curva y el
 * caché de la agenda. Sin base: las métricas se arman a mano.
 *
 *   npm run test:control-kpis
 */
import type { NightMetrics } from '@/server/services/nightMetrics';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  monthGrid,
  monthRange,
} from '@/app/control/(protected)/calendar/calendar-params';
import { hourTicks, niceTicks } from '@/components/control/nice-ticks';
import {
  type NightBaseline,
  nightKeyOf,
  nightKeyStart,
  nightStatus,
  paceOf,
  percentOf,
  rangeAttendance,
} from '@/lib/night-stats';
import {
  boardAgendaRange,
  boardTotals,
  compareBoardNights,
  compareWithBaseline,
  entryCurvePoints,
  isOnBoard,
  isPaidNight,
  monthDates,
  monthSummary,
  paceKind,
} from '@/server/control/night-kpis';
import { entryCurve } from '@/server/services/nightMetrics';
import { createTtlCache } from '@/server/utils/ttl-cache';

// Viernes 4/12 a las 22:00 en Argentina: la fecha de hoy es el 4/12 hasta
// las 06:00 del sábado.
const NOW = new Date('2026-12-05T01:00:00.000Z');
const HOUR = 3_600_000;
const iso = (offsetHours: number, from = NOW) =>
  new Date(from.getTime() + offsetHours * HOUR).toISOString();
/** Una hora de Argentina (UTC−3) como ISO. */
const ar = (local: string) => new Date(`${local}:00.000-03:00`).toISOString();

let nextId = 0;

/** Métricas de un evento: `curve` son [minutos desde el inicio, ingresos]. */
function night({
  start = iso(-1),
  end = iso(5, new Date(start)),
  valid = 100,
  sold = valid,
  raised = 0,
  curve = [],
  scannedOutsideWindow = 0,
}: {
  start?: string;
  end?: string | null;
  valid?: number;
  sold?: number;
  raised?: number;
  curve?: [number, number][];
  scannedOutsideWindow?: number;
} = {}): NightMetrics {
  nextId += 1;
  const entered = curve.reduce((sum, [, entries]) => sum + entries, 0);
  const minute = (offset: number) =>
    new Date(new Date(start).getTime() + offset * 60_000).toISOString();
  const event = {
    id: `event-${nextId}`,
    slug: `evento-${nextId}`,
    name: `Evento ${nextId}`,
    startingDate: start,
    endingDate: end,
    inviteCondition: 'TRADITIONAL' as const,
  };
  return {
    event,
    asOf: NOW.toISOString(),
    nightKey: nightKeyOf(start),
    status: nightStatus(event, NOW),
    entryWindow: { from: null, to: null, fallback: null, endCapped: false },
    tickets: {
      valid,
      sold,
      entered,
      pending: valid - entered - scannedOutsideWindow,
      scannedOutsideWindow,
    },
    organizers: { valid: 5, entered: 3 },
    unpaid: { mercadoPago: 0, transfer: 0, checkout: 0, other: 0 },
    raised,
    raisedUnallocated: 0,
    firstEntryAt: curve.length ? minute(curve[0][0]) : null,
    lastEntryAt: curve.length ? minute(curve.at(-1)![0]) : null,
    byTicketType: [],
    byOrganizer: [],
    byGender: [],
    entriesPerMinute: curve.map(([offset, entries]) => ({
      minute: minute(offset),
      entries,
    })),
  };
}

const schedule = (startingDate: string, endingDate: string) => ({
  startingDate,
  endingDate,
});

describe('qué va en "Hoy"', () => {
  it('los de la fecha de hoy en cualquier estado, y los abiertos de otra fecha', () => {
    // En curso.
    assert.equal(isOnBoard(schedule(iso(-1), iso(5)), NOW), true);
    // Empieza a la 01:00 del sábado: es de la fecha del viernes.
    assert.equal(
      isOnBoard(schedule(ar('2026-12-05T01:00'), ar('2026-12-05T07:00')), NOW),
      true,
    );
    // La matiné del sábado es de mañana.
    assert.equal(
      isOnBoard(schedule(ar('2026-12-05T11:00'), ar('2026-12-05T15:00')), NOW),
      false,
    );
    // Terminó a la tarde, pero es de hoy.
    assert.equal(
      isOnBoard(schedule(ar('2026-12-04T11:00'), ar('2026-12-04T15:00')), NOW),
      true,
    );
    // De la fecha del jueves (empezó a las 02:00 del viernes), terminó hace
    // un rato y todavía pueden subir escaneos: va, como `after`.
    const late = schedule(ar('2026-12-04T02:00'), ar('2026-12-04T20:00'));
    assert.equal(nightStatus(late, NOW), 'after');
    assert.equal(isOnBoard(late, NOW), true);
    // De la fecha del jueves y cerrado: no va.
    assert.equal(
      isOnBoard(schedule(ar('2026-12-04T01:00'), ar('2026-12-04T05:00')), NOW),
      false,
    );
    // Empezó hace 3 días con el fin en otro mes: el tope de 24 h lo cierra.
    assert.equal(isOnBoard(schedule(iso(-72), iso(24 * 30)), NOW), false);
  });

  it('la fecha cambia a las 06:00', () => {
    const saturdayNight = schedule(
      ar('2026-12-05T23:00'),
      ar('2026-12-06T05:00'),
    );
    assert.equal(
      isOnBoard(saturdayNight, new Date(ar('2026-12-05T05:59'))),
      false,
    );
    assert.equal(
      isOnBoard(saturdayNight, new Date(ar('2026-12-05T06:00'))),
      true,
    );
  });

  it('la agenda que se pide cubre todo lo que va', () => {
    const range = boardAgendaRange(NOW);
    assert.equal(range.from, nightKeyStart('2026-12-04').toISOString());
    assert.equal(
      range.to,
      new Date(nightKeyStart('2026-12-05').getTime() - 1).toISOString(),
    );
    // Como getCalendarEvents: se superpone con el rango.
    const overlaps = ({
      startingDate,
      endingDate,
    }: ReturnType<typeof schedule>) =>
      startingDate <= range.to && endingDate >= range.from;
    for (const event of [
      schedule(iso(-1), iso(5)),
      schedule(ar('2026-12-05T01:00'), ar('2026-12-05T07:00')),
      schedule(ar('2026-12-04T06:00'), ar('2026-12-04T09:00')),
      schedule(ar('2026-12-04T02:00'), ar('2026-12-04T20:00')),
    ]) {
      assert.equal(isOnBoard(event, NOW), true);
      assert.equal(overlaps(event), true);
    }
  });
});

describe('ritmo contra las fechas anteriores', () => {
  // Tres fechas que entraron parejo: un 20 % de las entradas en cada tramo
  // de 15 minutos desde el inicio, y cerraron en 80 % en promedio.
  const baseline: NightBaseline = {
    nightKey: '2026-12-04',
    invitationOnly: false,
    sameKind: true,
    dates: [
      { key: '2026-11-27', startsAt: iso(-169), valid: 100, entered: 80 },
      { key: '2026-11-20', startsAt: iso(-337), valid: 100, entered: 75 },
      { key: '2026-11-13', startsAt: iso(-505), valid: 100, entered: 85 },
    ],
    attendance: { mean: 80, median: 80, p25: 77.5, p75: 82.5 },
    curve: [0, 15, 30, 45].map((offsetMinutes) => ({
      offsetMinutes,
      share: 0.2,
    })),
  };
  const startsAt = iso(-0.5); // empezó hace 30 minutos: se esperaba el 40 %
  const compare = (entered: number, status = 'live' as const) =>
    compareWithBaseline(
      { valid: 100, entered },
      status,
      baseline,
      startsAt,
      NOW,
    );

  it('lo esperado es el de paceOf, el mismo del panel de la productora', () => {
    const pace = paceOf(baseline, { valid: 100, entered: 50 }, startsAt, NOW)!;
    assert.equal(compare(50)?.expected, percentOf(pace.expectedShare, 1));
    assert.equal(compare(50)?.expected, 40);
    assert.equal(compare(50)?.dates, 3);
    assert.equal(compare(50)?.attendanceMean, 80);
  });

  it('dice si viene más rápido, igual o más lento', () => {
    assert.equal(compare(50)?.pace, 'ahead');
    assert.equal(compare(42)?.pace, 'onTrack');
    assert.equal(compare(20)?.pace, 'behind');
    assert.equal(paceKind(2, 4), 'tooEarly');
    assert.equal(paceKind(60, 55), 'onTrack'); // menos del 10 % de lo esperado
    assert.equal(paceKind(62, 55), 'ahead');
  });

  it('sólo en curso: terminado o por empezar, sólo el promedio', () => {
    for (const status of ['after', 'closed', 'upcoming'] as const) {
      const comparison = compareWithBaseline(
        { valid: 100, entered: 70 },
        status,
        baseline,
        startsAt,
        NOW,
      );
      assert.equal(comparison?.expected, null);
      assert.equal(comparison?.pace, null);
      assert.equal(comparison?.attendanceMean, 80);
    }
  });

  it('sin fechas anteriores no compara', () => {
    assert.equal(
      compareWithBaseline(
        { valid: 100, entered: 50 },
        'live',
        { ...baseline, dates: [], attendance: null, curve: [] },
        startsAt,
        NOW,
      ),
      null,
    );
    assert.equal(
      compareWithBaseline(
        { valid: 100, entered: 50 },
        'live',
        null,
        startsAt,
        NOW,
      ),
      null,
    );
  });

  it('avisa si compara con fechas del otro tipo', () => {
    const other = compareWithBaseline(
      { valid: 100, entered: 50 },
      'live',
      { ...baseline, invitationOnly: true, sameKind: false },
      startsAt,
      NOW,
    );
    assert.equal(other?.sameKind, false);
    assert.equal(other?.invitationOnly, true);
  });
});

describe('totales de "Hoy"', () => {
  const at = (
    status: ReturnType<typeof nightStatus>,
    metrics: NightMetrics,
    tenantSlug = 'alfa',
  ) => ({
    tenantSlug,
    status,
    metrics,
  });

  it('adentro, por llegar y asistencia sólo de los eventos en curso', () => {
    const totals = boardTotals([
      at('live', night({ valid: 40, curve: [[0, 20]] })),
      at('live', night({ valid: 10, curve: [[0, 5]] }), 'beta'),
      // Terminados: no suman, aunque les falte gente.
      at('after', night({ valid: 30, curve: [[0, 25]] })),
      at('closed', night({ valid: 10, curve: [[0, 8]] }), 'beta'),
      // Por empezar: van aparte.
      at('upcoming', night({ valid: 6 }), 'beta'),
      at('upcoming', night({ valid: 4 }), 'gamma'),
    ]);
    assert.equal(totals.inside, 25);
    assert.equal(totals.pending, 20 + 5);
    assert.equal(totals.liveValid, 50);
    assert.equal(totals.attendance, percentOf(25, 50));
    assert.equal(totals.upcomingValid, 10);
    assert.deepEqual(
      [
        totals.nights,
        totals.live,
        totals.after,
        totals.closed,
        totals.upcoming,
      ],
      [6, 2, 1, 1, 2],
    );
    assert.equal(totals.tenants, 3);
  });

  it('sin eventos en curso no hay asistencia', () => {
    const totals = boardTotals([
      at('closed', night({ valid: 10, curve: [[0, 8]] })),
      at('upcoming', night({ valid: 6 })),
    ]);
    assert.equal(totals.attendance, null);
    assert.equal(totals.inside, 0);
    assert.equal(totals.pending, 0);
    assert.equal(totals.upcomingValid, 6);
    assert.equal(boardTotals([]).attendance, null);
  });

  it('ordena en curso, por empezar y terminados (el último primero)', () => {
    const items = [
      {
        id: 'cerrado',
        status: 'closed' as const,
        schedule: schedule(iso(-12), iso(-8)),
      },
      {
        id: 'mas-tarde',
        status: 'upcoming' as const,
        schedule: schedule(iso(3), iso(8)),
      },
      {
        id: 'tardios',
        status: 'after' as const,
        schedule: schedule(iso(-6), iso(-1)),
      },
      {
        id: 'en-curso',
        status: 'live' as const,
        schedule: schedule(iso(-1), iso(4)),
      },
      {
        id: 'antes',
        status: 'upcoming' as const,
        schedule: schedule(iso(1), iso(6)),
      },
      {
        id: 'cerrado-despues',
        status: 'closed' as const,
        schedule: schedule(iso(-11), iso(-7)),
      },
    ];
    assert.deepEqual(
      items.sort(compareBoardNights).map((item) => item.id),
      [
        'en-curso',
        'antes',
        'mas-tarde',
        'tardios',
        'cerrado-despues',
        'cerrado',
      ],
    );
  });
});

describe('resumen del mes', () => {
  const nights = [
    // Alfa: una fecha con dos eventos (el de la 01:00 es del día anterior)…
    {
      tenantSlug: 'alfa',
      metrics: night({
        start: ar('2026-12-01T23:00'),
        valid: 100,
        curve: [[10, 80]],
        raised: 1_000_000,
      }),
    },
    {
      tenantSlug: 'alfa',
      metrics: night({
        start: ar('2026-12-02T01:00'),
        valid: 50,
        curve: [[10, 30]],
      }),
    },
    // …y uno en curso.
    {
      tenantSlug: 'alfa',
      metrics: night({ valid: 40, curve: [[10, 20]], raised: 400_000 }),
    },
    // Beta: una cerrada con poca gente y una que viene.
    {
      tenantSlug: 'beta',
      metrics: night({
        start: ar('2026-12-02T21:00'),
        valid: 10,
        curve: [[0, 1]],
        raised: 100_000,
      }),
    },
    {
      tenantSlug: 'beta',
      metrics: night({
        start: ar('2026-12-12T22:00'),
        valid: 6,
        raised: 60_000,
      }),
    },
  ];

  it('agrupa en fechas con el corte de las 06:00', () => {
    const dates = monthDates(nights, NOW);
    assert.deepEqual(
      dates.map((date) => [
        date.tenantSlug,
        date.key,
        date.status,
        date.events,
      ]),
      [
        ['alfa', '2026-12-01', 'closed', 2],
        ['beta', '2026-12-02', 'closed', 1],
        ['alfa', '2026-12-04', 'live', 1],
        ['beta', '2026-12-12', 'upcoming', 1],
      ],
    );
  });

  it('la asistencia es la de las fechas cerradas; las abiertas, aparte', () => {
    const summary = monthSummary(nights, NOW);
    assert.deepEqual(
      summary.attendance,
      rangeAttendance(monthDates(nights, NOW)),
    );
    assert.deepEqual(summary.attendance.closed, {
      dates: 2,
      valid: 160,
      entered: 111,
      percent: percentOf(111, 160),
    });
    assert.deepEqual(summary.attendance.open, {
      dates: 1,
      valid: 40,
      entered: 20,
    });
    assert.deepEqual(summary.attendance.upcoming, { dates: 1, valid: 6 });
    assert.deepEqual(summary.closed, {
      dates: 2,
      events: 3,
      raised: 1_100_000,
    });
    assert.deepEqual(summary.open, { dates: 1, events: 1, raised: 400_000 });
    assert.deepEqual(summary.upcoming, { dates: 1, events: 1, raised: 60_000 });
  });

  it('ordena las productoras por entradas, con la asistencia de sus fechas cerradas', () => {
    const { ranking } = monthSummary(nights, NOW);
    assert.deepEqual(
      ranking.map((item) => [
        item.tenantSlug,
        item.events,
        item.valid,
        item.attendance,
        item.raised,
      ]),
      [
        ['alfa', 3, 190, percentOf(110, 150), 1_400_000],
        ['beta', 2, 16, percentOf(1, 10), 160_000],
      ],
    );
    // Sin fechas cerradas, no hay asistencia.
    const fresh = monthSummary(
      [{ tenantSlug: 'gamma', metrics: night({ start: iso(20), valid: 5 }) }],
      NOW,
    );
    assert.equal(fresh.ranking[0].attendance, null);
  });

  it('un evento gratis no muestra recaudado; uno pago sí, aunque no haya cobrado', () => {
    assert.equal(isPaidNight(night({ sold: 0, raised: 0 })), false);
    assert.equal(isPaidNight(night({ sold: 3, raised: 0 })), true);
    assert.equal(isPaidNight(night({ sold: 0, raised: 500 })), true);
  });
});

describe('calendario: los días van de 06:00 a 06:00', () => {
  it('el mes son las fechas del mes', () => {
    const range = monthRange('2026-12');
    assert.equal(range.from, nightKeyStart('2026-12-01').toISOString());
    assert.equal(range.from, '2026-12-01T09:00:00.000Z');
    assert.equal(range.to, '2027-01-01T08:59:59.999Z');
    const inRange = (at: string) => at >= range.from && at <= range.to;
    // La 01:00 del 1/12 es del 30/11: no entra. La del 1/1, del 31/12: sí.
    assert.equal(inRange(ar('2026-12-01T01:00')), false);
    assert.equal(nightKeyOf(ar('2026-12-01T01:00')), '2026-11-30');
    assert.equal(inRange(ar('2027-01-01T01:00')), true);
    assert.equal(nightKeyOf(ar('2027-01-01T01:00')), '2026-12-31');
  });

  it('la grilla también', () => {
    const { days, range } = monthGrid('2026-12');
    assert.equal(days[0], '2026-11-30');
    assert.equal(days.at(-1), '2027-01-03');
    assert.equal(range.from, nightKeyStart('2026-11-30').toISOString());
    assert.equal(
      range.to,
      new Date(nightKeyStart('2027-01-04').getTime() - 1).toISOString(),
    );
  });
});

describe('curva de ingresos', () => {
  const start = ar('2026-12-04T21:00');
  const metrics = night({
    start,
    valid: 100,
    curve: [
      [-5, 3],
      [2, 10],
      [20, 5],
      [40, 7],
    ],
  });
  const baseline = {
    dates: [{ key: '2026-11-27', startsAt: iso(-169), valid: 80, entered: 60 }],
    curve: [0, 15, 30, 45].map((offsetMinutes) => ({
      offsetMinutes,
      share: 0.25,
    })),
  };

  it('usa los tramos de 15 minutos del módulo, acumula y escala lo esperado', () => {
    const points = entryCurvePoints(metrics, start, baseline);
    assert.deepEqual(
      points.map(({ entries, cumulative, expected }) => [
        entries,
        cumulative,
        expected,
      ]),
      [
        [3, 3, 0],
        [10, 13, 25],
        [5, 18, 50],
        [7, 25, 75],
      ],
    );
    assert.equal(points[0].at, ar('2026-12-04T20:45'));
    // Las barras son los tramos del panel de la productora.
    assert.deepEqual(
      points.map((point) => point.entries),
      entryCurve(metrics.entriesPerMinute, start).perStep.map(
        (step) => step.entries,
      ),
    );
  });

  it('en curso llega hasta ahora; sin ingresos ni comparación, vacía', () => {
    const live = entryCurvePoints(metrics, start, null, ar('2026-12-04T22:10'));
    assert.equal(live.at(-1)!.at, ar('2026-12-04T22:00'));
    assert.equal(live.at(-1)!.cumulative, 25);
    assert.ok(live.every((point) => point.expected === null));
    assert.deepEqual(entryCurvePoints(night({ start }), start, baseline), []);
  });
});

describe('marcas del eje de los gráficos', () => {
  it('usa pasos redondos y pasa el máximo', () => {
    assert.deepEqual(niceTicks(730), [0, 200, 400, 600, 800]);
    assert.deepEqual(niceTicks(1200), [0, 500, 1000, 1500]);
    assert.deepEqual(niceTicks(13), [0, 5, 10, 15]);
    assert.deepEqual(niceTicks(3), [0, 1, 2, 3]);
  });

  it('marca horas en punto en el eje de tiempo, de a varias si no entran', () => {
    const every10 = Array.from({ length: 6 * 9 }, (_, index) =>
      new Date(Date.UTC(2026, 11, 7, 10, 20) + index * 600_000).toISOString(),
    );
    const ticks = hourTicks(every10)!;
    assert.deepEqual(
      ticks.map((at) => new Date(at).getUTCHours()),
      [11, 13, 15, 17, 19],
    );
    // Dos horas y pico: también las y media.
    assert.deepEqual(
      hourTicks(every10.slice(0, 14))!.map((at) => at.slice(11, 16)),
      ['10:30', '11:00', '11:30', '12:00', '12:30'],
    );
    assert.equal(hourTicks(every10.slice(0, 2)), undefined);
  });

  it('nunca da pasos con decimales ni un eje vacío', () => {
    assert.deepEqual(niceTicks(0), [0, 1]);
    assert.deepEqual(niceTicks(1), [0, 1]);
    for (const max of [2, 9, 47, 88, 333, 4999]) {
      const ticks = niceTicks(max);
      assert.ok(ticks.every(Number.isInteger));
      assert.ok(ticks[ticks.length - 1] >= max);
      assert.ok(ticks.length <= 7);
    }
  });
});

describe('caché de la agenda', () => {
  it('comparte la consulta en curso y vence', async () => {
    let clock = 0;
    let loads = 0;
    const cache = createTtlCache<number>({ ttlMs: 100, now: () => clock });
    const load = async () => ++loads;

    const [first, second] = await Promise.all([
      cache.get('a', load),
      cache.get('a', load),
    ]);
    assert.equal(first, 1);
    assert.equal(second, 1);
    clock = 99;
    assert.equal(await cache.get('a', load), 1);
    clock = 100;
    assert.equal(await cache.get('a', load), 2);
  });

  it('no guarda un error', async () => {
    const cache = createTtlCache<number>({ ttlMs: 1_000 });
    await assert.rejects(
      cache.get('a', async () => {
        throw new Error('caída');
      }),
    );
    // Deja que corra el catch que la saca.
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await cache.get('a', async () => 7), 7);
  });

  it('no crece sin límite', async () => {
    const cache = createTtlCache<number>({ ttlMs: 1_000, maxEntries: 2 });
    await cache.get('a', async () => 1);
    await cache.get('b', async () => 2);
    await cache.get('c', async () => 3);
    assert.equal(cache.peek('a'), undefined);
    assert.equal(await cache.peek('c'), 3);
  });
});
