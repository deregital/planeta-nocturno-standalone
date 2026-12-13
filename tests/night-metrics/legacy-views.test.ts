/**
 * Las pantallas viejas dan los mismos números que nightMetrics para el mismo
 * evento y el mismo organizador: la línea de entradas e ingresos de la página
 * del evento (admin y organizador), las tarjetas de organizadores, la ficha
 * del organizador y los rangos del panel del admin, que van de 06:00 a 06:00
 * como en Estadísticas. Contra el Postgres de prueba (LOAD_ADMIN_DATABASE_URL).
 *
 *   npm run test:night-metrics
 */
import '@tests/load/bootstrap';

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { callerFor } from '@tests/load/lib/caller';
import {
  createScenarioDatabase,
  openLoadDb,
  type LoadDb,
} from '@tests/load/lib/db';
import { insertEvent, insertUser } from '@tests/load/lib/seed';
import { insertGroup, START } from '@tests/night-metrics/seed';
import { QuantityTicketsEmitted } from '@/components/event/individual/QuantityTicketsEmitted';
import { countGuests } from '@/lib/my-guests';
import { formatShare, percentOf } from '@/lib/night-stats';
import { isNightTicket } from '@/lib/night-ticket-group';
import {
  buildAdminOrganizerCards,
  buildChiefTeamOrganizerCards,
} from '@/lib/organizer-cards';
import {
  type EventTicketSummary,
  getEventTicketSummary,
  organizerScopeIds,
} from '@/server/services/eventTicketSummary';
import { getMyGuests } from '@/server/services/myGuests';
import {
  getNightMetrics,
  type NightMetricsScope,
  sumNightMetrics,
} from '@/server/services/nightMetrics';

// El componente se compila con el JSX clásico (tsconfig: "preserve").
(globalThis as { React?: typeof React }).React = React;

const DAY = 24 * 60;
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' };
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

let load: LoadDb;
let admin: ReturnType<typeof callerFor>;
let jefaId: string;
let martinId: string;
let carlaId: string;
let fiesta: { eventId: string; slug: string };
/** Los eventos de la frontera entre noviembre y diciembre, por nombre. */
const boundary = new Map<string, string>();

/** Lo que muestra la página: el texto de QuantityTicketsEmitted. */
function screenText(
  summary: EventTicketSummary,
  maxAvailable?: number,
  { showOrganizers = true, showScanned = true } = {},
) {
  return renderToStaticMarkup(
    createElement(QuantityTicketsEmitted, {
      summary,
      maxAvailable,
      showOrganizers,
      showScanned,
    }),
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function metricsOf(eventIds: string[], scope: NightMetricsScope) {
  return sumNightMetrics(
    await getNightMetrics(load.db, eventIds, scope, {
      byOrganizer: false,
      entriesPerMinute: false,
    }),
  );
}

async function assignOrganizer(
  eventId: string,
  organizerId: string,
  ticketAmount: number,
) {
  await load.raw.query(
    `INSERT INTO "eventXOrganizer" ("eventId", "organizerId", "ticketAmount")
     VALUES ($1, $2, $3)`,
    [eventId, organizerId, ticketAmount],
  );
}

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('legacy_views'));
  const { raw } = load;

  const adminId = await insertUser(raw, 'ADMIN');
  admin = callerFor(load.db, { id: adminId, role: 'ADMIN' });
  jefaId = await insertUser(raw, 'CHIEF_ORGANIZER');
  martinId = await insertUser(raw, 'ORGANIZER', { chiefOrganizerId: jefaId });
  carlaId = await insertUser(raw, 'ORGANIZER');

  // El 20/11 a las 20:00 en Argentina.
  fiesta = await insertEvent(raw, {
    name: 'Fiesta de prueba',
    startingDate: START,
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 100 },
      { name: 'Organizador', price: 0, maxAvailable: 100 },
    ],
  });
  const [general, organizer] = (
    await raw.query(
      `SELECT id FROM "ticketType" WHERE "eventId" = $1 ORDER BY "sortOrder"`,
      [fiesta.eventId],
    )
  ).rows.map((row) => row.id as string);
  await assignOrganizer(fiesta.eventId, jefaId, 10);
  await assignOrganizer(fiesta.eventId, martinId, 5);
  await assignOrganizer(fiesta.eventId, carlaId, 5);

  // De la jefa, paga: una entró y la otra se escaneó tres días antes (una
  // prueba, que no cuenta como ingreso).
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: jefaId,
    totalAmount: 20_000,
    tickets: [
      { typeId: general, scans: [30] },
      { typeId: general, scans: [-3 * DAY] },
    ],
  });
  // De Martín (equipo de la jefa): dos invitaciones, una entró.
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'FREE',
    invitedById: martinId,
    tickets: [{ typeId: general, scans: [40] }, { typeId: general }],
  });
  // De Martín, a cobrar en el lugar: cuenta (las tarjetas antes no la
  // contaban).
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'BOOKED',
    paymentMethod: 'ON_SITE',
    invitedById: martinId,
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [50] }],
  });
  // De Carla, sin pagar: no cuenta.
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: carlaId,
    totalAmount: 10_000,
    tickets: [{ typeId: general }],
  });
  // Venta directa, entró.
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [60] }],
  });
  // Organizadores: aparte.
  await insertGroup(raw, {
    eventId: fiesta.eventId,
    status: 'FREE',
    isOrganizerGroup: true,
    tickets: [{ typeId: organizer, scans: [10] }, { typeId: organizer }],
  });

  // La frontera de noviembre y diciembre, en hora argentina (UTC-3).
  const boundaryEvents: [string, string, 'PAID' | 'FREE', number][] = [
    ['30/11 23:00', '2026-12-01T02:00:00.000Z', 'FREE', 1],
    ['01/12 05:59', '2026-12-01T08:59:00.000Z', 'PAID', 1],
    ['01/12 06:00', '2026-12-01T09:00:00.000Z', 'PAID', 1],
    ['31/12 23:00', '2027-01-01T02:00:00.000Z', 'FREE', 2],
    ['01/01 06:00', '2027-01-01T09:00:00.000Z', 'FREE', 1],
  ];
  for (const [name, startsAt, status, tickets] of boundaryEvents) {
    const created = await insertEvent(raw, {
      name: `Evento ${name}`,
      startingDate: new Date(startsAt),
      ticketTypes: [{ name: 'General', price: 10_000, maxAvailable: 100 }],
    });
    boundary.set(name, created.eventId);
    await assignOrganizer(created.eventId, martinId, 5);
    await insertGroup(raw, {
      eventId: created.eventId,
      status,
      paymentMethod: status === 'PAID' ? 'MERCADO_PAGO' : null,
      invitedById: martinId,
      totalAmount: status === 'PAID' ? 10_000 * tickets : 0,
      tickets: Array.from({ length: tickets }, () => ({
        typeId: created.ticketTypeIds[0],
      })),
    });
  }
});

after(async () => {
  await load?.close();
});

describe('página del evento (QuantityTicketsEmitted)', () => {
  it('el admin ve las cuentas de nightMetrics, con las pruebas aparte', async () => {
    const [metrics] = await getNightMetrics(load.db, [fiesta.eventId]);
    const summary = await getEventTicketSummary(load.db, fiesta.eventId, {
      kind: 'all',
    });

    assert.deepEqual(summary, {
      valid: metrics.tickets.valid,
      entered: metrics.tickets.entered,
      scannedOutsideWindow: metrics.tickets.scannedOutsideWindow,
      organizers: metrics.organizers,
    });
    assert.deepEqual(summary, {
      valid: 6,
      entered: 4,
      scannedOutsideWindow: 1,
      organizers: { valid: 2, entered: 1 },
    });

    // Antes contaba cualquier escaneo: 5, con la prueba de tres días antes.
    const event = await admin.events.getBySlug(fiesta.slug);
    assert.ok(event);
    const naiveScanned = event.ticketGroups
      .filter(isNightTicket)
      .flatMap((tg) => tg.emittedTickets)
      .filter((ticket) => ticket.scannedAt !== null).length;
    assert.equal(naiveScanned, 5);

    assert.equal(
      screenText(summary!, 10),
      [
        `Tickets emitidos: 6 de 10 (${formatShare(6, 10)})`,
        `Ingresaron: 4 de 6 (${formatShare(4, 6)})`,
        `Organizadores que ingresaron: 1 de 2 (${formatShare(1, 2)})`,
        '1 escaneada fuera del horario del evento: no cuenta como ingreso.',
      ].join(' '),
    );
  });

  it('el organizador ve lo suyo y quien lidera, lo de su equipo', async () => {
    const [metrics] = await getNightMetrics(load.db, [fiesta.eventId], {
      kind: 'all',
    });
    const byOrganizer = new Map(
      metrics.byOrganizer.map((row) => [row.id, row]),
    );

    const cases = [
      { viewer: martinId, isTeamLead: false, ids: [martinId] },
      { viewer: jefaId, isTeamLead: true, ids: [jefaId, martinId] },
    ];
    for (const { viewer, isTeamLead, ids } of cases) {
      const scopeIds = await organizerScopeIds(load.db, viewer, isTeamLead);
      assert.deepEqual([...scopeIds].sort(), [...ids].sort());

      const summary = await getEventTicketSummary(load.db, fiesta.eventId, {
        kind: 'invitedBy',
        userIds: scopeIds,
      });
      const [scoped] = await getNightMetrics(load.db, [fiesta.eventId], {
        kind: 'invitedBy',
        userIds: scopeIds,
      });
      assert.deepEqual(summary, {
        valid: scoped.tickets.valid,
        entered: scoped.tickets.entered,
        scannedOutsideWindow: scoped.tickets.scannedOutsideWindow,
        organizers: scoped.organizers,
      });
      // Lo mismo que las filas por organizador de Estadísticas.
      const rows = ids.map((id) => byOrganizer.get(id)!);
      assert.equal(
        summary!.valid,
        rows.reduce((sum, row) => sum + row.valid, 0),
      );
      assert.equal(
        summary!.entered,
        rows.reduce((sum, row) => sum + row.entered, 0),
      );
    }

    const jefa = await getEventTicketSummary(load.db, fiesta.eventId, {
      kind: 'invitedBy',
      userIds: [jefaId, martinId],
    });
    assert.deepEqual(jefa, {
      valid: 5,
      entered: 3,
      scannedOutsideWindow: 1,
      organizers: { valid: 0, entered: 0 },
    });
  });
});

describe('página del organizador: la línea de arriba y "Mis invitados"', () => {
  it('dan los mismos números para el mismo organizador y para quien lidera', async () => {
    const cases = [
      { viewer: martinId, isTeamLead: false, valid: 3 },
      { viewer: jefaId, isTeamLead: true, valid: 5 },
    ];
    for (const { viewer, isTeamLead, valid } of cases) {
      // Lo mismo que arma la página.
      const summary = await getEventTicketSummary(load.db, fiesta.eventId, {
        kind: 'invitedBy',
        userIds: await organizerScopeIds(load.db, viewer, isTeamLead),
      });
      const guests = await getMyGuests(load.db, {
        eventId: fiesta.eventId,
        viewerId: viewer,
        isTeam: isTeamLead,
      });
      assert.ok(summary && guests);
      const count = countGuests(guests.guests);

      assert.deepEqual(
        {
          valid: count.valid,
          entered: count.entered,
          outsideWindow: count.outsideWindow,
          pending: count.pending,
        },
        {
          valid: summary.valid,
          entered: summary.entered,
          outsideWindow: summary.scannedOutsideWindow,
          pending:
            summary.valid - summary.entered - summary.scannedOutsideWindow,
        },
      );
      assert.equal(summary.valid, valid);

      // El organizador ve sólo "Tickets emitidos": los ingresos están en
      // "Mis invitados", con la misma cuenta.
      assert.equal(
        screenText(summary, 10, { showOrganizers: false, showScanned: false }),
        `Tickets emitidos: ${valid} de 10 (${formatShare(valid, 10)})`,
      );
    }
  });
});

describe('tarjetas de organizadores', () => {
  it('cuentan las mismas entradas que las filas por organizador', async () => {
    const event = await admin.events.getBySlug(fiesta.slug);
    assert.ok(event);
    const [metrics] = await getNightMetrics(load.db, [fiesta.eventId]);
    const validOf = (id: string) =>
      metrics.byOrganizer.find((row) => row.id === id)?.valid ?? 0;

    const cards = buildAdminOrganizerCards(event);
    const chief = cards.find((card) => card.isChief && card.id === jefaId);
    assert.deepEqual(
      chief && {
        emittedCount: chief.emittedCount,
        emissionPercent: chief.emissionPercent,
      },
      {
        emittedCount: validOf(jefaId) + validOf(martinId),
        emissionPercent: percentOf(validOf(jefaId) + validOf(martinId), 15),
      },
    );
    for (const id of [martinId, carlaId]) {
      const card = cards.find((item) => !item.isChief && item.id === id);
      assert.equal(card?.emittedCount, validOf(id));
      assert.equal(card?.emissionPercent, percentOf(validOf(id), 5));
    }
    // Martín: dos invitaciones y la de cobro en el lugar (antes, 2).
    assert.equal(validOf(martinId), 3);

    const team = buildChiefTeamOrganizerCards(event, jefaId);
    assert.deepEqual(
      team.map((card) => [card.id, card.emittedCount]),
      [[martinId, validOf(martinId)]],
    );
  });
});

describe('ficha del organizador (organizer.getStatsById)', () => {
  it('lo propio y lo del equipo, aparte, con las cuentas de nightMetrics', async () => {
    const novemberIds = [
      fiesta.eventId,
      boundary.get('30/11 23:00')!,
      boundary.get('01/12 05:59')!,
    ];
    const expected = async (userIds: string[]) => {
      const totals = await metricsOf(novemberIds, {
        kind: 'invitedBy',
        userIds,
      });
      return {
        sold: totals.tickets.sold,
        invitations: totals.tickets.valid - totals.tickets.sold,
        valid: totals.tickets.valid,
        entered: totals.tickets.entered,
        attendance: percentOf(totals.tickets.entered, totals.tickets.valid),
        raised: totals.raised,
      };
    };

    const jefa = await admin.organizer.getStatsById({
      organizerId: jefaId,
      ...NOVEMBER,
    });
    assert.deepEqual(jefa, {
      own: await expected([jefaId]),
      team: { ...(await expected([martinId])), members: 1 },
    });
    assert.deepEqual(jefa.own, {
      sold: 2,
      invitations: 0,
      valid: 2,
      entered: 1,
      attendance: 50,
      raised: 20_000,
    });

    const martin = await admin.organizer.getStatsById({
      organizerId: martinId,
      ...NOVEMBER,
    });
    assert.deepEqual(martin, { own: await expected([martinId]), team: null });
    // Fiesta: 2 invitaciones + 1 a cobrar; 30/11: 1 invitación; 01/12 05:59: 1 paga.
    assert.deepEqual(
      { sold: martin.own.sold, invitations: martin.own.invitations },
      { sold: 2, invitations: 3 },
    );
  });
});

describe('rangos de fechas: de 06:00 a 06:00 en Argentina', () => {
  const namesOf = (rows: { name: string }[]) =>
    rows
      .map((row) => row.name)
      .filter((name) => name.startsWith('Evento '))
      .sort();

  it('un evento de las 23:00 del último día es de ese mes, uno de las 05:59 también', async () => {
    assert.deepEqual(namesOf(await admin.statistics.getEventsStats(NOVEMBER)), [
      'Evento 01/12 05:59',
      'Evento 30/11 23:00',
    ]);
    assert.deepEqual(namesOf(await admin.statistics.getEventsStats(DECEMBER)), [
      'Evento 01/12 06:00',
      'Evento 31/12 23:00',
    ]);
  });

  it('un día solo es esa fecha: de las 06:00 a las 05:59 del siguiente', async () => {
    const day = await admin.statistics.getEventsStats({
      from: '2026-11-30',
      to: '2026-11-30',
    });
    assert.deepEqual(namesOf(day), [
      'Evento 01/12 05:59',
      'Evento 30/11 23:00',
    ]);
    const firstOfDecember = await admin.statistics.getEventsStats({
      from: '2026-12-01',
      to: '2026-12-01',
    });
    assert.deepEqual(namesOf(firstOfDecember), ['Evento 01/12 06:00']);
  });

  it('el panel y la ficha suman los mismos eventos del rango', async () => {
    const decemberIds = [
      boundary.get('01/12 06:00')!,
      boundary.get('31/12 23:00')!,
    ];
    const all = await metricsOf(decemberIds, { kind: 'all' });
    const stats = await admin.statistics.getStatistics(DECEMBER);
    assert.equal(stats.totalTickets, all.tickets.valid);
    assert.equal(stats.totalSold, all.tickets.sold);
    assert.equal(stats.totalRaised, all.raised);
    assert.equal(stats.totalTickets, 3);

    const martin = await admin.organizer.getStatsById({
      organizerId: martinId,
      ...DECEMBER,
    });
    assert.equal(martin.own.valid, 3);
    assert.equal(martin.own.sold, 1);
    assert.equal(martin.own.invitations, 2);
  });

  it('una fecha (lo que mandaban las pantallas antes) vale por su día', async () => {
    const asDates = {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-31T00:00:00.000Z'),
    };
    assert.deepEqual(
      await admin.statistics.getEventsStats(asDates),
      await admin.statistics.getEventsStats(DECEMBER),
    );
    assert.deepEqual(
      await admin.organizer.getStatsById({
        organizerId: martinId,
        ...asDates,
      }),
      await admin.organizer.getStatsById({
        organizerId: martinId,
        ...DECEMBER,
      }),
    );
  });

  it('rechaza un día que no existe', async () => {
    await assert.rejects(
      admin.statistics.getEventsStats({ from: '2026-11-31', to: '2026-12-01' }),
    );
  });
});
