/**
 * Los rangos de fechas de las pantallas viejas (la ficha del organizador y el
 * panel del admin), con el mismo corte de las 06:00 que Estadísticas y
 * /control, y qué compras cuentan como entradas en el navegador.
 *
 *   npm run test:night-range
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  dayKeyInput,
  dayKeyOfPicked,
  dayRangeInput,
  isDayKey,
  nightRangeBounds,
  pickedDateOf,
  subMonthsKey,
  todayKey,
} from '@/lib/night-range';
import { nightKeyOf } from '@/lib/night-stats';
import { isNightTicket } from '@/lib/night-ticket-group';

const inRange = (range: { from: string; to: string }, iso: string) => {
  const { from, to } = nightRangeBounds(range);
  const time = new Date(iso).getTime();
  return time >= from.getTime() && time <= to.getTime();
};

describe('nightRangeBounds', () => {
  it('va de las 06:00 del primer día a las 05:59:59.999 del siguiente al último', () => {
    const { from, to } = nightRangeBounds({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    assert.equal(from.toISOString(), '2026-11-01T09:00:00.000Z');
    assert.equal(to.toISOString(), '2026-12-01T08:59:59.999Z');
  });

  it('cruza las 06:00: la madrugada es de la fecha anterior', () => {
    const november = { from: '2026-11-01', to: '2026-11-30' };
    const december = { from: '2026-12-01', to: '2026-12-31' };
    // 30/11 a las 23:00 y 01/12 a las 05:59 (Argentina): noviembre.
    for (const iso of [
      '2026-12-01T02:00:00.000Z',
      '2026-12-01T08:59:00.000Z',
    ]) {
      assert.equal(inRange(november, iso), true, iso);
      assert.equal(inRange(december, iso), false, iso);
    }
    // 01/12 a las 06:00: diciembre.
    assert.equal(inRange(november, '2026-12-01T09:00:00.000Z'), false);
    assert.equal(inRange(december, '2026-12-01T09:00:00.000Z'), true);
  });

  it('el 31/12 a las 23:00 es de diciembre; el 01/01 a las 06:00, de enero', () => {
    const december = { from: '2026-12-01', to: '2026-12-31' };
    assert.equal(inRange(december, '2027-01-01T02:00:00.000Z'), true);
    assert.equal(inRange(december, '2027-01-01T08:59:59.999Z'), true);
    assert.equal(inRange(december, '2027-01-01T09:00:00.000Z'), false);
  });

  it('coincide con la fecha de cada evento (nightKeyOf)', () => {
    const range = { from: '2026-12-31', to: '2026-12-31' };
    for (const iso of [
      '2026-12-31T08:59:00.000Z',
      '2026-12-31T09:00:00.000Z',
      '2027-01-01T02:00:00.000Z',
      '2027-01-01T09:00:00.000Z',
    ]) {
      assert.equal(inRange(range, iso), nightKeyOf(iso) === '2026-12-31', iso);
    }
  });

  it('un rango dado vuelta se ordena', () => {
    assert.deepEqual(
      nightRangeBounds({ from: '2026-12-31', to: '2026-12-01' }),
      nightRangeBounds({ from: '2026-12-01', to: '2026-12-31' }),
    );
  });
});

describe('dayRangeInput', () => {
  it('acepta días YYYY-MM-DD que existen', () => {
    assert.equal(isDayKey('2028-02-29'), true);
    assert.equal(isDayKey('2026-02-29'), false);
    assert.equal(isDayKey('2026-11-31'), false);
    assert.equal(isDayKey('2026-1-05'), false);
    assert.equal(dayKeyInput.safeParse('2026-11-31').success, false);
  });

  it('una fecha (lo que mandaban antes las pantallas) vale por su día en UTC', () => {
    assert.deepEqual(
      dayRangeInput.parse({
        from: new Date('2026-11-01T00:00:00.000Z'),
        to: new Date('2026-11-30T00:00:00.000Z'),
      }),
      { from: '2026-11-01', to: '2026-11-30' },
    );
    assert.deepEqual(
      dayRangeInput.parse({ from: '2026-11-01', to: '2026-11-30' }),
      { from: '2026-11-01', to: '2026-11-30' },
    );
  });
});

describe('días por defecto y calendario', () => {
  it('hoy tiene el corte de las 06:00', () => {
    // 09/12 a las 05:59 en Argentina todavía es la fecha del 08/12.
    assert.equal(todayKey(new Date('2026-12-09T08:59:00.000Z')), '2026-12-08');
    assert.equal(todayKey(new Date('2026-12-09T09:00:00.000Z')), '2026-12-09');
  });

  it('un mes antes, sin pasarse del último día del mes', () => {
    assert.equal(subMonthsKey('2026-12-08', 1), '2026-11-08');
    assert.equal(subMonthsKey('2026-03-31', 1), '2026-02-28');
    assert.equal(subMonthsKey('2028-03-31', 1), '2028-02-29');
    assert.equal(subMonthsKey('2027-01-15', 1), '2026-12-15');
  });

  it('el día del calendario ida y vuelta', () => {
    for (const day of [
      '2026-11-30',
      '2026-12-01',
      '2026-12-31',
      '2027-01-01',
    ]) {
      assert.equal(dayKeyOfPicked(pickedDateOf(day)), day);
    }
  });
});

describe('isNightTicket', () => {
  const group = (
    status: 'PAID' | 'FREE' | 'BOOKED',
    paymentMethod: string | null = null,
    isOrganizerGroup = false,
  ) => ({ status, paymentMethod, isOrganizerGroup });

  it('la misma regla que nightMetrics', () => {
    assert.equal(isNightTicket(group('PAID', 'MERCADO_PAGO')), true);
    assert.equal(isNightTicket(group('FREE')), true);
    assert.equal(isNightTicket(group('BOOKED', 'ON_SITE')), true);
    assert.equal(isNightTicket(group('BOOKED', 'MERCADO_PAGO')), false);
    assert.equal(isNightTicket(group('BOOKED')), false);
    assert.equal(isNightTicket(group('FREE', null, true)), false);
    assert.equal(isNightTicket(group('PAID', 'MERCADO_PAGO', true)), false);
  });
});
