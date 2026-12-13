/**
 * "Mis invitados" del organizador cuenta igual que las métricas de la noche:
 * mismas entradas (sin organizadores ni reservas sin pagar) y mismo horario de
 * ingreso, con sus bordes y las fechas de repuesto. El jefe ve a su equipo y
 * nadie ve datos nuevos. Llama al router real contra el Postgres de prueba
 * (LOAD_ADMIN_DATABASE_URL).
 *
 *   npm run test:night-metrics
 */
import '@tests/load/bootstrap';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { TRPCError } from '@trpc/server';

import { callerFor } from '@tests/load/lib/caller';
import {
  createScenarioDatabase,
  openLoadDb,
  type LoadDb,
} from '@tests/load/lib/db';
import { insertEvent, insertUser } from '@tests/load/lib/seed';
import { at, insertGroup, START } from '@tests/night-metrics/seed';
import {
  countGuests,
  groupGuests,
  matchesFilter,
  type Guest,
} from '@/lib/my-guests';
import { getNightMetrics } from '@/server/services/nightMetrics';

const DAY = 24 * 60;

let load: LoadDb;
let anaId: string;
let betoId: string;
let carlaId: string;
let night: string;
let noEnd: string;
let endBeforeStart: string;
const ticketIds: Record<string, string> = {};

async function ticketsOf(groupId: string) {
  const { rows } = await load.raw.query(
    `SELECT id FROM "emittedTicket" WHERE "ticketGroupId" = $1 ORDER BY "shortId"`,
    [groupId],
  );
  return rows.map((row) => row.id as string);
}

async function insertCode(
  ticketId: string,
  organizerId: string,
  shortId: number,
  sharedWith: string,
) {
  await load.raw.query(
    `INSERT INTO "ticketXOrganizer" ("ticketId", "organizerId", "eventId", code, "shortId", shared, "sharedWith")
     VALUES ($1, $2, $3, $4, $5, true, $6)`,
    [
      ticketId,
      organizerId,
      night,
      randomUUID().slice(0, 6).toUpperCase(),
      shortId,
      sharedWith,
    ],
  );
}

/** Una noche con una invitación de Beto por cada escaneo (minutos desde START). */
async function windowNight(
  name: string,
  scans: number[],
  endingDate: string | null,
) {
  const created = await insertEvent(load.raw, {
    name,
    startingDate: START,
    ticketTypes: [{ name: 'General', price: 0, maxAvailable: 100 }],
  });
  await load.raw.query(`UPDATE event SET "endingDate" = $2 WHERE id = $1`, [
    created.eventId,
    endingDate,
  ]);
  await insertGroup(load.raw, {
    eventId: created.eventId,
    status: 'FREE',
    invitedById: betoId,
    tickets: scans.map((minutes) => ({
      typeId: created.ticketTypeIds[0],
      scans: [minutes],
    })),
  });
  return created.eventId;
}

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('my_guests'));
  const { raw } = load;

  anaId = await insertUser(raw, 'CHIEF_ORGANIZER');
  betoId = await insertUser(raw, 'ORGANIZER', { chiefOrganizerId: anaId });
  carlaId = await insertUser(raw, 'ORGANIZER');

  // START a las 20:00 de Argentina; termina 8 h después. Horario de ingreso:
  // de −360 a +840 minutos.
  const created = await insertEvent(raw, {
    name: 'Noche de invitados',
    inviteCondition: 'INVITATION',
    startingDate: START,
    ticketTypes: [
      { name: 'General', price: 0, maxAvailable: 100 },
      { name: 'Organizador', price: 0, maxAvailable: 100 },
    ],
  });
  night = created.eventId;
  const [general, organizer] = created.ticketTypeIds;

  // Ana: una entró, una falta, una se escaneó tres días antes (prueba).
  const anaFree = await insertGroup(raw, {
    eventId: night,
    status: 'FREE',
    invitedById: anaId,
    tickets: [
      { typeId: general, scans: [30] },
      { typeId: general },
      { typeId: general, scans: [-3 * DAY] },
    ],
  });
  [ticketIds.anaEntered, ticketIds.anaPending, ticketIds.anaTest] =
    await ticketsOf(anaFree);
  // Ana: multiescaneo; manda el primero, que fue antes del horario.
  const anaPaid = await insertGroup(raw, {
    eventId: night,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [-400, 60] }],
  });
  [ticketIds.anaMulti] = await ticketsOf(anaPaid);

  // Beto: justo cuando abre, justo cuando cierra y un minuto después.
  const betoFree = await insertGroup(raw, {
    eventId: night,
    status: 'FREE',
    invitedById: betoId,
    tickets: [
      { typeId: general, scans: [-360] },
      { typeId: general, scans: [840] },
      { typeId: general, scans: [841] },
    ],
  });
  [ticketIds.betoOpen, ticketIds.betoClose, ticketIds.betoLate] =
    await ticketsOf(betoFree);
  // Beto: una entrada vieja, escaneada sin historial.
  const betoLegacy = await insertGroup(raw, {
    eventId: night,
    status: 'FREE',
    invitedById: betoId,
    tickets: [{ typeId: general, legacyScanAt: 100 }],
  });
  [ticketIds.betoLegacy] = await ticketsOf(betoLegacy);
  // Beto: a cobrar en el lugar, cuenta; sin pagar por Mercado Pago, no.
  const betoOnSite = await insertGroup(raw, {
    eventId: night,
    status: 'BOOKED',
    paymentMethod: 'ON_SITE',
    invitedById: betoId,
    totalAmount: 10_000,
    tickets: [{ typeId: general }],
  });
  [ticketIds.betoOnSite] = await ticketsOf(betoOnSite);
  const betoUnpaid = await insertGroup(raw, {
    eventId: night,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: betoId,
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [50] }],
  });
  [ticketIds.betoUnpaid] = await ticketsOf(betoUnpaid);
  // La entrada de organizador de Beto: no es un invitado.
  await insertGroup(raw, {
    eventId: night,
    status: 'FREE',
    invitedById: betoId,
    isOrganizerGroup: true,
    tickets: [{ typeId: organizer, scans: [10] }],
  });
  // Carla no es del equipo de Ana.
  const carla = await insertGroup(raw, {
    eventId: night,
    status: 'FREE',
    invitedById: carlaId,
    tickets: [{ typeId: general, scans: [20] }],
  });
  [ticketIds.carla] = await ticketsOf(carla);

  await insertCode(ticketIds.anaEntered, anaId, 7, 'Juli');
  await insertCode(ticketIds.betoOpen, betoId, 12, 'Primo de Beto');

  // Fechas de repuesto (las mismas de nightMetrics): sin fin, la noche dura
  // 12 h; con el fin antes del inicio, también. Horario: de −360 a +1080.
  noEnd = await windowNight('Sin fin', [1020, 1140], null);
  endBeforeStart = await windowNight(
    'Fin antes del inicio',
    [60, 1020, 1140],
    at(-20 * 60),
  );
});

after(async () => {
  await load?.close();
});

const organizerFor = (id: string) =>
  callerFor(load.db, { id, role: 'ORGANIZER' });
const chiefFor = (id: string) =>
  callerFor(load.db, { id, role: 'CHIEF_ORGANIZER' });

function statusById(guests: Guest[]) {
  return Object.fromEntries(guests.map((g) => [g.id, g.status]));
}

async function assertMatchesNightMetrics(
  eventId: string,
  userIds: string[],
  guests: Guest[],
) {
  const [metrics] = await getNightMetrics(load.db, [eventId], {
    kind: 'invitedBy',
    userIds,
  });
  assert.deepEqual(countGuests(guests), {
    valid: metrics.tickets.valid,
    entered: metrics.tickets.entered,
    pending: metrics.tickets.pending,
    outsideWindow: metrics.tickets.scannedOutsideWindow,
  });
  // Lo que muestra cada filtro de la pantalla.
  const shown = (filter: 'missing' | 'entered' | 'outsideWindow') =>
    guests.filter((g) => matchesFilter(g, filter)).length;
  assert.equal(shown('missing'), metrics.tickets.pending);
  assert.equal(shown('entered'), metrics.tickets.entered);
  assert.equal(shown('outsideWindow'), metrics.tickets.scannedOutsideWindow);
  return metrics;
}

describe('organizer.getMyGuests', () => {
  it('el organizador ve sólo sus entradas de la noche, con el horario de nightMetrics', async () => {
    const result = await organizerFor(betoId).organizer.getMyGuests(night);
    assert.equal(result.isTeam, false);
    assert.deepEqual(statusById(result.guests), {
      [ticketIds.betoOpen]: 'entered',
      [ticketIds.betoClose]: 'entered',
      [ticketIds.betoLate]: 'outsideWindow',
      [ticketIds.betoLegacy]: 'entered',
      [ticketIds.betoOnSite]: 'pending',
    });
    const metrics = await assertMatchesNightMetrics(
      night,
      [betoId],
      result.guests,
    );
    assert.deepEqual(result.entryWindow, {
      from: metrics.entryWindow.from,
      to: metrics.entryWindow.to,
    });
    assert.deepEqual(result.entryWindow, { from: at(-360), to: at(840) });
  });

  it('con escaneos fuera de horario, "Faltan entrar" es el pending de nightMetrics', async () => {
    // Beto: tres entraron, una se escaneó un minuto después de cerrar y una
    // (a cobrar en el lugar) nunca se escaneó. Antes "Faltan entrar" daba 2
    // (todas menos las que entraron); las demás pantallas, 1.
    const result = await organizerFor(betoId).organizer.getMyGuests(night);
    assert.equal(result.isTeam, false);
    const metrics = await assertMatchesNightMetrics(
      night,
      [betoId],
      result.guests,
    );
    assert.deepEqual(
      {
        valid: metrics.tickets.valid,
        entered: metrics.tickets.entered,
        pending: metrics.tickets.pending,
        scannedOutsideWindow: metrics.tickets.scannedOutsideWindow,
      },
      { valid: 5, entered: 3, pending: 1, scannedOutsideWindow: 1 },
    );
    assert.deepEqual(
      result.guests.filter((g) => matchesFilter(g, 'missing')).map((g) => g.id),
      [ticketIds.betoOnSite],
    );
  });

  it('la hora de ingreso es el primer escaneo (o la guardada, sin historial)', async () => {
    const { guests } = await organizerFor(betoId).organizer.getMyGuests(night);
    const byId = new Map(guests.map((g) => [g.id, g]));
    assert.equal(byId.get(ticketIds.betoOpen)?.entryAt, at(-360));
    assert.equal(byId.get(ticketIds.betoLegacy)?.entryAt, at(100));
    assert.equal(byId.get(ticketIds.betoOnSite)?.entryAt, null);
  });

  it('el jefe ve su equipo agrupado, con las mismas cuentas por organizador', async () => {
    const result = await chiefFor(anaId).organizer.getMyGuests(night);
    assert.equal(result.isTeam, true);
    assert.deepEqual(statusById(result.guests), {
      [ticketIds.anaEntered]: 'entered',
      [ticketIds.anaPending]: 'pending',
      [ticketIds.anaTest]: 'outsideWindow',
      [ticketIds.anaMulti]: 'outsideWindow',
      [ticketIds.betoOpen]: 'entered',
      [ticketIds.betoClose]: 'entered',
      [ticketIds.betoLate]: 'outsideWindow',
      [ticketIds.betoLegacy]: 'entered',
      [ticketIds.betoOnSite]: 'pending',
    });
    assert.ok(!result.guests.some((g) => g.id === ticketIds.carla));
    assert.ok(!result.guests.some((g) => g.id === ticketIds.betoUnpaid));

    const metrics = await assertMatchesNightMetrics(
      night,
      [anaId, betoId],
      result.guests,
    );
    const groups = groupGuests(result.guests, result.organizers);
    assert.deepEqual(
      groups.map(({ id, isMe, valid, entered }) => ({
        id,
        isMe,
        valid,
        entered,
      })),
      [
        { id: anaId, isMe: true, valid: 4, entered: 1 },
        { id: betoId, isMe: false, valid: 5, entered: 3 },
      ],
    );
    for (const group of groups) {
      const official = metrics.byOrganizer.find((o) => o.id === group.id);
      assert.deepEqual(
        { valid: group.valid, entered: group.entered },
        { valid: official?.valid, entered: official?.entered },
      );
      assert.equal(group.name, official?.name);
    }
  });

  it('las fechas de repuesto dan el mismo horario que nightMetrics', async () => {
    for (const eventId of [noEnd, endBeforeStart]) {
      const result = await organizerFor(betoId).organizer.getMyGuests(eventId);
      const metrics = await assertMatchesNightMetrics(
        eventId,
        [betoId],
        result.guests,
      );
      assert.deepEqual(result.entryWindow, { from: at(-360), to: at(1080) });
      assert.equal(metrics.entryWindow.to, at(1080));
    }
    const { guests } = await organizerFor(betoId).organizer.getMyGuests(noEnd);
    assert.deepEqual(guests.map((g) => g.status).sort(), [
      'entered',
      'outsideWindow',
    ]);
  });

  it('el "para quién" de un código sólo lo ve quien lo compartió', async () => {
    const mine = await organizerFor(betoId).organizer.getMyGuests(night);
    const code = mine.guests.find((g) => g.id === ticketIds.betoOpen);
    assert.equal(code?.codeShortId, 12);
    assert.equal(code?.sharedWith, 'Primo de Beto');

    const chief = await chiefFor(anaId).organizer.getMyGuests(night);
    const fromTeam = chief.guests.find((g) => g.id === ticketIds.betoOpen);
    assert.equal(fromTeam?.codeShortId, 12);
    assert.equal(fromTeam?.sharedWith, null);
    const own = chief.guests.find((g) => g.id === ticketIds.anaEntered);
    assert.equal(own?.sharedWith, 'Juli');
  });

  it('no trae datos personales nuevos: sólo el nombre de cada invitado', async () => {
    const { guests } = await chiefFor(anaId).organizer.getMyGuests(night);
    for (const g of guests) {
      assert.deepEqual(Object.keys(g).sort(), [
        'codeShortId',
        'entryAt',
        'fullName',
        'id',
        'organizerId',
        'sharedWith',
        'status',
        'ticketTypeName',
      ]);
    }
  });

  it('Carla no ve a nadie de Ana ni de Beto', async () => {
    const { guests } = await organizerFor(carlaId).organizer.getMyGuests(night);
    assert.deepEqual(
      guests.map((g) => g.id),
      [ticketIds.carla],
    );
  });

  it('un evento que no existe da NOT_FOUND', async () => {
    await assert.rejects(
      organizerFor(betoId).organizer.getMyGuests(randomUUID()),
      (error: unknown) =>
        error instanceof TRPCError && error.code === 'NOT_FOUND',
    );
  });
});
