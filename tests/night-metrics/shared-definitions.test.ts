/**
 * Las definiciones que comparten todas las vistas (admin de la productora,
 * /control y Pluto), sin base: a qué fecha pertenece un evento, en qué estado
 * está, cómo se redondea un porcentaje, el ritmo contra fechas anteriores, la
 * asistencia de un rango y el reparto de lo cobrado por tipo.
 *
 *   npm run test:night-metrics
 */
import '@tests/load/bootstrap';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  addDays,
  expectedAt,
  formatShare,
  nightKeyOf,
  nightKeyStart,
  nightSchedule,
  nightStatus,
  paceOf,
  percentOf,
  rangeAttendance,
} from '@/lib/night-stats';
import { splitRaised } from '@/server/services/nightMetrics';

describe('nightKeyOf: la fecha corta a las 06:00 de Argentina', () => {
  it('una matiné del domingo a las 11:00 es del domingo', () => {
    // 11:00 en Argentina = 14:00 UTC.
    assert.equal(nightKeyOf('2026-11-22T14:00:00Z'), '2026-11-22');
  });

  it('una fiesta que empieza a la 01:00 del domingo es del sábado', () => {
    assert.equal(nightKeyOf('2026-11-22T04:00:00Z'), '2026-11-21');
  });

  it('el corte: 05:59 es del día anterior y 06:00 ya es del día', () => {
    assert.equal(nightKeyOf('2026-11-22T08:59:00Z'), '2026-11-21');
    assert.equal(nightKeyOf('2026-11-22T09:00:00Z'), '2026-11-22');
  });

  it('una fecha empieza a las 06:00 de ese día y dura hasta las 06:00 del siguiente', () => {
    assert.equal(
      nightKeyStart('2026-11-21').toISOString(),
      '2026-11-21T09:00:00.000Z',
    );
    assert.equal(
      nightKeyOf(new Date(nightKeyStart('2026-11-21').getTime() - 1)),
      '2026-11-20',
    );
    assert.equal(nightKeyOf(nightKeyStart('2026-11-21')), '2026-11-21');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });
});

describe('nightSchedule y nightStatus: el fin se recorta a 24 h', () => {
  const start = '2026-11-20T23:00:00.000Z';
  const hoursAfter = (hours: number) =>
    new Date(new Date(start).getTime() + hours * 3_600_000).toISOString();

  it('un fin a tres días se recorta a 24 h del inicio', () => {
    assert.deepEqual(
      nightSchedule({ startingDate: start, endingDate: hoursAfter(72) }),
      {
        start,
        end: hoursAfter(24),
        countsUntil: hoursAfter(30),
        endCapped: true,
      },
    );
    assert.equal(
      nightSchedule({ startingDate: start, endingDate: hoursAfter(8) })
        .endCapped,
      false,
    );
  });

  it('sin fin, o con un fin antes del inicio, dura 12 h; sin inicio, empieza 12 h antes del fin', () => {
    assert.equal(
      nightSchedule({ startingDate: start, endingDate: null }).end,
      hoursAfter(12),
    );
    assert.equal(
      nightSchedule({ startingDate: start, endingDate: hoursAfter(-2) }).end,
      hoursAfter(12),
    );
    assert.equal(
      nightSchedule({ startingDate: null, endingDate: hoursAfter(8) }).start,
      hoursAfter(-4),
    );
    assert.deepEqual(nightSchedule({ startingDate: null, endingDate: null }), {
      start: null,
      end: null,
      countsUntil: null,
      endCapped: false,
    });
  });

  it('upcoming, live, after y closed, con el tope de 24 h', () => {
    const longEvent = { startingDate: start, endingDate: hoursAfter(72) };
    assert.equal(nightStatus(longEvent, hoursAfter(-0.1)), 'upcoming');
    assert.equal(nightStatus(longEvent, hoursAfter(0)), 'live');
    assert.equal(nightStatus(longEvent, hoursAfter(24)), 'live');
    // Sin el tope seguiría en vivo hasta el tercer día.
    assert.equal(nightStatus(longEvent, hoursAfter(25)), 'after');
    assert.equal(nightStatus(longEvent, hoursAfter(30)), 'after');
    assert.equal(nightStatus(longEvent, hoursAfter(30.1)), 'closed');
    assert.equal(
      nightStatus({ startingDate: null, endingDate: null }, hoursAfter(1)),
      'closed',
    );
  });

  it('varios eventos juntos: del primer inicio al último fin', () => {
    const events = [
      { startingDate: start, endingDate: hoursAfter(4) },
      { startingDate: hoursAfter(5), endingDate: hoursAfter(9) },
    ];
    assert.equal(nightStatus(events, hoursAfter(4.5)), 'live');
    assert.equal(nightStatus(events, hoursAfter(12)), 'after');
    assert.equal(nightStatus(events, hoursAfter(15.1)), 'closed');
  });
});

describe('percentOf: un solo redondeo', () => {
  it('171 de 600 es 29 % en todas las pantallas (antes 28 % en una)', () => {
    assert.equal(percentOf(171, 600), 29);
    assert.equal(formatShare(171, 600).replace(/\s/g, ''), '29%');
    assert.equal(percentOf(5, 7), 71);
    assert.equal(percentOf(3, 0), 0);
  });
});

describe('expectedAt y paceOf: el ritmo contra fechas anteriores', () => {
  const baseline = {
    dates: [
      { key: '2026-11-13', startsAt: '', valid: 100, entered: 80 },
      { key: '2026-11-06', startsAt: '', valid: 100, entered: 60 },
    ],
    curve: [
      { offsetMinutes: -15, share: 0.1 },
      { offsetMinutes: 0, share: 0.3 },
      { offsetMinutes: 15, share: 0.2 },
    ],
  };

  it('suma los tramos completos e interpola dentro del tramo', () => {
    assert.equal(expectedAt(baseline, -15), 0);
    assert.equal(expectedAt(baseline, 0), 0.1);
    // A los 7,5 minutos de un tramo de 15: la mitad de su 30 %.
    assert.ok(Math.abs(expectedAt(baseline, 7.5) - 0.25) < 1e-9);
    assert.ok(Math.abs(expectedAt(baseline, 30) - 0.6) < 1e-9);
    assert.ok(Math.abs(expectedAt(baseline, 300) - 0.6) < 1e-9);
  });

  it('compara lo que entró con lo esperado a esta altura', () => {
    const startsAt = '2026-11-20T23:00:00.000Z';
    const pace = paceOf(
      baseline,
      { valid: 200, entered: 40 },
      startsAt,
      '2026-11-20T23:07:30.000Z',
    );
    assert.ok(pace);
    assert.ok(Math.abs(pace.expected - 50) < 1e-9);
    assert.ok(Math.abs(pace.difference + 10) < 1e-9);
    assert.equal(pace.percentOfExpected, 80);
    assert.equal(
      paceOf(
        { ...baseline, dates: [] },
        { valid: 1, entered: 1 },
        startsAt,
        startsAt,
      ),
      null,
    );
  });
});

describe('rangeAttendance: la asistencia de un rango', () => {
  it('pondera sólo las fechas cerradas y deja aparte las abiertas y las que vienen', () => {
    const range = rangeAttendance([
      { status: 'closed', valid: 100, entered: 90 },
      { status: 'closed', valid: 10, entered: 1 },
      { status: 'live', valid: 50, entered: 5 },
      { status: 'after', valid: 20, entered: 18 },
      { status: 'upcoming', valid: 30, entered: 0 },
    ]);
    // 91 de 110 = 83 % (el promedio por fecha daría 50 %).
    assert.deepEqual(range.closed, {
      dates: 2,
      valid: 110,
      entered: 91,
      percent: 83,
    });
    assert.deepEqual(range.open, { dates: 2, valid: 70, entered: 23 });
    assert.deepEqual(range.upcoming, { dates: 1, valid: 30 });
  });
});

describe('splitRaised: lo cobrado por tipo suma justo el total', () => {
  it('reparte por precio y redondea a centavos por el mayor resto', () => {
    // $100 en tres tipos con el mismo precio (33,333… cada uno) y $10,01
    // gratis en 1 + 2 entradas (3,336… y 6,673…): cada tipo junta sus
    // partes y se redondea una vez, y el centavo que sobra va al mayor resto.
    // Más $15 de una compra sin entradas.
    const split = splitRaised(
      [
        { groupId: 'g1', total: '100', typeId: 'a', tickets: 1, price: 10 },
        { groupId: 'g1', total: '100', typeId: 'b', tickets: 1, price: 10 },
        { groupId: 'g1', total: '100', typeId: 'c', tickets: 1, price: 10 },
        // Gratis: se reparte en partes iguales entre sus entradas.
        { groupId: 'g2', total: '10.01', typeId: 'a', tickets: 1, price: 0 },
        { groupId: 'g2', total: '10.01', typeId: 'c', tickets: 2, price: 0 },
      ],
      125.01,
    );
    const cents = (value: number) => Math.round(value * 100);
    const byType = Object.fromEntries(
      [...split.byType.entries()].map(([type, value]) => [
        type,
        [cents(value.raised), value.paidTickets],
      ]),
    );
    assert.deepEqual(byType, {
      a: [3_667, 2],
      b: [3_333, 1],
      c: [4_001, 3],
    });
    assert.equal(cents(split.unallocated), 1_500);
    assert.equal(
      Object.values(byType).reduce((sum, [value]) => sum + value, 0) +
        cents(split.unallocated),
      12_501,
    );
  });
});
