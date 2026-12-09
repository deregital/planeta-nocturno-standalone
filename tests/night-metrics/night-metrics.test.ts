/**
 * Métricas de la noche contra un Postgres real con las migraciones del repo:
 * qué cuenta como entrada, como ingreso y como recaudado, y el alcance por
 * organizador. Usa la misma base que la prueba de carga
 * (LOAD_ADMIN_DATABASE_URL, por defecto postgres://postgres:pg@localhost:5432).
 *
 *   npm run test:night-metrics
 */
import '@tests/load/bootstrap';

import type { Pool } from 'pg';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  createScenarioDatabase,
  openLoadDb,
  type LoadDb,
} from '@tests/load/lib/db';
import { insertEvent, insertUser } from '@tests/load/lib/seed';
import { at, insertGroup, START } from '@tests/night-metrics/seed';
import { getCalendarStatsByEventId } from '@/server/services/calendarEventStats';
import {
  getNightMetrics,
  sumNightMetrics,
} from '@/server/services/nightMetrics';

let load: LoadDb;
let eventA: string;
let eventB: string;
let deletedEvent: string;
/** Noches para probar el horario de ingreso (ver `windowNight`). */
let edges: string;
let endBeforeStart: string;
let noStart: string;
let noEnd: string;
let noDates: string;
let capped: string;
let anaId: string;
let betoId: string;
let types: Record<'general' | 'invitation' | 'organizer' | 'multi', string>;

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('night_metrics'));
  const { raw } = load;

  anaId = await insertUser(raw, 'ORGANIZER');
  betoId = await insertUser(raw, 'ORGANIZER');
  await raw.query(`UPDATE "user" SET "fullName" = 'Ana Pérez' WHERE id = $1`, [
    anaId,
  ]);
  await raw.query(`UPDATE "user" SET "fullName" = 'Beto Gómez' WHERE id = $1`, [
    betoId,
  ]);

  const a = await insertEvent(raw, {
    name: 'Noche A',
    startingDate: START,
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 100 },
      { name: 'Invitación', price: 0, maxAvailable: 100 },
      { name: 'Organizador', price: 0, maxAvailable: 100 },
      { name: 'Multipase', price: 10_000, maxAvailable: 100 },
    ],
  });
  eventA = a.eventId;
  const [general, invitation, organizer, multi] = a.ticketTypeIds;
  types = { general, invitation, organizer, multi };
  await raw.query(
    `UPDATE "ticketType" SET "allowMultipleScans" = true WHERE id = $1`,
    [multi],
  );

  // Paga, de Ana: una entró a los 30 minutos y la otra no vino.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 20_000,
    tickets: [{ typeId: general, scans: [30] }, { typeId: general }],
  });
  // Invitación canjeada de Beto.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'FREE',
    invitedById: betoId,
    tickets: [{ typeId: invitation, scans: [31] }],
  });
  // A cobrar en el lugar: cuenta y entró, pero todavía no es recaudado.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'ON_SITE',
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [30], gender: 'male' }],
  });
  // Reservas sin pagar: van aparte.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 20_000,
    tickets: [{ typeId: general }, { typeId: general }],
  });
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'TRANSFER',
    tickets: [{ typeId: general }],
  });
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: null,
    tickets: [{ typeId: general }],
  });
  // Un medio de pago sin balde propio.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'TALO',
    tickets: [{ typeId: general }],
  });
  // Entradas de los organizadores: aparte.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'FREE',
    isOrganizerGroup: true,
    tickets: [{ typeId: organizer, scans: [10] }, { typeId: organizer }],
  });
  // Un grupo de organizadores pagado y con monto: tampoco es recaudado.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    isOrganizerGroup: true,
    totalAmount: 99_000,
    tickets: [{ typeId: organizer }],
  });
  // Paga, de Ana, escaneada tres días antes: una prueba, no un ingreso.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 10_000,
    tickets: [{ typeId: general, scans: [-3 * 24 * 60] }],
  });
  // Multipase de Beto: el ingreso es el primer escaneo, el reingreso no suma.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: betoId,
    totalAmount: 10_000,
    tickets: [{ typeId: multi, scans: [45, 90], gender: 'male' }],
  });
  // Escaneada antes de que existiera el historial de escaneos.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'FREE',
    invitedById: betoId,
    tickets: [{ typeId: invitation, legacyScanAt: 45 }],
  });
  // Compra arrepentida: sus entradas ya están en la papelera.
  const withdrawnGroup = await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 50_000,
    tickets: [],
  });
  await raw.query(
    `INSERT INTO "withdrawalRequest" ("ticketGroupId", "eventId", "eventName", "ticketCount",
       "fullName", mail, dni, amount, "refundAccount")
     VALUES ($1, $2, 'Noche A', 5, 'Persona', 'persona@mail.test', '30000000', 50000, 'alias.prueba')`,
    [withdrawnGroup, eventA],
  );

  const b = await insertEvent(raw, {
    name: 'Noche B',
    startingDate: START,
    ticketTypes: [{ name: 'General', price: 5_000, maxAvailable: 100 }],
  });
  eventB = b.eventId;
  await insertGroup(raw, {
    eventId: eventB,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 5_000,
    tickets: [{ typeId: b.ticketTypeIds[0], scans: [5] }],
  });

  // Horario de ingreso: START−6h a fin+6h. insertEvent pone el fin a las 8 h,
  // así que el horario va de −360 a +840 minutos.
  edges = await windowNight(raw, 'Bordes', [
    -360, // justo cuando abre el horario: ingreso
    -361, // un minuto antes: prueba
    780, // cinco horas después del fin: ingreso
    840, // justo cuando cierra el horario: ingreso
    841, // un minuto después: prueba (sin fin serían 12 h y habría entrado)
  ]);
  // Fin antes del inicio (el servidor lo aceptaba): la noche dura 12 h.
  endBeforeStart = await windowNight(
    raw,
    'Fin antes del inicio',
    [60, 17 * 60, 19 * 60],
    { endingDate: at(-20 * 60) },
  );
  // Sin inicio: empieza 12 h antes del fin (+8 h), o sea a las −4 h.
  noStart = await windowNight(raw, 'Sin inicio', [-11 * 60, 60], {
    startingDate: null,
  });
  // Sin fin: dura 12 h.
  noEnd = await windowNight(raw, 'Sin fin', [17 * 60, 19 * 60], {
    endingDate: null,
  });
  // Sin fechas: no hay horario, cuenta cualquier escaneo.
  noDates = await windowNight(raw, 'Sin fechas', [-3 * 24 * 60, 60], {
    startingDate: null,
    endingDate: null,
  });

  // Un fin a tres días: se recorta a 24 h del inicio, y el horario cierra a
  // las 30 h (24 + 6).
  capped = await windowNight(
    raw,
    'Fin a tres días',
    [23 * 60, 30 * 60, 30 * 60 + 1, 2 * 24 * 60],
    { endingDate: at(3 * 24 * 60) },
  );

  const deleted = await insertEvent(raw, {
    name: 'Noche borrada',
    startingDate: START,
    ticketTypes: [{ name: 'General', price: 5_000, maxAvailable: 100 }],
  });
  deletedEvent = deleted.eventId;
  await raw.query(`UPDATE event SET "isDeleted" = true WHERE id = $1`, [
    deletedEvent,
  ]);
});

/** Una noche con una entrada paga por cada escaneo (minutos desde START). */
async function windowNight(
  raw: Pool,
  name: string,
  scans: number[],
  dates: { startingDate?: string | null; endingDate?: string | null } = {},
) {
  const night = await insertEvent(raw, {
    name,
    startingDate: START,
    ticketTypes: [{ name: 'General', price: 1_000, maxAvailable: 100 }],
  });
  if ('startingDate' in dates) {
    await raw.query(`UPDATE event SET "startingDate" = $2 WHERE id = $1`, [
      night.eventId,
      dates.startingDate,
    ]);
  }
  if ('endingDate' in dates) {
    await raw.query(`UPDATE event SET "endingDate" = $2 WHERE id = $1`, [
      night.eventId,
      dates.endingDate,
    ]);
  }
  await insertGroup(raw, {
    eventId: night.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: scans.length * 1_000,
    tickets: scans.map((minutes) => ({
      typeId: night.ticketTypeIds[0],
      scans: [minutes],
    })),
  });
  return night.eventId;
}

after(async () => {
  await load?.close();
});

describe('getNightMetrics', () => {
  it('cuenta entradas, ingresos, pruebas y pendientes con una sola definición', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA]);

    assert.deepEqual(metrics.tickets, {
      valid: 7,
      sold: 5,
      entered: 5,
      pending: 1,
      scannedOutsideWindow: 1,
    });
    assert.equal(
      metrics.tickets.entered +
        metrics.tickets.scannedOutsideWindow +
        metrics.tickets.pending,
      metrics.tickets.valid,
    );
    // El grupo de organizadores pagado suma a `organizers`, no al recaudado.
    assert.deepEqual(metrics.organizers, { valid: 3, entered: 1 });
    assert.deepEqual(metrics.unpaid, {
      mercadoPago: 2,
      transfer: 1,
      checkout: 1,
      other: 1,
    });
    assert.equal(metrics.raised, 40_000);
    assert.equal(metrics.firstEntryAt, at(30));
    assert.equal(metrics.lastEntryAt, at(45));
    assert.equal(metrics.event.startingDate, START.toISOString());
    assert.deepEqual(metrics.entryWindow, {
      from: at(-6 * 60),
      to: at(14 * 60),
      fallback: null,
      endCapped: false,
    });
  });

  it('arma la curva por minuto con el primer escaneo de cada entrada', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA]);

    assert.deepEqual(metrics.entriesPerMinute, [
      { minute: at(30), entries: 2 },
      { minute: at(31), entries: 1 },
      { minute: at(45), entries: 2 },
    ]);
  });

  it('desglosa por tipo de entrada y por organizador', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA]);

    assert.deepEqual(
      metrics.byTicketType.map(({ id, name, valid, entered }) => ({
        id,
        name,
        valid,
        entered,
      })),
      [
        { id: types.general, name: 'General', valid: 4, entered: 2 },
        { id: types.invitation, name: 'Invitación', valid: 2, entered: 2 },
        { id: types.multi, name: 'Multipase', valid: 1, entered: 1 },
      ],
    );
    assert.deepEqual(metrics.byOrganizer, [
      { id: anaId, name: 'Ana Pérez', valid: 3, entered: 1 },
      { id: betoId, name: 'Beto Gómez', valid: 3, entered: 3 },
      { id: null, name: 'Sin organizador', valid: 1, entered: 1 },
    ]);
    assert.deepEqual(metrics.byGender, [
      { gender: 'female', valid: 5, entered: 3 },
      { gender: 'male', valid: 2, entered: 2 },
    ]);
  });

  it('sin el desglose por organizador ni la curva, no los arma', async () => {
    const [full] = await getNightMetrics(load.db, [eventA]);
    const [lean] = await getNightMetrics(
      load.db,
      [eventA],
      { kind: 'all' },
      { byOrganizer: false, entriesPerMinute: false },
    );

    assert.deepEqual(lean.byOrganizer, []);
    assert.deepEqual(lean.entriesPerMinute, []);
    assert.deepEqual(
      { ...lean, byOrganizer: null, entriesPerMinute: null, asOf: null },
      { ...full, byOrganizer: null, entriesPerMinute: null, asOf: null },
    );
  });

  it('limita todo a las compras e invitaciones del organizador', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA], {
      kind: 'invitedBy',
      userIds: [anaId],
    });

    assert.deepEqual(metrics.tickets, {
      valid: 3,
      sold: 3,
      entered: 1,
      pending: 1,
      scannedOutsideWindow: 1,
    });
    assert.deepEqual(metrics.organizers, { valid: 0, entered: 0 });
    assert.deepEqual(metrics.unpaid, {
      mercadoPago: 0,
      transfer: 0,
      checkout: 0,
      other: 0,
    });
    assert.equal(metrics.raised, 30_000);
    assert.deepEqual(
      metrics.byOrganizer.map((row) => row.id),
      [anaId],
    );

    const [empty] = await getNightMetrics(load.db, [eventA], {
      kind: 'invitedBy',
      userIds: [],
    });
    assert.equal(empty.tickets.valid, 0);
    assert.equal(empty.raised, 0);
  });

  it('resuelve varias noches juntas, en el orden pedido, sin las borradas', async () => {
    const metrics = await getNightMetrics(load.db, [
      eventB,
      deletedEvent,
      eventA,
      eventB,
    ]);

    assert.deepEqual(
      metrics.map((row) => row.event.id),
      [eventB, eventA],
    );
    assert.equal(metrics[0].tickets.entered, 1);
    assert.equal(metrics[0].raised, 5_000);
    assert.equal(metrics[1].tickets.valid, 7);
    assert.deepEqual(await getNightMetrics(load.db, []), []);
    assert.deepEqual(await getNightMetrics(load.db, [randomUUID()]), []);
  });
});

describe('horario de ingreso', () => {
  it('cuenta los bordes del horario y deja afuera los escaneos tardíos', async () => {
    const [metrics] = await getNightMetrics(load.db, [edges]);

    assert.deepEqual(metrics.entryWindow, {
      from: at(-360),
      to: at(840),
      fallback: null,
      endCapped: false,
    });
    assert.equal(metrics.tickets.entered, 3);
    assert.equal(metrics.tickets.scannedOutsideWindow, 2);
    assert.equal(metrics.firstEntryAt, at(-360));
    assert.equal(metrics.lastEntryAt, at(840));
    assert.deepEqual(
      metrics.entriesPerMinute.map((row) => row.minute),
      [at(-360), at(780), at(840)],
    );
  });

  it('con el fin antes del inicio, la noche dura 12 h en vez de quedar vacía', async () => {
    const [metrics] = await getNightMetrics(load.db, [endBeforeStart]);

    assert.deepEqual(metrics.entryWindow, {
      from: at(-360),
      to: at(18 * 60),
      fallback: 'endBeforeStart',
      endCapped: false,
    });
    assert.equal(metrics.tickets.entered, 2);
    assert.equal(metrics.tickets.scannedOutsideWindow, 1);
  });

  it('sin inicio, la noche empieza 12 h antes del fin', async () => {
    const [metrics] = await getNightMetrics(load.db, [noStart]);

    assert.deepEqual(metrics.entryWindow, {
      from: at(-10 * 60),
      to: at(14 * 60),
      fallback: 'noStart',
      endCapped: false,
    });
    assert.equal(metrics.tickets.entered, 1);
    assert.equal(metrics.tickets.scannedOutsideWindow, 1);
  });

  it('sin fin, la noche dura 12 h', async () => {
    const [metrics] = await getNightMetrics(load.db, [noEnd]);

    assert.deepEqual(metrics.entryWindow, {
      from: at(-360),
      to: at(18 * 60),
      fallback: 'noEnd',
      endCapped: false,
    });
    assert.equal(metrics.tickets.entered, 1);
    assert.equal(metrics.tickets.scannedOutsideWindow, 1);
  });

  it('un fin a más de 24 h del inicio se recorta: el horario cierra a las 30 h', async () => {
    const [metrics] = await getNightMetrics(load.db, [capped]);

    assert.deepEqual(metrics.entryWindow, {
      from: at(-360),
      to: at(30 * 60),
      fallback: null,
      endCapped: true,
    });
    assert.equal(metrics.tickets.entered, 2);
    assert.equal(metrics.tickets.scannedOutsideWindow, 2);
    assert.equal(metrics.lastEntryAt, at(30 * 60));
  });

  it('sin fechas no hay horario: cuenta cualquier escaneo', async () => {
    const [metrics] = await getNightMetrics(load.db, [noDates]);

    assert.deepEqual(metrics.entryWindow, {
      from: null,
      to: null,
      fallback: 'noDates',
      endCapped: false,
    });
    assert.equal(metrics.tickets.entered, 2);
    assert.equal(metrics.tickets.scannedOutsideWindow, 0);
  });
});

describe('fecha, estado y lo cobrado por tipo', () => {
  it('cada evento trae su fecha (cortando a las 06:00) y su estado', async () => {
    const [a, noDatesMetrics] = await getNightMetrics(load.db, [
      eventA,
      noDates,
    ]);
    assert.equal(a.nightKey, '2026-11-20');
    // Las pruebas corren después de la fecha: cerrada.
    assert.equal(a.status, 'closed');
    assert.equal(noDatesMetrics.nightKey, null);
    assert.equal(noDatesMetrics.status, 'closed');
  });

  it('reparte lo cobrado por tipo y los tipos suman justo el total', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA]);
    assert.deepEqual(
      metrics.byTicketType.map(({ name, raised, paidTickets }) => [
        name,
        raised,
        paidTickets,
      ]),
      [
        ['General', 30_000, 3],
        ['Invitación', 0, 0],
        ['Multipase', 10_000, 1],
      ],
    );
    assert.equal(metrics.raisedUnallocated, 0);
    const cents = (value: number) => Math.round(value * 100);
    assert.equal(
      metrics.byTicketType.reduce((sum, type) => sum + cents(type.raised), 0) +
        cents(metrics.raisedUnallocated),
      cents(metrics.raised),
    );
  });

  it('por organizador, lo cobrado por tipo es sólo lo suyo', async () => {
    const [metrics] = await getNightMetrics(load.db, [eventA], {
      kind: 'invitedBy',
      userIds: [anaId],
    });
    assert.equal(metrics.raised, 30_000);
    assert.deepEqual(
      metrics.byTicketType.map(({ name, raised }) => [name, raised]),
      [['General', 30_000]],
    );
  });
});

describe('sumNightMetrics', () => {
  it('suma varias noches, cada una con su horario', async () => {
    const metrics = await getNightMetrics(load.db, [eventA, eventB, edges]);
    const totals = sumNightMetrics(metrics);

    assert.deepEqual(totals.tickets, {
      valid: 7 + 1 + 5,
      sold: 5 + 1 + 5,
      entered: 5 + 1 + 3,
      pending: 1,
      scannedOutsideWindow: 1 + 0 + 2,
    });
    assert.equal(totals.raised, 40_000 + 5_000 + 5_000);
    assert.deepEqual(totals.organizers, { valid: 3, entered: 1 });
    assert.deepEqual(totals.byGender, [
      { gender: 'female', valid: 11, entered: 7 },
      { gender: 'male', valid: 2, entered: 2 },
    ]);
    assert.equal(sumNightMetrics([]).tickets.valid, 0);
  });
});

describe('tope de las consultas', () => {
  it('corta una consulta trabada en vez de esperarla', async () => {
    const blocker = await load.raw.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        'LOCK TABLE "emittedTicket" IN ACCESS EXCLUSIVE MODE',
      );
      const startedAt = Date.now();
      await assert.rejects(
        getNightMetrics(
          load.db,
          [eventA],
          { kind: 'all' },
          { statementTimeoutMs: 300 },
        ),
        (error: Error & { cause?: { code?: string } }) =>
          // 57014: canceling statement due to statement timeout
          (error.cause?.code ?? (error as { code?: string }).code) === '57014',
      );
      assert.ok(Date.now() - startedAt < 3_000, 'no esperó al lock');
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });
});

describe('getCalendarStatsByEventId', () => {
  it('muestra en el calendario las mismas cuentas que las métricas de la noche', async () => {
    const stats = await getCalendarStatsByEventId(load.db, eventA);

    // La entrada escaneada tres días antes es una prueba: no cuenta como
    // escaneada en el calendario (antes daba 6 de 7).
    assert.deepEqual(stats, {
      ticketsSold: 5,
      ticketsIssued: 7,
      ticketsScanned: 5,
      // Entero, como en todas las pantallas (percentOf): 5 de 7 es 71 %.
      attendanceRate: 71,
      totalRaised: 40_000,
    });
  });

  it('da ceros para un evento que no existe', async () => {
    assert.deepEqual(await getCalendarStatsByEventId(load.db, randomUUID()), {
      ticketsSold: 0,
      ticketsIssued: 0,
      ticketsScanned: 0,
      attendanceRate: 0,
      totalRaised: 0,
    });
  });
});
