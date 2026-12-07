/**
 * Las cuentas de /control sobre las métricas de la noche (night-kpis.ts): qué
 * noches van en "Esta noche" y en qué estado, lo esperado según las noches
 * anteriores, los totales del tablero y del mes, y el caché de la agenda. Sin
 * base: las métricas se arman a mano.
 *
 *   npm run test:control-kpis
 */
import type { NightMetrics } from '@/server/services/nightMetrics';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  boardNightEnd,
  boardTotals,
  buildReferenceCurve,
  compareBoardNights,
  compareWithReference,
  CURVE_FROM_MIN,
  CURVE_STEP_MIN,
  entryCurve,
  expectedRateAt,
  isOnBoard,
  isPaidNight,
  monthSummary,
  nightStatus,
  paceOf,
  type ReferenceCurve,
} from '@/server/control/night-kpis';
import { hourTicks, niceTicks } from '@/components/control/nice-ticks';
import { createTtlCache } from '@/server/utils/ttl-cache';

const NOW = new Date('2026-12-05T03:00:00.000Z'); // 00:00 en Argentina
const HOUR = 3_600_000;
const iso = (offsetHours: number, from = NOW) =>
  new Date(from.getTime() + offsetHours * HOUR).toISOString();

let nextId = 0;

/** Métricas de una noche: `curve` son [minutos desde el inicio, ingresos]. */
function night({
  start = iso(-1),
  end = iso(5, new Date(start)),
  valid = 100,
  sold = valid,
  raised = 0,
  curve = [],
  scannedOutsideWindow = 0,
  fallback = null,
}: {
  start?: string;
  end?: string | null;
  valid?: number;
  sold?: number;
  raised?: number;
  curve?: [number, number][];
  scannedOutsideWindow?: number;
  fallback?: NightMetrics['entryWindow']['fallback'];
} = {}): NightMetrics {
  nextId += 1;
  const entered = curve.reduce((sum, [, entries]) => sum + entries, 0);
  const minute = (offset: number) =>
    new Date(new Date(start).getTime() + offset * 60_000).toISOString();
  return {
    event: {
      id: `event-${nextId}`,
      slug: `noche-${nextId}`,
      name: `Noche ${nextId}`,
      startingDate: start,
      endingDate: end,
      inviteCondition: 'TRADITIONAL',
    },
    asOf: NOW.toISOString(),
    entryWindow: { from: null, to: null, fallback },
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

const schedule = (startHours: number, endHours: number) => ({
  startingDate: iso(startHours),
  endingDate: iso(endHours),
});

describe('estado de la noche y qué va en "Esta noche"', () => {
  it('el fin es el cargado, con un tope de 24 h desde el inicio', () => {
    assert.equal(boardNightEnd(schedule(-1, 5)).toISOString(), iso(5));
    // El mes mal cargado: termina "en enero".
    assert.equal(boardNightEnd(schedule(-1, 24 * 30)).toISOString(), iso(23));
    // Un fin que no es posterior al inicio tampoco sirve.
    assert.equal(boardNightEnd(schedule(-1, -2)).toISOString(), iso(23));
  });

  it('por empezar, en curso o terminada según la hora y los ingresos', () => {
    assert.equal(nightStatus(schedule(2, 8), 0, NOW), 'upcoming');
    assert.equal(nightStatus(schedule(-1, 5), 0, NOW), 'live');
    // Abrieron la puerta antes de hora: ya está en curso.
    assert.equal(nightStatus(schedule(1, 7), 12, NOW), 'live');
    assert.equal(nightStatus(schedule(-8, -2), 300, NOW), 'closed');
    // Con el fin mal cargado, cierra a las 24 h igual.
    assert.equal(nightStatus(schedule(-30, 24 * 30), 300, NOW), 'closed');
  });

  it('muestra las que empiezan en 18 h y las que terminaron hace hasta 8 h', () => {
    assert.equal(isOnBoard(schedule(17.5, 23), NOW), true);
    assert.equal(isOnBoard(schedule(18.5, 23), NOW), false);
    assert.equal(isOnBoard(schedule(-12, -7.5), NOW), true);
    assert.equal(isOnBoard(schedule(-12, -8.5), NOW), false);
    // Empezó hace 3 días con el fin en otro mes: no sigue "esta noche".
    assert.equal(isOnBoard(schedule(-72, 24 * 30), NOW), false);
  });
});

describe('lo esperado según las noches anteriores', () => {
  // Dos noches: a la hora del inicio una tenía el 20 % adentro y la otra el
  // 40 %; a las 2 h, el 60 % y el 80 %.
  const older = night({
    start: iso(-24 * 14),
    valid: 100,
    curve: [
      [-30, 20],
      [60, 20],
      [120, 20],
    ],
  });
  const newer = night({
    start: iso(-24 * 7),
    valid: 200,
    curve: [
      [-10, 80],
      [90, 80],
      [200, 20],
    ],
  });
  const reference = buildReferenceCurve([older, newer])!;

  it('promedia la asistencia de cada noche a la misma distancia del inicio', () => {
    assert.equal(reference.nights, 2);
    const at = (minutes: number) =>
      reference.rates[(minutes - CURVE_FROM_MIN) / CURVE_STEP_MIN];
    assert.equal(at(-60), 0);
    assert.equal(at(0), (20 + 40) / 2);
    assert.equal(at(120), (60 + 80) / 2);
    assert.equal(at(600), (60 + 90) / 2);
    assert.equal(reference.finalRate, (60 + 90) / 2);
  });

  it('interpola entre pasos y no se sale de la curva', () => {
    assert.equal(expectedRateAt(reference, 0), 30);
    assert.equal(expectedRateAt(reference, -1000), 0);
    assert.equal(expectedRateAt(reference, 100_000), 75);
    const curve: ReferenceCurve = {
      nights: 1,
      finalRate: 50,
      rates: [0, 10, 20, ...new Array(200).fill(20)],
    };
    assert.equal(
      expectedRateAt(curve, CURVE_FROM_MIN + CURVE_STEP_MIN * 1.5),
      15,
    );
  });

  it('deja afuera las pruebas, las chicas y las de fechas mal cargadas', () => {
    assert.equal(
      buildReferenceCurve([
        night({ valid: 20, curve: [[0, 15]] }),
        night({ valid: 500, curve: [[0, 20]] }), // 4 %: una prueba
        night({ valid: 100, curve: [[0, 80]], fallback: 'noEnd' }),
      ]),
      null,
    );
  });

  it('usa las 6 más nuevas', () => {
    const nights = Array.from({ length: 8 }, (_, index) =>
      night({
        start: iso(-24 * (index + 1)),
        valid: 100,
        // La más nueva tuvo 10 %, la siguiente 20 %… la más vieja 80 %.
        curve: [[0, (index + 1) * 10]],
      }),
    );
    const curve = buildReferenceCurve(nights)!;
    assert.equal(curve.nights, 6);
    assert.equal(curve.finalRate, (10 + 20 + 30 + 40 + 50 + 60) / 6);
  });

  it('dice si la noche viene más rápido, igual o más lento', () => {
    assert.equal(paceOf(2, 4), 'tooEarly');
    assert.equal(paceOf(42, 40), 'onTrack');
    assert.equal(paceOf(52, 40), 'ahead');
    assert.equal(paceOf(30, 40), 'behind');
    // Lejos de lo esperado, aunque esté temprano.
    assert.equal(paceOf(12, 2), 'ahead');
  });

  it('compara la noche en curso a esta hora y la terminada con el cierre', () => {
    const live = night({
      start: iso(-2),
      valid: 100,
      curve: [
        [0, 30],
        [60, 40],
      ],
    });
    assert.deepEqual(compareWithReference(live, 'live', reference, NOW), {
      nights: 2,
      expected: 70,
      pace: 'onTrack',
      finalRate: 75,
    });
    assert.deepEqual(compareWithReference(live, 'closed', reference, NOW), {
      nights: 2,
      expected: null,
      pace: null,
      finalRate: 75,
    });
    assert.equal(compareWithReference(live, 'upcoming', reference, NOW), null);
    assert.equal(compareWithReference(live, 'live', null, NOW), null);
  });
});

describe('totales de "Esta noche"', () => {
  const live = night({ valid: 100, curve: [[0, 40]] });
  const closed = night({
    start: iso(-9),
    valid: 200,
    curve: [[0, 150]],
    scannedOutsideWindow: 2,
  });
  const upcoming = night({ start: iso(3), valid: 50 });
  const nights = [
    { tenantSlug: 'alfa', status: 'live' as const, metrics: live },
    { tenantSlug: 'alfa', status: 'closed' as const, metrics: closed },
    { tenantSlug: 'beta', status: 'upcoming' as const, metrics: upcoming },
  ];

  it('suma las entradas de todas y la asistencia de las que empezaron', () => {
    assert.deepEqual(boardTotals(nights), {
      nights: 3,
      live: 1,
      upcoming: 1,
      closed: 1,
      tenants: 2,
      valid: 350,
      entered: 190,
      // Las de la noche terminada ya no van a llegar.
      pending: 60 + 50,
      attendance: (190 / 300) * 100,
      insideLive: 40,
    });
  });

  it('sin noches, todo en cero', () => {
    assert.deepEqual(boardTotals([]), {
      nights: 0,
      live: 0,
      upcoming: 0,
      closed: 0,
      tenants: 0,
      valid: 0,
      entered: 0,
      pending: 0,
      attendance: 0,
      insideLive: 0,
    });
  });

  it('ordena en curso, por empezar y terminadas (la última primero)', () => {
    const item = (status: 'live' | 'upcoming' | 'closed', start: number) => ({
      status,
      schedule: schedule(start, start + 5),
    });
    const sorted = [
      item('closed', -12),
      item('upcoming', 4),
      item('live', -1),
      item('closed', -9),
      item('upcoming', 2),
      item('live', -3),
    ].sort(compareBoardNights);
    assert.deepEqual(
      sorted.map((night) => `${night.status} ${night.schedule.startingDate}`),
      [
        `live ${iso(-3)}`,
        `live ${iso(-1)}`,
        `upcoming ${iso(2)}`,
        `upcoming ${iso(4)}`,
        `closed ${iso(-9)}`,
        `closed ${iso(-12)}`,
      ],
    );
  });
});

describe('resumen del mes', () => {
  it('separa lo que pasó de lo que viene y ordena las productoras por entradas', () => {
    const summary = monthSummary(
      [
        {
          tenantSlug: 'alfa',
          metrics: night({
            start: iso(-24 * 3),
            valid: 100,
            raised: 50_000,
            curve: [[0, 80]],
          }),
        },
        {
          tenantSlug: 'alfa',
          metrics: night({ start: iso(24 * 2), valid: 40, raised: 20_000 }),
        },
        {
          tenantSlug: 'beta',
          metrics: night({
            start: iso(-24 * 5),
            valid: 300,
            sold: 0,
            curve: [[0, 150]],
          }),
        },
        // Sólo noches por venir: todavía sin asistencia.
        {
          tenantSlug: 'gama',
          metrics: night({ start: iso(24 * 9), valid: 10, raised: 9_000 }),
        },
      ],
      NOW,
    );

    assert.deepEqual(summary.past, {
      nights: 2,
      live: 0,
      valid: 400,
      entered: 230,
      attendance: (230 / 400) * 100,
      raised: 50_000,
    });
    assert.deepEqual(summary.upcoming, {
      nights: 2,
      live: 0,
      valid: 50,
      entered: 0,
      attendance: 0,
      raised: 29_000,
    });
    assert.deepEqual(summary.ranking, [
      { tenantSlug: 'beta', nights: 1, valid: 300, attendance: 50, raised: 0 },
      {
        tenantSlug: 'alfa',
        nights: 2,
        valid: 140,
        attendance: 80,
        raised: 70_000,
      },
      {
        tenantSlug: 'gama',
        nights: 1,
        valid: 10,
        attendance: null,
        raised: 9_000,
      },
    ]);
  });

  it('cuenta en lo que pasó las noches en curso, también si abrieron antes de hora', () => {
    const summary = monthSummary(
      [
        {
          tenantSlug: 'alfa',
          metrics: night({ start: iso(-1), curve: [[0, 10]] }),
        },
        // Empieza en media hora, pero ya entró gente.
        {
          tenantSlug: 'alfa',
          metrics: night({ start: iso(0.5), curve: [[-20, 5]] }),
        },
        {
          tenantSlug: 'beta',
          metrics: night({ start: iso(-30), end: iso(-25) }),
        },
        { tenantSlug: 'beta', metrics: night({ start: iso(2) }) },
      ],
      NOW,
    );
    assert.equal(summary.past.nights, 3);
    assert.equal(summary.past.live, 2);
    assert.equal(summary.upcoming.nights, 1);
  });

  it('una noche gratis no muestra recaudado; una paga sí, aunque no haya cobrado', () => {
    assert.equal(isPaidNight(night({ sold: 0, raised: 0 })), false);
    assert.equal(isPaidNight(night({ sold: 10, raised: 0 })), true);
    assert.equal(isPaidNight(night({ sold: 0, raised: 1_000 })), true);
  });
});

describe('curva de ingresos', () => {
  it('agrupa cada 10 minutos, acumula y escala lo esperado a sus entradas', () => {
    const metrics = night({
      start: iso(-2),
      valid: 200,
      curve: [
        [-5, 10],
        [3, 20],
        [9, 5],
        [25, 15],
      ],
    });
    const reference: ReferenceCurve = {
      nights: 3,
      finalRate: 80,
      rates: new Array(145).fill(25),
    };
    const curve = entryCurve(metrics, reference);
    assert.deepEqual(
      curve.map(({ entries, cumulative, expected }) => [
        entries,
        cumulative,
        expected,
      ]),
      [
        [10, 10, 50],
        [25, 35, 50],
        [0, 35, 50],
        [15, 50, 50],
      ],
    );
    assert.equal(curve[0].at, '2026-12-05T00:50:00.000Z');
    assert.deepEqual(entryCurve(night(), null), []);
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
