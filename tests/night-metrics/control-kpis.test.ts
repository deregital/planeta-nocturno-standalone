/**
 * El panel central ("Esta noche", el calendario y el detalle de una noche)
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
import { formatNightDate } from '@/components/control/kpis';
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
const NOW = new Date();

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

/** Una noche de 8 horas con `valid` entradas pagas; entran las de `entries` (minutos desde el inicio). */
async function seedNight(
  db: LoadDb,
  name: string,
  startingDate: Date,
  valid: number,
  entries: number[],
) {
  const { eventId, ticketTypeIds } = await insertEvent(db.raw, {
    name,
    startingDate,
    ticketTypes: [{ name: 'General', price: 10_000, maxAvailable: valid }],
  });
  const groupId = randomUUID();
  await db.raw.query(
    `INSERT INTO "ticketGroup" (id, status, "amountTickets", event_id, "totalAmount", "paymentMethod")
     VALUES ($1, 'PAID', $2, $3, $4, 'MERCADO_PAGO')`,
    [groupId, valid, eventId, valid * 10_000],
  );
  for (let index = 0; index < valid; index++) {
    const scannedAt =
      index < entries.length
        ? new Date(startingDate.getTime() + entries[index] * MIN).toISOString()
        : null;
    await db.raw.query(
      `INSERT INTO "emittedTicket" ("fullName", dni, mail, gender, "phoneNumber", "birthDate",
         slug, "ticketTypeId", "ticketGroupId", "eventId", "shortId", scanned, "scannedAt")
       VALUES ('Persona', $1, 'persona@correo.test', 'female', '+5491100000000', '2000-01-01',
         $2, $3, $4, $5, $6, $7, $8)`,
      [
        `30${String(index).padStart(6, '0')}`,
        `entrada-${randomUUID().slice(0, 8)}`,
        ticketTypeIds[0],
        groupId,
        eventId,
        index + 1,
        scannedAt !== null,
        scannedAt,
      ],
    );
  }
  return eventId;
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

  // Alfa: la noche de hace una semana (para comparar) y una en curso hace 1 h.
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
  // Beta: una que terminó hace 4 h y otra que empieza en 3 h.
  ids.closed = await seedNight(
    beta,
    'Beta terminada',
    new Date(NOW.getTime() - 12 * HOUR),
    10,
    spread(8, 0, 120),
  );
  ids.upcoming = await seedNight(
    beta,
    'Beta por empezar',
    new Date(NOW.getTime() + 3 * HOUR),
    6,
    [],
  );
});

after(async () => {
  await alfa?.close();
  await beta?.close();
  for (const { databaseName } of tenants ?? []) {
    await closeTenantDb(databaseName);
  }
});

describe('"Esta noche" con varias productoras', () => {
  it('muestra cada noche en su estado y deja afuera a la que no responde', async () => {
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

    // Los totales: adentro sólo cuenta lo en curso; por llegar, lo no terminado.
    assert.equal(board.totals.insideLive, 20);
    assert.equal(board.totals.pending, 20 + 6);
    assert.equal(board.totals.valid, 40 + 10 + 6);
    assert.equal(board.totals.tenants, 2);
  });

  it('compara la noche en curso con la anterior de su productora', async () => {
    const board = await getTonightBoard(tenants, NOW);
    const live = board.nights.find((night) => night.event.id === ids.live)!;
    const closed = board.nights.find((night) => night.event.id === ids.closed)!;

    assert.equal(live.comparison?.nights, 1);
    assert.equal(live.comparison?.finalRate, 80);
    assert.ok(live.comparison?.expected != null);
    // A la hora, la anterior iba por 32·70/190 ≈ 12 de 40 (≈ 29 %); esta, 50 %.
    assert.equal(live.comparison?.pace, 'ahead');
    // Beta no tiene noches anteriores: no hay contra qué comparar.
    assert.equal(closed.comparison, null);
  });

  it('si una productora falla después de leer su agenda, sus noches quedan "sin datos"', async () => {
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
      // Alfa sigue igual y beta no figura como inalcanzable: se ven sus noches.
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

describe('calendario y detalle de una noche', () => {
  it('trae las cifras del mes de cada productora y marca la que no responde', async () => {
    // El mes en que empezó la noche en curso (a fin de mes, no es el de hoy).
    const month = formatNightDate(
      new Date(NOW.getTime() - HOUR).toISOString(),
      'yyyy-MM',
    );
    const range = monthRange(month);
    const kpis = await getCalendarKpis(tenants, { grid: range, month: range });

    assert.deepEqual(
      kpis.failedTenants.map((item) => item.slug),
      ['rota'],
    );
    assert.deepEqual(kpis.tenantsWithoutKpis, []);
    const live = kpis.nights.find((night) => night.id === ids.live);
    assert.equal(live?.tenantSlug, 'alfa');
    assert.equal(live?.metrics?.tickets.entered, 20);
    assert.ok(
      kpis.monthNights.some(
        (night) =>
          night.tenantSlug === 'alfa' && night.metrics.event.id === ids.live,
      ),
    );
  });

  it('el detalle trae la curva y la referencia de las noches anteriores', async () => {
    const detail = await getNightDetail(tenants[0], ids.live, NOW);

    assert.equal(detail?.status, 'live');
    assert.equal(detail?.reference?.nights, 1);
    assert.equal(
      detail?.metrics.entriesPerMinute?.reduce(
        (sum, point) => sum + point.entries,
        0,
      ),
      20,
    );
    assert.equal(await getNightDetail(tenants[0], randomUUID(), NOW), null);
  });
});
