/**
 * Las estadísticas de la app (panel del admin, tabla comparativa, gráfico por
 * hora y la ficha del organizador) cuentan con las métricas de la noche: sin
 * organizadores ni reservas sin pagar, con el cobro en el lugar y sólo los
 * ingresos dentro del horario. Llama a los routers reales contra el Postgres
 * de prueba (LOAD_ADMIN_DATABASE_URL).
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
import { EVENT_END_BEFORE_START_MESSAGE } from '@/lib/event-dates';

const DAY = 24 * 60;
// START es a las 20:00 en Argentina; las compras se emiten un día antes.
const SOLD_AT_20 = -DAY;
const SOLD_AT_21 = -DAY + 60;
const SOLD_AT_23 = -DAY + 180;
const RANGE = {
  from: new Date(START.getTime() - 86_400_000),
  to: new Date(START.getTime() + 7 * 86_400_000),
};

let load: LoadDb;
let admin: ReturnType<typeof callerFor>;
let anaId: string;
let betoId: string;
let north: string;
let south: string;
let night1: { eventId: string; slug: string };
let night2: string;

async function insertLocation(name: string) {
  const id = randomUUID();
  await load.raw.query(
    `INSERT INTO location (id, name, address, "googleMapsUrl", capacity)
     VALUES ($1, $2, 'Calle 123', 'https://maps.example.com', 500)`,
    [id, name],
  );
  return id;
}

async function insertNight(
  name: string,
  startingDate: Date,
  locationId: string,
) {
  const night = await insertEvent(load.raw, {
    name,
    startingDate,
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 100 },
      { name: 'Organizador', price: 0, maxAvailable: 100 },
    ],
  });
  await load.raw.query(`UPDATE event SET "locationId" = $2 WHERE id = $1`, [
    night.eventId,
    locationId,
  ]);
  return night;
}

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('in_app_stats'));
  const { raw } = load;

  const adminId = await insertUser(raw, 'ADMIN');
  admin = callerFor(load.db, { id: adminId, role: 'ADMIN' });
  anaId = await insertUser(raw, 'CHIEF_ORGANIZER');
  betoId = await insertUser(raw, 'ORGANIZER', { chiefOrganizerId: anaId });
  const carlaId = await insertUser(raw, 'ORGANIZER');

  north = await insertLocation('Club Norte');
  south = await insertLocation('Club Sur');

  night1 = await insertNight('Noche 1', START, north);
  const [general, organizer] = (
    await raw.query(
      `SELECT id FROM "ticketType" WHERE "eventId" = $1 ORDER BY "sortOrder"`,
      [night1.eventId],
    )
  ).rows.map((row) => row.id as string);
  // Paga, de Ana: una entró y la otra se escaneó tres días antes (prueba).
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 20_000,
    createdAt: SOLD_AT_20,
    tickets: [
      { typeId: general, scans: [30] },
      { typeId: general, scans: [-3 * DAY] },
    ],
  });
  // Invitación de Beto (del equipo de Ana).
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'FREE',
    invitedById: betoId,
    createdAt: SOLD_AT_21,
    tickets: [{ typeId: general, scans: [40], gender: 'male' }],
  });
  // A cobrar en el lugar: cuenta (antes no).
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'BOOKED',
    paymentMethod: 'ON_SITE',
    totalAmount: 10_000,
    createdAt: SOLD_AT_20,
    tickets: [{ typeId: general, scans: [50] }],
  });
  // Reserva sin pagar de Carla: no cuenta.
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: carlaId,
    totalAmount: 10_000,
    createdAt: SOLD_AT_23,
    tickets: [{ typeId: general }],
  });
  // Organizadores, uno pagado y con monto: no cuentan (antes sí).
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'FREE',
    isOrganizerGroup: true,
    createdAt: SOLD_AT_23,
    tickets: [{ typeId: organizer, scans: [10] }],
  });
  await insertGroup(raw, {
    eventId: night1.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    isOrganizerGroup: true,
    totalAmount: 50_000,
    createdAt: SOLD_AT_23,
    tickets: [{ typeId: organizer }],
  });

  // Dos días después, en el mismo lugar: una paga de Beto que entró.
  const second = await insertNight(
    'Noche 2',
    new Date(START.getTime() + 2 * 86_400_000),
    north,
  );
  night2 = second.eventId;
  await insertGroup(raw, {
    eventId: night2,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: betoId,
    totalAmount: 10_000,
    createdAt: SOLD_AT_20,
    tickets: [{ typeId: second.ticketTypeIds[0], scans: [2 * DAY + 60] }],
  });

  // Fuera del rango y borrada: no aparecen.
  const later = await insertNight(
    'Noche del mes que viene',
    new Date(START.getTime() + 60 * 86_400_000),
    north,
  );
  await insertGroup(raw, {
    eventId: later.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    tickets: [{ typeId: later.ticketTypeIds[0], scans: [60 * DAY + 30] }],
  });
  const deleted = await insertNight('Noche borrada', START, north);
  await insertGroup(raw, {
    eventId: deleted.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    tickets: [{ typeId: deleted.ticketTypeIds[0], scans: [30] }],
  });
  await raw.query(`UPDATE event SET "isDeleted" = true WHERE id = $1`, [
    deleted.eventId,
  ]);
});

after(async () => {
  await load?.close();
});

describe('statistics (panel del admin)', () => {
  it('suma las noches del rango con la misma cuenta que la noche', async () => {
    const stats = await admin.statistics.getStatistics(RANGE);

    assert.deepEqual(stats, {
      totalRaised: 30_000,
      totalSold: 4,
      totalTickets: 5,
      totalScanned: 4,
      scannedPercentage: 80,
      genderCounts: { female: 3, male: 1 },
    });
  });

  it('por evento, cuenta esa noche sola', async () => {
    const stats = await admin.statistics.getStatistics({
      ...RANGE,
      eventId: night1.eventId,
    });

    assert.deepEqual(stats, {
      totalRaised: 20_000,
      totalSold: 3,
      totalTickets: 4,
      totalScanned: 3,
      scannedPercentage: 75,
      genderCounts: { female: 2, male: 1 },
    });
  });

  it('la tabla comparativa trae cada noche del rango y cada lugar', async () => {
    assert.deepEqual(await admin.statistics.getEventsStats(RANGE), [
      {
        id: night1.eventId,
        name: 'Noche 1',
        attendance: 3,
        totalRaised: 20_000,
        totalSold: 3,
        totalEmitted: 4,
      },
      {
        id: night2,
        name: 'Noche 2',
        attendance: 1,
        totalRaised: 10_000,
        totalSold: 1,
        totalEmitted: 1,
      },
    ]);

    const locations = await admin.statistics.getLocationsStats(RANGE);
    assert.deepEqual(
      locations.find((place) => place.id === north),
      {
        id: north,
        name: 'Club Norte',
        attendance: 4,
        totalRaised: 30_000,
        totalSold: 4,
        totalEmitted: 5,
      },
    );
    assert.deepEqual(
      locations.find((place) => place.id === south),
      {
        id: south,
        name: 'Club Sur',
        attendance: 0,
        totalRaised: 0,
        totalSold: 0,
        totalEmitted: 0,
      },
    );
  });

  it('el gráfico por hora cuenta las entradas de la noche, en hora argentina', async () => {
    const perHour = await admin.statistics.getEmittedTicketsPerHour({
      ...RANGE,
      eventId: night1.eventId,
    });

    // Las de organizadores y la reserva sin pagar (a las 23) no están.
    assert.deepEqual(perHour, {
      chartData: [
        { hour: '20:00', 'Noche 1': 3 },
        { hour: '21:00', 'Noche 1': 1 },
      ],
      events: [{ id: night1.eventId, name: 'Noche 1' }],
    });

    const range = await admin.statistics.getEmittedTicketsPerHour(RANGE);
    assert.deepEqual(range.chartData, [
      { hour: '20:00', 'Noche 1': 3, 'Noche 2': 1 },
      { hour: '21:00', 'Noche 1': 1, 'Noche 2': 0 },
    ]);
  });
});

describe('organizer.getStatsById (ficha del organizador)', () => {
  it('separa lo propio de lo del equipo, con vendidas e invitaciones aparte', async () => {
    // Ana: su compra paga (una entró, la otra es una prueba fuera de horario).
    // Su equipo (Beto): una invitación y una paga, las dos entraron.
    assert.deepEqual(
      await admin.organizer.getStatsById({ organizerId: anaId, ...RANGE }),
      {
        own: {
          sold: 2,
          invitations: 0,
          valid: 2,
          entered: 1,
          attendance: 50,
          raised: 20_000,
        },
        team: {
          sold: 1,
          invitations: 1,
          valid: 2,
          entered: 2,
          attendance: 100,
          raised: 10_000,
          members: 1,
        },
      },
    );
    assert.deepEqual(
      await admin.organizer.getStatsById({ organizerId: betoId, ...RANGE }),
      {
        own: {
          sold: 1,
          invitations: 1,
          valid: 2,
          entered: 2,
          attendance: 100,
          raised: 10_000,
        },
        team: null,
      },
    );
  });
});

describe('fechas del evento', () => {
  const eventFields = {
    name: 'Noche mal cargada',
    description: 'Evento de prueba',
    coverImageUrl: 'https://example.com/cover.jpg',
    videoUrl: null,
    startingDate: new Date(at(0)),
    endingDate: new Date(at(-60)),
    minAge: null,
    isActive: false,
    locationId: null,
    categoryId: null,
    authorizedUsers: [],
    inviteCondition: 'TRADITIONAL' as const,
    extraTicketData: false,
    serviceFee: null,
    emailNotification: null,
    ticketSlugVisibleInPdf: false,
    hasSimpleInvitation: false,
    descriptionTitleVisible: true,
  };
  const rejectsDates = (error: unknown) =>
    error instanceof TRPCError &&
    error.code === 'BAD_REQUEST' &&
    error.message === EVENT_END_BEFORE_START_MESSAGE;

  it('el servidor rechaza un fin anterior al inicio, al crear y al editar', async () => {
    await assert.rejects(
      admin.events.create({
        event: eventFields,
        ticketTypes: [],
        organizersInput: [],
        questions: [],
      }),
      rejectsDates,
    );
    await assert.rejects(
      admin.events.update({
        event: { ...eventFields, id: night1.eventId, slug: night1.slug },
        ticketTypes: [],
        organizersInput: [],
        questions: [],
      }),
      rejectsDates,
    );

    const { rows } = await load.raw.query(
      `SELECT "endingDate" > "startingDate" AS ok FROM event WHERE id = $1`,
      [night1.eventId],
    );
    assert.equal(rows[0].ok, true, 'la noche no cambió');
  });
});
