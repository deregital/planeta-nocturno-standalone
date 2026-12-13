/**
 * El informe de la noche del admin de la productora (getNightReport), la
 * lista de noches y la comparación con las noches anteriores, contra un
 * Postgres real con las migraciones del repo (LOAD_ADMIN_DATABASE_URL, por
 * defecto postgres://postgres:pg@localhost:5432).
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
import { addDays } from '@/lib/night-stats';
import {
  ageBands,
  BASELINE_LOOKBACK_DAYS,
  defaultNightKey,
  getBaseline,
  getNightList,
  getNightReport,
  type NightReport,
} from '@/server/services/nightMetrics';

const DAY = 24 * 60;
const P1 = -7 * DAY; // una noche anterior, en minutos desde START
const P2 = -14 * DAY;

let load: LoadDb;
let anaId: string;
let eventA: string;
let eventB: string;
let lateEvent: string;
let lateType: string;
let invitationType: string;
let previous1: string;
let previous2: string;

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('night_report'));
  const { raw } = load;
  anaId = await insertUser(raw, 'ORGANIZER');

  // ── Noches anteriores ──
  // P1: 30 entradas, 25 ingresaron (10 a los 5 minutos, 10 a los 20 y 5 a los 35).
  const p1 = await insertEvent(raw, {
    name: 'Anterior 1',
    startingDate: new Date(START.getTime() + P1 * 60_000),
    ticketTypes: [{ name: 'General', price: 5_000, maxAvailable: 100 }],
  });
  previous1 = p1.eventId;
  const p1Type = p1.ticketTypeIds[0];
  const p1Entries = [
    ...Array<number>(10).fill(5),
    ...Array<number>(10).fill(20),
    ...Array<number>(5).fill(35),
  ];
  await insertGroup(raw, {
    eventId: previous1,
    status: 'FREE',
    createdAt: P1 - DAY,
    tickets: p1Entries.map((minute, index) => ({
      typeId: p1Type,
      scans: [P1 + minute],
      // Vuelve esta noche, escrito con espacios.
      dni: index === 0 ? '30 111 222' : undefined,
    })),
  });
  await insertGroup(raw, {
    eventId: previous1,
    status: 'FREE',
    createdAt: P1 - DAY,
    tickets: [
      // Escaneada tres días antes de su noche: una prueba, no vino.
      { typeId: p1Type, scans: [P1 - 3 * DAY], dni: '40111222' },
      { typeId: p1Type },
      { typeId: p1Type },
      { typeId: p1Type },
      { typeId: p1Type },
    ],
  });
  // Entró como organizador: no cuenta como alguien que vino.
  await insertGroup(raw, {
    eventId: previous1,
    status: 'FREE',
    isOrganizerGroup: true,
    createdAt: P1 - DAY,
    tickets: [{ typeId: p1Type, scans: [P1 + 10], dni: '50111222' }],
  });

  // P2: 10 ingresos, muy chica para comparar, pero alguien vuelve.
  const p2 = await insertEvent(raw, {
    name: 'Anterior 2',
    startingDate: new Date(START.getTime() + P2 * 60_000),
    ticketTypes: [{ name: 'General', price: 0, maxAvailable: 100 }],
  });
  previous2 = p2.eventId;
  await insertGroup(raw, {
    eventId: previous2,
    status: 'FREE',
    createdAt: P2 - DAY,
    tickets: Array.from({ length: 10 }, (_, index) => ({
      typeId: p2.ticketTypeIds[0],
      scans: [P2 + 30],
      dni: index === 0 ? '60111222' : undefined,
    })),
  });

  // ── Esta noche: A (paga) y B (sólo invitaciones) a la misma hora ──
  const a = await insertEvent(raw, {
    name: 'Noche A',
    startingDate: START,
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 100 },
      { name: 'VIP', price: 30_000, maxAvailable: 100 },
      { name: 'Cortesía', price: 0, maxAvailable: 100 },
    ],
  });
  eventA = a.eventId;
  const [general, vip, courtesy] = a.ticketTypeIds;

  // Más de 7 días antes; $40.000 + 10 % de cargo: General 11.000 y VIP 33.000.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 44_000,
    createdAt: -10 * DAY,
    paidAt: -10 * DAY + 5,
    tickets: [
      {
        typeId: general,
        scans: [10],
        dni: '30111222',
        gender: 'female',
        // Cumple 18 al día siguiente de la noche.
        birthDate: '2008-11-21',
      },
      { typeId: vip, scans: [20], gender: 'male', birthDate: '2008-11-20' },
    ],
  });
  // De 3 a 7 días antes, pagada dos días antes de la noche.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 20_000,
    createdAt: -5 * DAY,
    paidAt: -2 * DAY,
    tickets: [
      { typeId: general, scans: [25], dni: '40111222' },
      { typeId: general },
    ],
  });
  // El último día, a cobrar en el lugar: cuenta y entró, pero no es cobrado.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'ON_SITE',
    totalAmount: 10_000,
    createdAt: -30,
    tickets: [{ typeId: general, scans: [40], dni: '50111222' }],
  });
  // Reserva sin pagar: aparte.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    createdAt: -60,
    tickets: [{ typeId: general }],
  });
  // Organizadores, pagado y con monto: aparte.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    isOrganizerGroup: true,
    totalAmount: 99_000,
    tickets: [{ typeId: general, scans: [5] }],
  });
  // Arrepentida: no es cobrado.
  const withdrawn = await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 50_000,
    tickets: [],
  });
  await raw.query(
    `INSERT INTO "withdrawalRequest" ("ticketGroupId", "eventId", "eventName", "ticketCount",
       "fullName", mail, dni, amount, "refundAccount")
     VALUES ($1, $2, 'Noche A', 1, 'Persona', 'persona@mail.test', '30000000', 50000, 'alias.prueba')`,
    [withdrawn, eventA],
  );
  // Pagada, con sus entradas ya borradas: cobrada, sin tipo.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 15_000,
    tickets: [],
  });
  // Con la noche empezada, de Ana.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'FREE',
    invitedById: anaId,
    createdAt: 30,
    tickets: [{ typeId: courtesy, scans: [50] }],
  });
  // Un día y medio antes, escaneada tres días antes: una prueba.
  await insertGroup(raw, {
    eventId: eventA,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    createdAt: -36 * 60,
    paidAt: -36 * 60,
    tickets: [{ typeId: general, scans: [-3 * DAY] }],
  });

  const b = await insertEvent(raw, {
    name: 'Noche B',
    inviteCondition: 'INVITATION',
    startingDate: START,
    ticketTypes: [{ name: 'Invitación', price: 0, maxAvailable: 500 }],
  });
  eventB = b.eventId;
  const invitation = b.ticketTypeIds[0];
  invitationType = invitation;
  // Carga masiva: 20 entradas con la misma fecha y género (5 de Ana).
  for (let index = 0; index < 20; index += 1) {
    await insertGroup(raw, {
      eventId: eventB,
      status: 'FREE',
      invitedById: index < 5 ? anaId : null,
      createdAt: -3 * DAY,
      tickets: [
        {
          typeId: invitation,
          scans: index < 10 ? [60] : [],
          gender: 'female',
          birthDate: '2008-01-01',
        },
      ],
    });
  }
  // 19 iguales no llegan a ser carga masiva.
  for (let index = 0; index < 19; index += 1) {
    await insertGroup(raw, {
      eventId: eventB,
      status: 'FREE',
      createdAt: -2 * DAY,
      tickets: [
        {
          typeId: invitation,
          scans: [70],
          gender: 'male',
          birthDate: '2009-05-05',
        },
      ],
    });
  }
  await insertGroup(raw, {
    eventId: eventB,
    status: 'FREE',
    createdAt: -2 * DAY,
    tickets: [
      { typeId: invitation, scans: [80], gender: '', birthDate: 'nope' },
    ],
  });
  // Vino a P2.
  await insertGroup(raw, {
    eventId: eventB,
    status: 'FREE',
    createdAt: -2 * DAY,
    tickets: [{ typeId: invitation, scans: [90], dni: '60111222' }],
  });

  // Empieza 00:30 del día siguiente (en Argentina): es de la misma noche.
  const late = await insertEvent(raw, {
    name: 'Trasnoche',
    startingDate: new Date(START.getTime() + 4.5 * 3_600_000),
    ticketTypes: [{ name: 'General', price: 0, maxAvailable: 10 }],
  });
  lateEvent = late.eventId;
  lateType = late.ticketTypeIds[0];
  const deleted = await insertEvent(raw, {
    name: 'Borrada',
    startingDate: START,
    ticketTypes: [{ name: 'General', price: 0, maxAvailable: 10 }],
  });
  await raw.query(`UPDATE event SET "isDeleted" = true WHERE id = $1`, [
    deleted.eventId,
  ]);
});

after(async () => {
  await load?.close();
});

/** Un evento de prueba que se borra al terminar (para no tocar las demás). */
async function withEvent<T>(
  seed: Parameters<typeof insertEvent>[1],
  run: (created: Awaited<ReturnType<typeof insertEvent>>) => Promise<T>,
) {
  const created = await insertEvent(load.raw, seed);
  try {
    return await run(created);
  } finally {
    await load.raw.query(`UPDATE event SET "isDeleted" = true WHERE id = $1`, [
      created.eventId,
    ]);
  }
}

/** Saca compras sembradas en una prueba, con sus entradas y escaneos. */
async function removeGroups(groupIds: string[]) {
  await load.raw.query(
    `DELETE FROM "emittedTicketScan" WHERE "emittedTicketId" IN
       (SELECT id FROM "emittedTicket" WHERE "ticketGroupId" = ANY($1::uuid[]))`,
    [groupIds],
  );
  await load.raw.query(
    `DELETE FROM "emittedTicket" WHERE "ticketGroupId" = ANY($1::uuid[])`,
    [groupIds],
  );
  await load.raw.query(
    `DELETE FROM "ticketTypePerGroup" WHERE "ticketGroupId" = ANY($1::uuid[])`,
    [groupIds],
  );
  await load.raw.query(`DELETE FROM "ticketGroup" WHERE id = ANY($1::uuid[])`, [
    groupIds,
  ]);
}

/** Cuando ya cerraron todas las fechas sembradas. */
const AFTER_ALL = at(30 * DAY);

async function report(eventIds: string[], scope?: { userIds: string[] }) {
  const result = await getNightReport(
    load.db,
    eventIds,
    scope ? { kind: 'invitedBy', userIds: scope.userIds } : { kind: 'all' },
  );
  assert.ok(result);
  return result;
}

const counts = (rows: { valid: number; entered: number }[]) =>
  rows.map(({ valid, entered }) => [valid, entered]);

describe('getNightReport: los totales', () => {
  it('cuenta igual que las métricas de la noche, y la noche cerró', async () => {
    const night = await report([eventA]);
    assert.deepEqual(night.totals.tickets, {
      valid: 7,
      sold: 6,
      entered: 5,
      pending: 1,
      scannedOutsideWindow: 1,
    });
    assert.deepEqual(night.totals.organizers, { valid: 1, entered: 1 });
    assert.equal(night.totals.unpaid.mercadoPago, 1);
    assert.equal(night.totals.raised, 89_000);
    assert.equal(night.status, 'closed');
    assert.equal(night.nightKey, '2026-11-20');
    assert.equal(night.startsAt, START.toISOString());
  });

  it('suma los eventos de la noche y junta los tipos con el mismo nombre', async () => {
    const night = await report([eventA, eventB]);
    assert.equal(night.events.length, 2);
    assert.equal(night.totals.tickets.valid, 7 + 41);
    assert.equal(night.totals.tickets.entered, 5 + 31);
    assert.deepEqual(
      night.byTicketType.map((type) => type.name),
      ['General', 'VIP', 'Cortesía', 'Invitación'],
    );
  });

  it('devuelve null si ningún evento existe', async () => {
    assert.equal(
      await getNightReport(load.db, ['00000000-0000-4000-8000-000000000000']),
      null,
    );
  });
});

describe('getNightReport: lo cobrado', () => {
  let night: NightReport;
  before(async () => {
    night = await report([eventA]);
  });

  it('reparte cada compra por el precio de lista de sus tipos', () => {
    assert.deepEqual(
      night.byTicketType.map(
        ({ name, valid, entered, raised, paidTickets }) => [
          name,
          valid,
          entered,
          raised,
          paidTickets,
        ],
      ),
      [
        ['General', 5, 3, 41_000, 4],
        ['VIP', 1, 1, 33_000, 1],
        ['Cortesía', 1, 1, 0, 0],
      ],
    );
    // Lo de una compra sin entradas va aparte, para que los tipos sumen el total.
    assert.equal(night.money.withoutTickets, 15_000);
    assert.equal(
      night.byTicketType.reduce((sum, type) => sum + type.raised, 0) +
        night.money.withoutTickets,
      night.money.raised,
    );
  });

  it('sale del mismo reparto que las métricas de cada evento', () => {
    const [metrics] = night.events;
    assert.deepEqual(
      metrics.byTicketType.map(({ name, raised }) => [name, raised]),
      night.byTicketType.map(({ name, raised }) => [name, raised]),
    );
    assert.equal(metrics.raisedUnallocated, night.money.withoutTickets);
  });

  it('por día de pago, sin organizadores, reservas ni arrepentidas', () => {
    assert.deepEqual(night.money.byDay, [
      { day: '2026-11-10', raised: 44_000, purchases: 1 },
      { day: '2026-11-18', raised: 20_000, purchases: 1 },
      { day: '2026-11-19', raised: 25_000, purchases: 2 },
    ]);
    assert.equal(night.money.raised, 89_000);
    assert.equal(night.money.purchases, 4);
    assert.equal(night.money.paidTickets, 5);
    assert.equal(night.hasPaidTickets, true);
  });

  it('una noche de invitaciones no tiene plata', async () => {
    const invitations = await report([eventB]);
    assert.equal(invitations.hasPaidTickets, false);
    assert.equal(invitations.money.raised, 0);
    assert.deepEqual(invitations.money.byDay, []);
  });
});

describe('getNightReport: cuándo se sacaron', () => {
  it('agrupa por días antes del inicio, con la asistencia de cada grupo', async () => {
    const night = await report([eventA]);
    assert.deepEqual(
      night.anticipation.buckets.map(({ bucket, valid, entered }) => [
        bucket,
        valid,
        entered,
      ]),
      [
        ['lastDay', 2, 2],
        ['days1to2', 1, 0],
        ['days3to7', 2, 1],
        ['moreThan7', 2, 2],
      ],
    );
    assert.deepEqual(night.anticipation.duringNight, { valid: 1, entered: 1 });
  });

  it('cuenta las entradas por el día (en Argentina) en que se sacaron', async () => {
    const night = await report([eventA]);
    assert.deepEqual(
      night.ticketsByDay.map(({ day, valid, entered }) => [
        day,
        valid,
        entered,
      ]),
      [
        ['2026-11-10', 2, 2],
        ['2026-11-15', 2, 1],
        ['2026-11-19', 1, 0],
        ['2026-11-20', 2, 2],
      ],
    );
  });
});

describe('getNightReport: la puerta', () => {
  it('arma la curva de a 15 minutos desde el inicio, con el pico y los cuartos', async () => {
    const night = await report([eventA]);
    assert.deepEqual(
      night.entries.perStep.map(({ offsetMinutes, entries }) => [
        offsetMinutes,
        entries,
      ]),
      [
        [0, 1],
        [15, 2],
        [30, 1],
        [45, 1],
      ],
    );
    const minute = (value: number) =>
      new Date(START.getTime() + value * 60_000).toISOString();
    assert.deepEqual(night.entries.peak, { at: minute(15), entries: 2 });
    assert.deepEqual(night.entries.quartiles, {
      p25: minute(20),
      p50: minute(25),
      p75: minute(40),
    });
    assert.equal(night.totals.firstEntryAt, minute(10));
    assert.equal(night.totals.lastEntryAt, minute(50));
  });
});

describe('getNightReport: quiénes entraron', () => {
  it('saca la edad el día de la noche y va en tramos fijos si no se concentra', async () => {
    const night = await report([eventA]);
    assert.deepEqual(
      night.demographics.byGender.map(({ gender, valid, entered }) => [
        gender,
        valid,
        entered,
      ]),
      [
        ['female', 6, 4],
        ['male', 1, 1],
      ],
    );
    assert.deepEqual(
      night.demographics.byAge.map(({ age, valid, entered }) => [
        age,
        valid,
        entered,
      ]),
      [
        [17, 1, 1],
        [18, 1, 1],
        [26, 5, 3],
      ],
    );
    assert.deepEqual(
      night.demographics.ageBands.map((band) => band.label),
      ['Menos de 18', '18 a 20', '21 a 24', '25 a 29'],
    );
    assert.deepEqual(counts(night.demographics.ageBands), [
      [1, 1],
      [1, 1],
      [0, 0],
      [5, 3],
    ]);
  });

  it('una carga masiva (20 iguales en el evento) va como sin dato; 19 no', async () => {
    const night = await report([eventB]);
    assert.deepEqual(night.demographics.bulkLoaded, { valid: 20, entered: 10 });
    assert.deepEqual(
      night.demographics.byGender.map(({ gender, valid, entered }) => [
        gender,
        valid,
        entered,
      ]),
      [
        ['male', 19, 19],
        ['female', 1, 1],
        ['unknown', 21, 11],
      ],
    );
    assert.deepEqual(night.demographics.unknownAge, { valid: 21, entered: 11 });
    // Casi todos de 17: año por año, con la punta de arriba junta.
    assert.deepEqual(
      night.demographics.ageBands.map(({ label, valid, entered }) => [
        label,
        valid,
        entered,
      ]),
      [
        ['17', 19, 19],
        ['18 o más', 1, 1],
      ],
    );
  });

  it('la carga masiva se mide en todo el evento, aunque se vean sólo unas', async () => {
    const night = await report([eventB], { userIds: [anaId] });
    assert.equal(night.totals.tickets.valid, 5);
    assert.deepEqual(night.demographics.bulkLoaded, { valid: 5, entered: 5 });
  });

  it('cuenta personas que ya vinieron a una noche anterior', async () => {
    // 30111222 vino a P1 (escrito con espacios). 40111222 sólo tuvo una
    // prueba en P1 y 50111222 entró como organizador: no cuentan.
    assert.deepEqual((await report([eventA])).repeat, {
      people: 5,
      returning: 1,
    });
    // B suma a 60111222, que vino a P2.
    assert.deepEqual((await report([eventA, eventB])).repeat, {
      people: 5 + 31,
      returning: 2,
    });
  });

  it('vuelve quien vino a otra fecha, aunque fuera unas horas antes; la misma fecha no cuenta', async () => {
    // La trasnoche del 20/11 empieza a las 00:30 del 21 y la matiné del 21/11
    // a las 11:00: 10 horas y media después, pero otra fecha. Antes (12 h
    // para atrás) no contaba como vuelta.
    await withEvent(
      {
        name: 'Matiné',
        startingDate: new Date('2026-11-21T14:00:00Z'),
        ticketTypes: [{ name: 'General', price: 0, maxAvailable: 10 }],
      },
      async (matinee) => {
        const groups = [
          await insertGroup(load.raw, {
            eventId: lateEvent,
            status: 'FREE',
            tickets: [
              { typeId: lateType, scans: [4.5 * 60 + 10], dni: '70111222' },
              { typeId: lateType, scans: [4.5 * 60 + 10], dni: '71111222' },
            ],
          }),
          await insertGroup(load.raw, {
            eventId: matinee.eventId,
            status: 'FREE',
            tickets: [
              {
                typeId: matinee.ticketTypeIds[0],
                scans: [15 * 60 + 10],
                dni: '70111222',
              },
            ],
          }),
          // Entró a B (20:00) y a la trasnoche: la misma fecha, no es vuelta.
          await insertGroup(load.raw, {
            eventId: eventB,
            status: 'FREE',
            tickets: [
              {
                typeId: invitationType,
                scans: [60],
                dni: '71111222',
              },
            ],
          }),
        ];
        try {
          assert.deepEqual((await report([matinee.eventId])).repeat, {
            people: 1,
            returning: 1,
          });
          assert.deepEqual((await report([lateEvent])).repeat, {
            people: 2,
            returning: 0,
          });
        } finally {
          await removeGroups(groups);
        }
      },
    );
  });

  it('con alcance por organizador, sólo sus entradas y su plata', async () => {
    const night = await report([eventA], { userIds: [anaId] });
    assert.equal(night.totals.tickets.valid, 3);
    assert.equal(night.totals.tickets.entered, 3);
    assert.equal(night.money.raised, 44_000);
    assert.deepEqual(night.money.byDay, [
      { day: '2026-11-10', raised: 44_000, purchases: 1 },
    ]);
  });
});

describe('getBaseline', () => {
  it('compara con las fechas anteriores con 20 ingresos o más, promedio por fecha', async () => {
    const baseline = await getBaseline(load.db, [eventA], AFTER_ALL);
    assert.equal(baseline.nightKey, '2026-11-20');
    assert.deepEqual(
      baseline.dates.map(({ key, valid, entered }) => [key, valid, entered]),
      [['2026-11-13', 30, 25]],
    );
    assert.deepEqual(
      baseline.curve.map(({ offsetMinutes, share }) => [
        offsetMinutes,
        Math.round(share * 1000) / 1000,
      ]),
      [
        [0, 0.333],
        [15, 0.333],
        [30, 0.167],
      ],
    );
    const round = (value: number) => Math.round(value * 10) / 10;
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(baseline.attendance!).map(([key, value]) => [
          key,
          round(value),
        ]),
      ),
      { mean: 83.3, median: 83.3, p25: 83.3, p75: 83.3 },
    );
    assert.equal(baseline.invitationOnly, false);
    assert.equal(baseline.sameKind, true);
  });

  it('una fecha de invitaciones se compara con otras de invitaciones; si no hay, con las demás', async () => {
    // Todavía no hay otra fecha sólo con invitaciones: va contra las de venta.
    const fallback = await getBaseline(load.db, [eventB], AFTER_ALL);
    assert.equal(fallback.invitationOnly, true);
    assert.equal(fallback.sameKind, false);
    assert.deepEqual(
      fallback.dates.map(({ key }) => key),
      ['2026-11-13'],
    );

    await withEvent(
      {
        name: 'Anterior invitaciones',
        inviteCondition: 'INVITATION',
        startingDate: new Date(START.getTime() - 21 * DAY * 60_000),
        ticketTypes: [{ name: 'Invitación', price: 0, maxAvailable: 100 }],
      },
      async (p3) => {
        await insertGroup(load.raw, {
          eventId: p3.eventId,
          status: 'FREE',
          createdAt: -22 * DAY,
          tickets: Array.from({ length: 20 }, () => ({
            typeId: p3.ticketTypeIds[0],
            scans: [-21 * DAY + 10],
          })),
        });
        const baseline = await getBaseline(load.db, [eventB], AFTER_ALL);
        assert.equal(baseline.sameKind, true);
        assert.deepEqual(
          baseline.dates.map(({ key, entered }) => [key, entered]),
          [['2026-10-30', 20]],
        );
        // La de venta sigue comparándose sólo con las de venta.
        const sale = await getBaseline(load.db, [eventA], AFTER_ALL);
        assert.deepEqual(
          sale.dates.map(({ key }) => key),
          ['2026-11-13'],
        );
      },
    );
  });

  it('no cuenta una fecha que a esa hora seguía abierta', async () => {
    await withEvent(
      {
        name: 'La semana que viene',
        startingDate: new Date(START.getTime() + 7 * DAY * 60_000),
        ticketTypes: [{ name: 'General', price: 0, maxAvailable: 100 }],
      },
      async (next) => {
        // Dos horas después de que empezó la del 20/11: todavía abierta.
        const during = await getBaseline(load.db, [next.eventId], at(120));
        assert.deepEqual(
          during.dates.map(({ key }) => key),
          ['2026-11-13'],
        );
        // Dos días después ya cerró (la trasnoche también) y cuenta.
        const later = await getBaseline(load.db, [next.eventId], at(2 * DAY));
        assert.deepEqual(
          later.dates.map(({ key }) => key),
          ['2026-11-20', '2026-11-13'],
        );
      },
    );
  });

  it('nunca compara con la misma fecha, aunque ya haya cerrado', async () => {
    // La trasnoche (00:30) es del 20/11, como A y B: no se compara con ellas.
    const baseline = await getBaseline(load.db, [lateEvent], AFTER_ALL);
    assert.equal(baseline.nightKey, '2026-11-20');
    assert.deepEqual(
      baseline.dates.map(({ key }) => key),
      ['2026-11-13'],
    );
  });

  it('una matiné del día siguiente (11:00) es otra fecha: se compara con la noche anterior', async () => {
    await withEvent(
      {
        name: 'Matiné',
        startingDate: new Date('2026-11-21T14:00:00Z'),
        ticketTypes: [{ name: 'General', price: 0, maxAvailable: 10 }],
      },
      async (matinee) => {
        const baseline = await getBaseline(
          load.db,
          [matinee.eventId],
          AFTER_ALL,
        );
        assert.equal(baseline.nightKey, '2026-11-21');
        assert.deepEqual(
          baseline.dates.map(({ key }) => key),
          ['2026-11-20', '2026-11-13'],
        );
        const nights = await getNightList(load.db);
        assert.deepEqual(
          nights
            .slice(0, 2)
            .map((night) => [night.key, night.events.map((item) => item.id)]),
          [
            ['2026-11-21', [matinee.eventId]],
            ['2026-11-20', [eventA, eventB, lateEvent]],
          ],
        );
      },
    );
  });

  it(`mira hasta ${BASELINE_LOOKBACK_DAYS} días para atrás`, async () => {
    const past = (days: number) => ({
      name: `Hace ${days} días`,
      startingDate: new Date(START.getTime() - days * DAY * 60_000),
      ticketTypes: [{ name: 'General', price: 0, maxAvailable: 100 }],
    });
    const seed = async (
      created: Awaited<ReturnType<typeof insertEvent>>,
      days: number,
    ) =>
      insertGroup(load.raw, {
        eventId: created.eventId,
        status: 'FREE',
        createdAt: -days * DAY - DAY,
        tickets: Array.from({ length: 25 }, () => ({
          typeId: created.ticketTypeIds[0],
          scans: [-days * DAY + 10],
        })),
      });
    await withEvent(past(100), async (recent) => {
      await seed(recent, 100);
      await withEvent(past(200), async (old) => {
        await seed(old, 200);
        const baseline = await getBaseline(load.db, [eventA], AFTER_ALL);
        assert.deepEqual(
          baseline.dates.map(({ key }) => key),
          ['2026-11-13', addDays('2026-11-20', -100)],
        );
      });
    });
  });

  it('no cuenta fechas posteriores ni las de menos de 20 ingresos', async () => {
    const baseline = await getBaseline(load.db, [previous1], AFTER_ALL);
    assert.deepEqual(baseline.dates, []);
    assert.equal(baseline.attendance, null);
  });
});

describe('getNightList', () => {
  it('agrupa los eventos por fecha, cortando a las 06:00, sin los borrados', async () => {
    const nights = await getNightList(load.db);
    assert.deepEqual(
      nights.map((night) => [night.key, night.events.map((item) => item.id)]),
      [
        ['2026-11-20', [eventA, eventB, lateEvent]],
        ['2026-11-13', [previous1]],
        ['2026-11-06', [previous2]],
      ],
    );
    assert.equal(nights[0].startsAt, START.toISOString());
  });

  it('elige la noche de hoy, la última que pasó o la próxima', async () => {
    const nights = await getNightList(load.db);
    assert.equal(
      defaultNightKey(nights, new Date('2026-11-21T05:00:00Z')),
      '2026-11-20',
    );
    assert.equal(
      defaultNightKey(nights, new Date('2026-11-17T12:00:00Z')),
      '2026-11-13',
    );
    assert.equal(
      defaultNightKey(nights, new Date('2026-11-01T12:00:00Z')),
      '2026-11-06',
    );
    assert.equal(defaultNightKey([]), null);
  });
});

describe('ageBands', () => {
  it('sin ingresos todavía, mira las entradas', () => {
    assert.deepEqual(
      ageBands([
        { age: 19, valid: 10, entered: 0 },
        { age: 20, valid: 5, entered: 0 },
        { age: 31, valid: 1, entered: 0 },
      ]).map((band) => band.label),
      ['19', '20', '21 o más'],
    );
    assert.deepEqual(ageBands([]), []);
  });
});

/** Un usuario con un rol hecho a mano, con estos permisos. */
async function userWith(permissions: string[], chiefOrganizerId?: string) {
  const roleId = randomUUID();
  await load.raw.query(
    `INSERT INTO "accessRole" (id, name, "baseRole") VALUES ($1, $2, 'ADMIN')`,
    [roleId, `Rol ${roleId.slice(0, 8)}`],
  );
  for (const permission of permissions) {
    await load.raw.query(
      `INSERT INTO "accessRolePermission" ("roleId", permission) VALUES ($1, $2)`,
      [roleId, permission],
    );
  }
  const id = await insertUser(load.raw, 'ADMIN', { chiefOrganizerId });
  await load.raw.query(`UPDATE "user" SET "accessRoleId" = $1 WHERE id = $2`, [
    roleId,
    id,
  ]);
  return {
    id,
    statistics: callerFor(load.db, { id, role: 'ADMIN' }).statistics,
  };
}

describe('statistics.getNightReport (router)', () => {
  it('pide "Ver estadísticas generales"', async () => {
    const caller = await userWith(['events:read', 'events:read_all']);
    await assert.rejects(
      caller.statistics.getNightReport({ eventIds: [eventA] }),
      (error: unknown) =>
        error instanceof TRPCError && error.code === 'FORBIDDEN',
    );
    await assert.rejects(
      caller.statistics.getNights(),
      (error: unknown) =>
        error instanceof TRPCError && error.code === 'FORBIDDEN',
    );
  });

  it('sin "Ver estadísticas de organizadores" no trae el ranking', async () => {
    const caller = await userWith(['statistics:read']);
    const night = await caller.statistics.getNightReport({
      eventIds: [eventA],
    });
    assert.ok(night);
    assert.deepEqual(night.byOrganizer, []);
    assert.equal(night.totals.tickets.valid, 7);
    // Los eventos van sin sus listas (nombres de organizadores incluidos).
    assert.equal('byOrganizer' in night.events[0], false);
  });

  it('con todos los organizadores, el ranking entero con nombres', async () => {
    const caller = await userWith([
      'statistics:read',
      'organizers:read',
      'organizers:read_all',
      'organizers:statistics',
    ]);
    const night = await caller.statistics.getNightReport({
      eventIds: [eventA],
    });
    assert.deepEqual(
      night!.byOrganizer.map((row) => [row.id, row.valid, row.entered]),
      [
        [null, 4, 2],
        [anaId, 3, 3],
      ],
    );
  });

  it('sin "Ver todos los organizadores", sólo quien mira y su equipo', async () => {
    const permissions = [
      'statistics:read',
      'organizers:read',
      'organizers:statistics',
    ];
    const outsider = await userWith(permissions);
    const outsiderNight = await outsider.statistics.getNightReport({
      eventIds: [eventA],
    });
    assert.deepEqual(outsiderNight!.byOrganizer, []);

    // Una jefa con Ana en su equipo la ve; la venta sin organizador, no.
    const chief = await userWith(permissions);
    await load.raw.query(
      `UPDATE "user" SET "chiefOrganizerId" = $1 WHERE id = $2`,
      [chief.id, anaId],
    );
    try {
      const chiefNight = await chief.statistics.getNightReport({
        eventIds: [eventA],
      });
      assert.deepEqual(
        chiefNight!.byOrganizer.map((row) => [row.id, row.valid]),
        [[anaId, 3]],
      );
    } finally {
      await load.raw.query(
        `UPDATE "user" SET "chiefOrganizerId" = NULL WHERE id = $1`,
        [anaId],
      );
    }
  });

  it('la lista de noches y la comparación salen por el router', async () => {
    const caller = await userWith(['statistics:read']);
    const { nights, defaultKey } = await caller.statistics.getNights();
    assert.equal(nights[0].key, '2026-11-20');
    // Hoy (diciembre de 2026) la última noche que pasó es la del 20/11.
    assert.equal(defaultKey, '2026-11-20');
    const baseline = await caller.statistics.getBaseline({
      eventIds: [eventA],
    });
    assert.equal(baseline.dates.length, 1);
  });
});
