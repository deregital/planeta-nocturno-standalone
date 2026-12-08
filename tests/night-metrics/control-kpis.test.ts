/**
 * El panel central ("Hoy", el calendario y el detalle de un evento)
 * contra Postgres, con varias productoras: los números salen del módulo de
 * métricas tal cual, y una productora que no responde no tapa a las demás.
 *
 *   LOAD_ADMIN_DATABASE_URL=… npm run test:night-metrics
 */
import '@tests/load/bootstrap';
import '@tests/night-metrics/env-control-kpis';

import type { CalendarTenant } from '@/server/control/calendar-tenants';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import {
  createScenarioDatabase,
  openLoadDb,
  type LoadDb,
} from '@tests/load/lib/db';
import { insertEvent } from '@tests/load/lib/seed';
import { mockNeonApi } from '@tests/night-metrics/pluto-helpers';
import { monthRange } from '@/app/control/(protected)/calendar/calendar-params';
import { nightKeyOf, nightKeyStart } from '@/lib/night-stats';
import {
  controlTimeouts,
  getCalendarKpis,
  getNightDetail,
  getTonightBoard,
} from '@/server/control/night-kpis-data';
import { closeTenantDb } from '@/server/instance/get-instance-db';
import { getNightMetrics } from '@/server/services/nightMetrics';

const MIN = 60_000;
const HOUR = 60 * MIN;
// Viernes 4/12 a las 22:00 en Argentina: la fecha de hoy es la del 4/12.
// Fija, para que lo que va en "Hoy" no dependa de la hora en que corre.
const NOW = new Date('2026-12-05T01:00:00.000Z');
/** Una hora de Argentina (UTC−3). */
const ar = (local: string) => new Date(`${local}:00.000-03:00`);

controlTimeouts.tenantMs = 2_000;
controlTimeouts.statementMs = 1_000;

let alfa: LoadDb;
let beta: LoadDb;
let tenants: CalendarTenant[];
const ids: Record<string, string> = {};

const tenant = (slug: string, databaseName: string): CalendarTenant => ({
  slug,
  name: slug,
  databaseName,
  hue: 200,
  saturation: 50,
});

/**
 * Un evento de 8 horas (o hasta `endingDate`) con `valid` entradas pagas de
 * $ 10.000; entran las de `entries` (minutos desde el inicio).
 */
async function seedNight(
  db: LoadDb,
  name: string,
  startingDate: Date,
  valid: number,
  entries: number[],
  endingDate?: Date,
) {
  const { eventId, ticketTypeIds } = await insertEvent(db.raw, {
    name,
    startingDate,
    ticketTypes: [{ name: 'General', price: 10_000, maxAvailable: valid }],
  });
  if (endingDate) {
    await db.raw.query('UPDATE event SET "endingDate" = $1 WHERE id = $2', [
      endingDate.toISOString(),
      eventId,
    ]);
  }
  const groupId = await insertGroup(db, eventId, valid, valid * 10_000);
  for (let index = 0; index < valid; index++) {
    await insertTicket(db, {
      eventId,
      groupId,
      typeId: ticketTypeIds[0],
      index,
      scannedAt:
        index < entries.length
          ? new Date(startingDate.getTime() + entries[index] * MIN)
          : null,
    });
  }
  return eventId;
}

async function insertGroup(
  db: LoadDb,
  eventId: string,
  amountTickets: number,
  totalAmount: number,
) {
  const groupId = randomUUID();
  await db.raw.query(
    `INSERT INTO "ticketGroup" (id, status, "amountTickets", event_id, "totalAmount", "paymentMethod")
     VALUES ($1, 'PAID', $2, $3, $4, 'MERCADO_PAGO')`,
    [groupId, amountTickets, eventId, totalAmount],
  );
  return groupId;
}

async function insertTicket(
  db: LoadDb,
  {
    eventId,
    groupId,
    typeId,
    index,
    scannedAt,
  }: {
    eventId: string;
    groupId: string;
    typeId: string;
    index: number;
    scannedAt: Date | null;
  },
) {
  await db.raw.query(
    `INSERT INTO "emittedTicket" ("fullName", dni, mail, gender, "phoneNumber", "birthDate",
       slug, "ticketTypeId", "ticketGroupId", "eventId", "shortId", scanned, "scannedAt")
     VALUES ('Persona', $1, 'persona@correo.test', 'female', '+5491100000000', '2000-01-01',
       $2, $3, $4, $5, $6, $7, $8)`,
    [
      `30${String(index).padStart(6, '0')}`,
      `entrada-${randomUUID().slice(0, 8)}`,
      typeId,
      groupId,
      eventId,
      index + 1,
      scannedAt !== null,
      scannedAt?.toISOString() ?? null,
    ],
  );
}

/** `count` ingresos parejos entre los minutos `from` y `to`. */
const spread = (count: number, from: number, to: number) =>
  Array.from(
    { length: count },
    (_, index) => from + ((to - from) * index) / Math.max(1, count - 1),
  );

before(async () => {
  mockNeonApi();
  const alfaDb = await createScenarioDatabase('control_kpis_alfa');
  const betaDb = await createScenarioDatabase('control_kpis_beta');
  alfa = await openLoadDb(alfaDb);
  beta = await openLoadDb(betaDb);
  tenants = [
    tenant('alfa', alfaDb),
    tenant('beta', betaDb),
    // Activa, pero su base no existe: no responde.
    tenant('rota', 'pn_control_kpis_no_existe'),
  ];

  // Alfa: la fecha del viernes anterior (para comparar) y una en curso hace 1 h.
  ids.previous = await seedNight(
    alfa,
    'Alfa anterior',
    new Date(NOW.getTime() - 7 * 24 * HOUR - HOUR),
    40,
    spread(32, -10, 180),
  );
  ids.live = await seedNight(
    alfa,
    'Alfa en curso',
    new Date(NOW.getTime() - HOUR),
    40,
    spread(20, -10, 55),
  );
  // Una matiné de la misma fecha, ya cerrada y llena: no es "anterior".
  ids.matinee = await seedNight(
    alfa,
    'Alfa matiné',
    ar('2026-12-04T07:00'),
    40,
    spread(36, 0, 120),
  );
  // De la fecha del jueves (empezó a las 02:00), terminó hace media hora:
  // todavía pueden subir escaneos, así que sigue en "Hoy".
  ids.late = await seedNight(
    alfa,
    'Alfa de ayer',
    ar('2026-12-04T02:00'),
    10,
    spread(8, 0, 600),
    new Date(NOW.getTime() - 30 * MIN),
  );
  // Del 1/12 a las 02:00: es de la fecha del 30/11.
  ids.dawn = await seedNight(
    alfa,
    'Alfa madrugada',
    ar('2026-12-01T02:00'),
    5,
    [],
  );

  // Beta: una que terminó hoy, otra que empieza a la 01:00 (de hoy) y otra de mañana.
  ids.closed = await seedNight(
    beta,
    'Beta terminada',
    ar('2026-12-04T06:30'),
    10,
    spread(8, 0, 120),
  );
  ids.upcoming = await seedNight(
    beta,
    'Beta por empezar',
    ar('2026-12-05T01:00'),
    6,
    [],
  );
  ids.tomorrow = await seedNight(
    beta,
    'Beta de mañana',
    ar('2026-12-05T11:00'),
    4,
    [],
  );
  // La 01:00 del 1/1 es de la fecha del 31/12.
  ids.newYear = await seedNight(
    beta,
    'Beta año nuevo',
    ar('2027-01-01T01:00'),
    3,
    [],
  );

  // Beta, hace 20 días: dos tipos de entrada y una compra paga sin entradas.
  const { eventId, ticketTypeIds } = await insertEvent(beta.raw, {
    name: 'Beta dos tipos',
    startingDate: new Date(NOW.getTime() - 20 * 24 * HOUR),
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 10 },
      { name: 'VIP', price: 25_000, maxAvailable: 10 },
    ],
  });
  ids.twoTypes = eventId;
  const group = await insertGroup(beta, eventId, 3, 45_000);
  for (const [index, typeId] of [
    ticketTypeIds[0],
    ticketTypeIds[0],
    ticketTypeIds[1],
  ].entries()) {
    await insertTicket(beta, {
      eventId,
      groupId: group,
      typeId,
      index,
      scannedAt: null,
    });
  }
  await insertGroup(beta, eventId, 1, 5_000);
});

after(async () => {
  await alfa?.close();
  await beta?.close();
  for (const { databaseName } of tenants ?? []) {
    await closeTenantDb(databaseName);
  }
});

describe('"Hoy" con varias productoras', () => {
  it('muestra los de la fecha de hoy y los abiertos, y deja afuera a la que no responde', async () => {
    const board = await getTonightBoard(tenants, NOW);

    assert.deepEqual(
      board.nights.map((night) => [
        night.tenantSlug,
        night.event.name,
        night.status,
      ]),
      [
        ['alfa', 'Alfa en curso', 'live'],
        ['beta', 'Beta por empezar', 'upcoming'],
        ['alfa', 'Alfa de ayer', 'after'],
        ['alfa', 'Alfa matiné', 'closed'],
        ['beta', 'Beta terminada', 'closed'],
      ],
    );
    assert.deepEqual(
      board.unreachableTenants.map((item) => item.slug),
      ['rota'],
    );
  });

  it('usa los números del módulo de métricas, sin rehacerlos', async () => {
    const board = await getTonightBoard(tenants, NOW);
    const [moduleMetrics] = await getNightMetrics(alfa.db, [ids.live]);
    const live = board.nights.find((night) => night.event.id === ids.live)!;

    assert.equal(live.numbers?.valid, moduleMetrics.tickets.valid);
    assert.equal(live.numbers?.entered, moduleMetrics.tickets.entered);
    assert.equal(live.numbers?.pending, moduleMetrics.tickets.pending);
    assert.equal(live.numbers?.raised, moduleMetrics.raised);
    assert.equal(live.numbers?.entered, 20);
    assert.equal(live.numbers?.valid, 40);
  });

  it('adentro, por llegar y asistencia sólo de lo en curso; lo que viene, aparte', async () => {
    const { totals } = await getTonightBoard(tenants, NOW);

    assert.equal(totals.inside, 20);
    assert.equal(totals.pending, 20);
    assert.equal(totals.liveValid, 40);
    assert.equal(totals.attendance, 50);
    assert.equal(totals.upcomingValid, 6);
    assert.deepEqual(
      [totals.live, totals.upcoming, totals.after, totals.closed],
      [1, 1, 1, 2],
    );
    assert.equal(totals.tenants, 2);
  });

  it('compara con las fechas anteriores, nunca con la misma fecha', async () => {
    const board = await getTonightBoard(tenants, NOW);
    const live = board.nights.find((night) => night.event.id === ids.live)!;
    const closed = board.nights.find((night) => night.event.id === ids.closed)!;

    // Sólo la del viernes anterior: la matiné es de hoy y la de ayer sigue
    // abierta (y es chica).
    assert.equal(live.comparison?.dates, 1);
    assert.equal(live.comparison?.attendanceMean, 80);
    // A la hora, la anterior iba por 12 de 40 (30 %); esta, 50 %.
    assert.equal(live.comparison?.expected, 30);
    assert.equal(live.comparison?.pace, 'ahead');
    // Beta no tiene fechas anteriores que sirvan: no hay contra qué comparar.
    assert.equal(closed.comparison, null);
  });

  it('si una productora falla después de leer su agenda, sus eventos quedan "sin datos"', async () => {
    await getTonightBoard(tenants, NOW); // la agenda de beta queda guardada
    await beta.raw.query(
      'ALTER TABLE "emittedTicketScan" RENAME TO "emittedTicketScan_off"',
    );
    try {
      const board = await getTonightBoard(tenants, NOW);
      const betaNights = board.nights.filter(
        (night) => night.tenantSlug === 'beta',
      );
      assert.equal(betaNights.length, 2);
      assert.ok(betaNights.every((night) => night.numbers === null));
      // Alfa sigue igual y beta no figura como inalcanzable: se ven sus eventos.
      assert.equal(
        board.nights.find((night) => night.event.id === ids.live)?.numbers
          ?.entered,
        20,
      );
      assert.deepEqual(
        board.unreachableTenants.map((item) => item.slug),
        ['rota'],
      );
      assert.equal(board.totals.tenants, 1);
    } finally {
      await beta.raw.query(
        'ALTER TABLE "emittedTicketScan_off" RENAME TO "emittedTicketScan"',
      );
    }
  });
});

describe('calendario y detalle de un evento', () => {
  it('trae las cifras del mes de cada productora, con los días de 06:00 a 06:00', async () => {
    const range = monthRange('2026-12');
    assert.equal(range.from, nightKeyStart('2026-12-01').toISOString());
    const kpis = await getCalendarKpis(tenants, { grid: range, month: range });

    assert.deepEqual(
      kpis.failedTenants.map((item) => item.slug),
      ['rota'],
    );
    assert.deepEqual(kpis.tenantsWithoutKpis, []);
    const live = kpis.nights.find((night) => night.id === ids.live);
    assert.equal(live?.tenantSlug, 'alfa');
    assert.equal(live?.metrics?.tickets.entered, 20);

    const monthIds = kpis.monthNights.map((night) => night.metrics.event.id);
    assert.ok(monthIds.includes(ids.live));
    // La madrugada del 1/12 es del 30/11; la del 1/1, del 31/12.
    assert.ok(!monthIds.includes(ids.dawn));
    assert.ok(monthIds.includes(ids.newYear));
    assert.ok(
      kpis.monthNights.every((night) =>
        night.metrics.nightKey!.startsWith('2026-12'),
      ),
    );
    assert.equal(nightKeyOf(ar('2026-12-01T02:00')), '2026-11-30');
  });

  it('el detalle trae la curva y las fechas anteriores', async () => {
    const detail = await getNightDetail(tenants[0], ids.live, NOW);

    assert.equal(detail?.status, 'live');
    assert.equal(detail?.baseline?.dates.length, 1);
    assert.equal(detail?.comparison?.dates, 1);
    assert.equal(
      detail?.metrics.entriesPerMinute?.reduce(
        (sum, point) => sum + point.entries,
        0,
      ),
      20,
    );
    assert.equal(await getNightDetail(tenants[0], randomUUID(), NOW), null);
  });

  it('lo cobrado por tipo, más las compras sin entradas, suma lo recaudado', async () => {
    const detail = await getNightDetail(tenants[1], ids.twoTypes, NOW);
    const { metrics } = detail!;

    assert.equal(metrics.raised, 50_000);
    assert.deepEqual(
      metrics.byTicketType.map((type) => [type.name, type.valid, type.raised]),
      [
        ['General', 2, 20_000],
        ['VIP', 1, 25_000],
      ],
    );
    assert.equal(metrics.raisedUnallocated, 5_000);
    assert.equal(
      metrics.byTicketType.reduce((sum, type) => sum + type.raised, 0) +
        metrics.raisedUnallocated,
      metrics.raised,
    );
  });
});
