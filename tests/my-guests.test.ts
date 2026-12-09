/**
 * Las cuentas de "Mis invitados" que hace la pantalla (sin base): cuántos
 * entraron, los filtros, la búsqueda, el agrupado por organizador del jefe y
 * cuándo deja de actualizarse sola.
 *
 *   npm run test:my-guests
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  countGuests,
  enteredPercent,
  groupGuests,
  isEntryWindowLive,
  matchesFilter,
  matchesSearch,
  sortGuests,
  type Guest,
  type GuestFilter,
  type GuestStatus,
} from '@/lib/my-guests';

let seq = 0;
function guest(
  fullName: string,
  status: GuestStatus,
  extra: Partial<Guest> = {},
): Guest {
  seq += 1;
  return {
    id: `t${seq}`,
    fullName,
    ticketTypeName: 'General',
    organizerId: 'ana',
    codeShortId: null,
    sharedWith: null,
    entryAt: status === 'pending' ? null : '2026-11-21T01:00:00.000Z',
    status,
    ...extra,
  };
}

describe('countGuests', () => {
  it('cuenta como ingreso sólo lo que entró dentro del horario', () => {
    const guests = [
      guest('A', 'entered'),
      guest('B', 'entered'),
      guest('C', 'pending'),
      guest('D', 'outsideWindow'),
    ];
    assert.deepEqual(countGuests(guests), {
      valid: 4,
      entered: 2,
      pending: 1,
      outsideWindow: 1,
    });
    assert.equal(enteredPercent(countGuests(guests)), 50);
  });

  it('entraron + fuera de horario + faltan = todas, como nightMetrics', () => {
    const { valid, entered, outsideWindow, pending } = countGuests([
      guest('A', 'entered'),
      guest('B', 'outsideWindow'),
      guest('C', 'outsideWindow'),
      guest('D', 'pending'),
    ]);
    assert.equal(entered + outsideWindow + pending, valid);
  });

  it('sin invitados da 0 de 0 y 0 %', () => {
    assert.deepEqual(countGuests([]), {
      valid: 0,
      entered: 0,
      pending: 0,
      outsideWindow: 0,
    });
    assert.equal(enteredPercent({ valid: 0, entered: 0 }), 0);
  });
});

describe('matchesFilter', () => {
  const entered = guest('A', 'entered');
  const pending = guest('B', 'pending');
  const outside = guest('C', 'outsideWindow');

  it('"Faltan entrar" son sólo las que nunca se escanearon', () => {
    assert.equal(matchesFilter(entered, 'missing'), false);
    assert.equal(matchesFilter(pending, 'missing'), true);
    assert.equal(matchesFilter(outside, 'missing'), false);
  });

  it('las escaneadas fuera de horario tienen su propio filtro', () => {
    assert.equal(matchesFilter(outside, 'outsideWindow'), true);
    assert.equal(matchesFilter(entered, 'outsideWindow'), false);
    assert.equal(matchesFilter(pending, 'outsideWindow'), false);
  });

  it('"Entraron" son sólo las del horario y "Todos" todas', () => {
    assert.equal(matchesFilter(entered, 'entered'), true);
    assert.equal(matchesFilter(outside, 'entered'), false);
    for (const g of [entered, pending, outside]) {
      assert.equal(matchesFilter(g, 'all'), true);
    }
  });

  it('entraron + faltan + fuera de horario = todos, y cada filtro da su cuenta', () => {
    const guests = [entered, pending, outside, guest('D', 'entered')];
    const count = (filter: GuestFilter) =>
      guests.filter((g) => matchesFilter(g, filter)).length;
    assert.equal(
      count('entered') + count('missing') + count('outsideWindow'),
      count('all'),
    );
    const total = countGuests(guests);
    assert.equal(count('all'), total.valid);
    assert.equal(count('entered'), total.entered);
    assert.equal(count('missing'), total.pending);
    assert.equal(count('outsideWindow'), total.outsideWindow);
  });
});

describe('matchesSearch', () => {
  const julieta = guest('Julieta Pérez', 'pending', {
    codeShortId: 12,
    sharedWith: 'Juli del gym',
  });

  it('busca sin tildes ni mayúsculas', () => {
    assert.equal(matchesSearch(julieta, 'perez'), true);
    assert.equal(matchesSearch(julieta, '  JULIETA '), true);
    assert.equal(matchesSearch(julieta, 'tomás'), false);
  });

  it('busca por el "para quién" y por el número del código', () => {
    assert.equal(matchesSearch(julieta, 'gym'), true);
    assert.equal(matchesSearch(julieta, '#12'), true);
    assert.equal(matchesSearch(julieta, '12'), true);
    assert.equal(matchesSearch(julieta, '#1'), false);
  });

  it('sin texto, entran todos', () => {
    assert.equal(matchesSearch(julieta, ''), true);
    assert.equal(matchesSearch(julieta, '   '), true);
  });
});

describe('groupGuests', () => {
  const organizers = [
    { id: 'zoe', name: 'Zoe', isMe: false },
    { id: 'ana', name: 'Ana', isMe: true },
    { id: 'beto', name: 'Beto', isMe: false },
    { id: 'sin', name: 'Sin entradas', isMe: false },
  ];
  const guests = [
    guest('Tomás', 'pending', { organizerId: 'beto' }),
    guest('Ángela', 'entered', { organizerId: 'beto' }),
    guest('Bruno', 'entered', { organizerId: 'zoe' }),
    guest('Carla', 'outsideWindow', { organizerId: 'ana' }),
    guest('Abril', 'entered', { organizerId: 'ana' }),
  ];
  const groups = groupGuests(guests, organizers);

  it('primero quien mira, después por nombre, sin los que no tienen entradas', () => {
    assert.deepEqual(
      groups.map((g) => g.id),
      ['ana', 'beto', 'zoe'],
    );
  });

  it('cada grupo trae su cuenta y suman el total', () => {
    assert.deepEqual(
      groups.map(({ id, valid, entered }) => ({ id, valid, entered })),
      [
        { id: 'ana', valid: 2, entered: 1 },
        { id: 'beto', valid: 2, entered: 1 },
        { id: 'zoe', valid: 1, entered: 1 },
      ],
    );
    const total = countGuests(guests);
    assert.equal(
      groups.reduce((sum, g) => sum + g.entered, 0),
      total.entered,
    );
    assert.equal(
      groups.reduce((sum, g) => sum + g.valid, 0),
      total.valid,
    );
    assert.equal(
      groups.reduce((sum, g) => sum + g.pending, 0),
      total.pending,
    );
  });

  it('ordena los invitados por nombre, con tildes en su lugar', () => {
    assert.deepEqual(
      groups[1].guests.map((g) => g.fullName),
      ['Ángela', 'Tomás'],
    );
    assert.deepEqual(
      sortGuests(guests).map((g) => g.fullName),
      ['Abril', 'Ángela', 'Bruno', 'Carla', 'Tomás'],
    );
  });
});

describe('isEntryWindowLive', () => {
  const window = {
    from: '2026-11-20T17:00:00.000Z',
    to: '2026-11-21T13:00:00.000Z',
  };
  const ms = (iso: string) => new Date(iso).getTime();

  it('se actualiza desde una hora antes del horario hasta que cierra', () => {
    assert.equal(isEntryWindowLive(window, ms('2026-11-20T15:59:00Z')), false);
    assert.equal(isEntryWindowLive(window, ms('2026-11-20T16:00:00Z')), true);
    assert.equal(isEntryWindowLive(window, ms('2026-11-21T02:00:00Z')), true);
    assert.equal(isEntryWindowLive(window, ms('2026-11-21T13:00:00Z')), true);
    assert.equal(isEntryWindowLive(window, ms('2026-11-21T13:01:00Z')), false);
  });

  it('sin horario (evento sin fechas), siempre', () => {
    assert.equal(isEntryWindowLive({ from: null, to: null }), true);
  });
});
