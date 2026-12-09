/**
 * La temporada del admin de la productora (getSeasonReport): las noches de un
 * rango de fechas, sus totales, promedios, mejores noches, cuándo se sacaron
 * las entradas, la gente que vuelve y el ranking de organizadores, contra un
 * Postgres real con las migraciones del repo (LOAD_ADMIN_DATABASE_URL).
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
import { at, insertGroup } from '@tests/night-metrics/seed';
import {
  getSeasonReport,
  percentOf,
  rangeFooter,
  SEASON_BEST_ATTENDANCE_MIN_TICKETS,
  seasonSummary,
  type SeasonNight,
  type SeasonReport,
} from '@/server/services/nightMetrics';

const DAY = 24 * 60;
const HOUR = 60;
// Noches, en minutos desde START (sábado 20/11/2026, 20:00 en Argentina).
const H = -28 * DAY; // 23/10: antes del rango
const N1 = -14 * DAY; // 6/11
const N2 = -7 * DAY; // 13/11
const N3 = 0; // 20/11
const N4 = 7 * DAY; // 27/11: la última del rango
const N5 = 14 * DAY; // 4/12: después del rango

const FROM = '2026-10-30';
const TO = '2026-11-27';
/** Una hora después de empezar la fecha del 20/11: está en vivo. */
const NOW = new Date(at(N3 + HOUR));

// Personas por DNI.
const X = '20111222'; // vino antes del rango y a tres noches del rango
const Y = '20333444'; // vino antes del rango y a una noche del rango
const Z = '20555666'; // dos noches del rango, la primera en el rango

let load: LoadDb;
let anaId: string;
let brunoId: string;

const event = (
  name: string,
  minutes: number,
  price: number,
  invitation = false,
) =>
  insertEvent(load.raw, {
    name,
    inviteCondition: invitation ? 'INVITATION' : 'TRADITIONAL',
    startingDate: new Date(at(minutes)),
    ticketTypes: [{ name: 'General', price, maxAvailable: 500 }],
  });

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('season_report'));
  const { raw } = load;
  anaId = await insertUser(raw, 'ORGANIZER');
  brunoId = await insertUser(raw, 'ORGANIZER');

  // Antes del rango: X e Y ya habían venido.
  const h = await event('Historia', H, 0);
  await insertGroup(raw, {
    eventId: h.eventId,
    status: 'FREE',
    createdAt: H - DAY,
    tickets: [
      { typeId: h.ticketTypeIds[0], scans: [H + 30], dni: X },
      { typeId: h.ticketTypeIds[0], scans: [H + 40], dni: Y },
    ],
  });

  // 6/11: paga, con un evento a la 1 de la mañana que es de la misma noche.
  const uno = await insertEvent(raw, {
    name: 'Uno',
    startingDate: new Date(at(N1)),
    ticketTypes: [
      { name: 'General', price: 10_000, maxAvailable: 100 },
      { name: 'Cortesía', price: 0, maxAvailable: 100 },
    ],
  });
  const [general, courtesy] = uno.ticketTypeIds;
  // Más de 7 días antes, de Ana: entran X y Z.
  await insertGroup(raw, {
    eventId: uno.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 22_000,
    createdAt: N1 - 10 * DAY,
    paidAt: N1 - 10 * DAY + 5,
    tickets: [
      { typeId: general, scans: [N1 + 30], dni: X },
      { typeId: general, scans: [N1 + 45], dni: Z },
    ],
  });
  // Dos días antes, sin organizador: no vino.
  await insertGroup(raw, {
    eventId: uno.eventId,
    status: 'FREE',
    createdAt: N1 - 2 * DAY,
    tickets: [{ typeId: courtesy }],
  });
  // Organizadores y una reserva sin pagar: aparte.
  await insertGroup(raw, {
    eventId: uno.eventId,
    status: 'FREE',
    isOrganizerGroup: true,
    createdAt: N1 - DAY,
    tickets: [{ typeId: courtesy, scans: [N1 + 10] }],
  });
  await insertGroup(raw, {
    eventId: uno.eventId,
    status: 'BOOKED',
    paymentMethod: 'MERCADO_PAGO',
    totalAmount: 10_000,
    createdAt: N1 - HOUR,
    tickets: [{ typeId: general }],
  });
  const late = await event('Uno trasnoche', N1 + 5 * HOUR, 0);
  await insertGroup(raw, {
    eventId: late.eventId,
    status: 'FREE',
    invitedById: brunoId,
    createdAt: N1 - 12 * HOUR,
    tickets: [{ typeId: late.ticketTypeIds[0], scans: [N1 + 5 * HOUR + 20] }],
  });

  // 13/11: un evento pago y uno de invitaciones a la misma hora.
  const dosA = await event('Dos A', N2, 10_000);
  await insertGroup(raw, {
    eventId: dosA.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 11_000,
    createdAt: N2 - 5 * DAY,
    paidAt: N2 - 5 * DAY,
    tickets: [{ typeId: dosA.ticketTypeIds[0], scans: [N2 + 20], dni: Z }],
  });
  const dosB = await event('Dos B', N2, 0, true);
  await insertGroup(raw, {
    eventId: dosB.eventId,
    status: 'FREE',
    invitedById: brunoId,
    createdAt: N2 - 30,
    tickets: [
      { typeId: dosB.ticketTypeIds[0], scans: [N2 + 25], dni: Y },
      { typeId: dosB.ticketTypeIds[0], scans: [N2 + 35], dni: X },
    ],
  });
  // Borrado: no cuenta, ni como noche ni como visita.
  const deleted = await event('Borrada', N2, 0);
  await insertGroup(raw, {
    eventId: deleted.eventId,
    status: 'FREE',
    createdAt: N2 - DAY,
    tickets: [
      { typeId: deleted.ticketTypeIds[0], scans: [N2 + 30], dni: '20777888' },
    ],
  });
  await raw.query(`UPDATE event SET "isDeleted" = true WHERE id = $1`, [
    deleted.eventId,
  ]);

  // 20/11: sólo invitaciones; en NOW está en vivo.
  const tres = await event('Tres', N3, 0, true);
  await insertGroup(raw, {
    eventId: tres.eventId,
    status: 'FREE',
    invitedById: brunoId,
    createdAt: N3 - 12 * HOUR,
    tickets: [
      { typeId: tres.ticketTypeIds[0], scans: [N3 + 30], dni: X },
      { typeId: tres.ticketTypeIds[0], dni: '20999000' },
    ],
  });

  // 27/11: todavía no empezó en NOW; una entrada paga, de Ana.
  const cuatro = await event('Cuatro', N4, 10_000);
  await insertGroup(raw, {
    eventId: cuatro.eventId,
    status: 'PAID',
    paymentMethod: 'MERCADO_PAGO',
    invitedById: anaId,
    totalAmount: 10_000,
    createdAt: N3,
    paidAt: N3,
    tickets: [{ typeId: cuatro.ticketTypeIds[0] }],
  });

  // 4/12: fuera del rango.
  const cinco = await event('Cinco', N5, 0);
  await insertGroup(raw, {
    eventId: cinco.eventId,
    status: 'FREE',
    createdAt: N5 - DAY,
    tickets: [{ typeId: cinco.ticketTypeIds[0], scans: [N5 + 30], dni: X }],
  });
});

after(async () => {
  await load?.close();
});

let cached: SeasonReport | undefined;
async function season() {
  cached ??= await getSeasonReport(
    load.db,
    { from: FROM, to: TO },
    { byOrganizer: true, now: NOW },
  );
  return cached;
}

const night = (report: SeasonReport, key: string) => {
  const found = report.nights.find((item) => item.key === key);
  assert.ok(found, `falta la noche ${key}`);
  return found;
};

describe('getSeasonReport: las noches del rango', () => {
  it('junta los eventos por fecha, de 06:00 a 06:00, sin borrados ni las de fuera del rango', async () => {
    const report = await season();
    assert.deepEqual(
      report.nights.map((item) => [item.key, item.events.map((e) => e.name)]),
      [
        ['2026-11-06', ['Uno', 'Uno trasnoche']],
        ['2026-11-13', ['Dos A', 'Dos B']],
        ['2026-11-20', ['Tres']],
        ['2026-11-27', ['Cuatro']],
      ],
    );
    assert.equal(report.from, FROM);
    assert.equal(report.to, TO);
  });

  it('el estado de cada fecha es el de nightStatus', async () => {
    const report = await season();
    assert.deepEqual(
      report.nights.map((item) => item.status),
      ['closed', 'closed', 'live', 'upcoming'],
    );
    // Dos horas después del fin (8 h) del 20/11: terminó pero todavía cuenta.
    const later = await getSeasonReport(
      load.db,
      { from: FROM, to: TO },
      { now: new Date(at(N3 + 10 * HOUR)) },
    );
    assert.deepEqual(
      later.nights.map((item) => item.status),
      ['closed', 'closed', 'after', 'upcoming'],
    );
  });

  it('cuenta entradas, vendidas, ingresos, organizadores, sin pagar y cobrado por noche', async () => {
    const report = await season();
    const rows = report.nights.map((item) => [
      item.key,
      item.tickets.valid,
      item.tickets.sold,
      item.tickets.entered,
      item.organizers.valid,
      item.organizers.entered,
      item.unpaid,
      item.raised,
    ]);
    assert.deepEqual(rows, [
      ['2026-11-06', 4, 2, 3, 1, 1, 1, 22_000],
      ['2026-11-13', 3, 1, 3, 0, 0, 0, 11_000],
      ['2026-11-20', 2, 0, 1, 0, 0, 0, 0],
      ['2026-11-27', 1, 1, 0, 0, 0, 0, 10_000],
    ]);
  });

  it('una noche es "sólo invitaciones" si todos sus eventos lo son', async () => {
    const report = await season();
    assert.deepEqual(
      report.nights.map((item) => item.invitationOnly),
      [false, false, true, false],
    );
  });

  it('los totales suman todas las noches, abiertas incluidas', async () => {
    const { totals } = await season();
    assert.equal(totals.tickets.valid, 10);
    assert.equal(totals.tickets.sold, 4);
    assert.equal(totals.tickets.entered, 7);
    assert.deepEqual(totals.organizers, { valid: 1, entered: 1 });
    assert.equal(totals.raised, 43_000);
  });

  it('sabe si hay venta: por cobrado, entradas vendidas o tipos con precio', async () => {
    assert.equal((await season()).hasPaidTickets, true);
    const invitations = await getSeasonReport(
      load.db,
      { from: '2026-11-20', to: '2026-11-20' },
      { now: NOW },
    );
    assert.equal(invitations.hasPaidTickets, false);
  });
});

describe('getSeasonReport: cuándo se sacaron', () => {
  it('reparte las entradas válidas de cada noche por días antes del inicio', async () => {
    const report = await season();
    assert.deepEqual(night(report, '2026-11-06').anticipation, {
      lastDay: 1,
      days1to2: 1,
      days3to7: 0,
      moreThan7: 2,
    });
    assert.deepEqual(night(report, '2026-11-13').anticipation, {
      lastDay: 2,
      days1to2: 0,
      days3to7: 1,
      moreThan7: 0,
    });
    // Exactamente 7 días antes: de 3 a 7.
    assert.deepEqual(night(report, '2026-11-27').anticipation, {
      lastDay: 0,
      days1to2: 0,
      days3to7: 1,
      moreThan7: 0,
    });
    // Sin organizadores ni reservas sin pagar: suman lo mismo que las válidas.
    for (const item of report.nights) {
      const sum = Object.values(item.anticipation).reduce((a, b) => a + b, 0);
      assert.equal(sum, item.tickets.valid, item.key);
    }
  });
});

describe('getSeasonReport: la gente', () => {
  it('por noche, personas que ingresaron y cuántas ya habían venido antes', async () => {
    const report = await season();
    assert.deepEqual(
      report.nights.map((item) => [item.key, item.people]),
      [
        // X ya había venido (23/10); Z y el de la trasnoche, no.
        ['2026-11-06', { entered: 3, returning: 1 }],
        // Z volvió del 6/11; X e Y, de antes del rango.
        ['2026-11-13', { entered: 3, returning: 3 }],
        ['2026-11-20', { entered: 1, returning: 1 }],
        ['2026-11-27', { entered: 0, returning: 0 }],
      ],
    );
  });

  it('en el rango: personas distintas, cuántas noches vinieron y si ya habían venido', async () => {
    const { people } = await season();
    // X: tres noches; Z: dos; Y y el de la trasnoche: una. X e Y vinieron antes.
    // El borrado, los organizadores y la noche del 4/12 no cuentan.
    assert.deepEqual(people, {
      total: 4,
      once: 2,
      twice: 1,
      threeOrMore: 1,
      cameBefore: 2,
    });
  });

  it('una sola noche: sus personas y quién ya había venido', async () => {
    const report = await getSeasonReport(
      load.db,
      { from: '2026-11-20', to: '2026-11-20' },
      { now: NOW },
    );
    assert.deepEqual(report.people, {
      total: 1,
      once: 1,
      twice: 0,
      threeOrMore: 0,
      cameBefore: 1,
    });
  });
});

describe('getSeasonReport: organizadores', () => {
  it('suma cada organizador en el rango y en cuántas noches vendió', async () => {
    const report = await season();
    assert.deepEqual(
      report.byOrganizer.map((row) => [
        row.id,
        row.valid,
        row.entered,
        row.nights,
      ]),
      [
        [brunoId, 5, 4, 3],
        [anaId, 4, 3, 3],
        [null, 1, 0, 1],
      ],
    );
  });

  it('con `byOrganizer: false` no lo arma (como getNightMetrics)', async () => {
    const report = await getSeasonReport(
      load.db,
      { from: FROM, to: TO },
      { byOrganizer: false, now: NOW },
    );
    assert.deepEqual(report.byOrganizer, []);
  });
});

describe('getSeasonReport: asistencia, promedios y mejores fechas', () => {
  it('la asistencia del rango suma las cerradas y deja aparte la que está en vivo y la que viene', async () => {
    const { summary } = await season();
    // 6/11: 3 de 4 y 13/11: 3 de 3 = 6 de 7, 86 % (no 87,5, el promedio
    // de 75 % y 100 %).
    assert.deepEqual(summary.attendance, {
      closed: { dates: 2, valid: 7, entered: 6, percent: 86 },
      open: { dates: 1, valid: 2, entered: 1 },
      upcoming: { dates: 1, valid: 1 },
    });
    // El pie de la tabla: "Fechas cerradas" con 86 % y "Total" sin %, así
    // el rango tiene una sola asistencia.
    assert.deepEqual(rangeFooter(summary.attendance), {
      closedRow: true,
      totalPercent: null,
    });
  });

  it('promedia por fecha sólo las cerradas; lo cobrado, las que tuvieron venta', async () => {
    const { summary } = await season();
    assert.equal(summary.closed, 2);
    assert.deepEqual(summary.averages, {
      valid: 3.5,
      entered: 3,
      raised: 16_500,
    });
    assert.deepEqual(summary.best, {
      // Empatadas: la más nueva primero.
      entered: ['2026-11-13', '2026-11-06'],
      // Ninguna llega a 50 entradas.
      attendance: [],
      raised: ['2026-11-06', '2026-11-13'],
    });
  });

  it('sin hora fija, todas las noches ya pasaron y cerraron', async () => {
    const report = await getSeasonReport(load.db, { from: FROM, to: TO });
    assert.deepEqual(
      report.nights.map((item) => item.status),
      ['closed', 'closed', 'closed', 'closed'],
    );
    assert.equal(report.summary.closed, 4);
    // La del 27/11 no tuvo ingresos: 7 de 10, la misma cuenta que el pie
    // de la tabla.
    assert.deepEqual(report.summary.attendance.closed, {
      dates: 4,
      valid: 10,
      entered: 7,
      percent: 70,
    });
    assert.equal(
      report.summary.attendance.closed.percent,
      percentOf(report.totals.tickets.entered, report.totals.tickets.valid),
    );
    // Todas cerradas: una sola fila, "Total", con ese mismo %.
    assert.deepEqual(rangeFooter(report.summary.attendance), {
      closedRow: false,
      totalPercent: 70,
    });
  });

  it('un rango sin noches vuelve vacío', async () => {
    const report = await getSeasonReport(
      load.db,
      { from: '2027-01-01', to: '2027-01-31' },
      { now: NOW },
    );
    assert.deepEqual(report.nights, []);
    assert.equal(report.totals.tickets.valid, 0);
    assert.equal(report.hasPaidTickets, false);
    assert.deepEqual(report.summary, {
      closed: 0,
      attendance: EMPTY_ATTENDANCE,
      averages: { valid: 0, entered: 0, raised: null },
      best: { entered: [], attendance: [], raised: [] },
    });
  });
});

const EMPTY_ATTENDANCE = {
  closed: { dates: 0, valid: 0, entered: 0, percent: 0 },
  open: { dates: 0, valid: 0, entered: 0 },
  upcoming: { dates: 0, valid: 0 },
};

/** Una fecha armada a mano, para probar los promedios sin la base. */
function fakeNight(
  key: string,
  valid: number,
  entered: number,
  raised: number,
  status: SeasonNight['status'] = 'closed',
): SeasonNight {
  return {
    key,
    startsAt: `${key}T23:00:00.000Z`,
    status,
    events: [{ id: key, name: key }],
    invitationOnly: raised === 0,
    tickets: { valid, sold: raised > 0 ? valid : 0, entered },
    organizers: { valid: 0, entered: 0 },
    unpaid: 0,
    raised,
    anticipation: { lastDay: 0, days1to2: 0, days3to7: 0, moreThan7: 0 },
    people: { entered, returning: 0 },
  };
}

describe('seasonSummary', () => {
  it(`mejor asistencia: sólo noches de ${SEASON_BEST_ATTENDANCE_MIN_TICKETS} entradas o más, y nunca una abierta`, () => {
    const summary = seasonSummary([
      fakeNight('2026-01-03', 60, 30, 0), // 50 %
      fakeNight('2026-01-10', 49, 49, 0), // 100 %, pero chica
      fakeNight('2026-01-17', 100, 80, 500_000), // 80 %
      fakeNight('2026-01-24', 50, 45, 100_000), // 90 %, justo 50
      fakeNight('2026-01-31', 200, 0, 0), // sin ingresos
      fakeNight('2026-02-07', 900, 890, 900_000, 'after'),
    ]);
    assert.equal(summary.closed, 5);
    assert.deepEqual(summary.best.attendance, [
      '2026-01-24',
      '2026-01-17',
      '2026-01-03',
    ]);
    // Una noche sin ingresos no es "mejor" en nada.
    assert.deepEqual(summary.best.entered, [
      '2026-01-17',
      '2026-01-10',
      '2026-01-24',
    ]);
    // Cobrado: el promedio y las mejores, sólo con las que vendieron.
    assert.deepEqual(summary.best.raised, ['2026-01-17', '2026-01-24']);
    assert.equal(summary.averages.raised, 300_000);
    assert.equal(summary.averages.valid, (60 + 49 + 100 + 50 + 200) / 5);
    // La que no cerró queda fuera de la asistencia, aparte.
    assert.deepEqual(summary.attendance.closed, {
      dates: 5,
      valid: 459,
      entered: 204,
      percent: 44,
    });
    assert.deepEqual(summary.attendance.open, {
      dates: 1,
      valid: 900,
      entered: 890,
    });
  });

  it('sin noches cerradas: ceros, sin promedio de cobrado ni mejores', () => {
    const summary = seasonSummary([
      fakeNight('2026-01-03', 10, 5, 1_000, 'live'),
      fakeNight('2026-01-10', 10, 0, 1_000, 'upcoming'),
    ]);
    assert.deepEqual(summary, {
      closed: 0,
      attendance: {
        closed: { dates: 0, valid: 0, entered: 0, percent: 0 },
        open: { dates: 1, valid: 10, entered: 5 },
        upcoming: { dates: 1, valid: 10 },
      },
      averages: { valid: 0, entered: 0, raised: null },
      best: { entered: [], attendance: [], raised: [] },
    });
    // Ninguna cerrada: ni fila de cerradas ni % en "Total".
    assert.deepEqual(rangeFooter(summary.attendance), {
      closedRow: false,
      totalPercent: null,
    });
  });
});

/** Un usuario con un rol hecho a mano, con estos permisos. */
async function userWith(permissions: string[]) {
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
  const id = await insertUser(load.raw, 'ADMIN');
  await load.raw.query(`UPDATE "user" SET "accessRoleId" = $1 WHERE id = $2`, [
    roleId,
    id,
  ]);
  return {
    id,
    statistics: callerFor(load.db, { id, role: 'ADMIN' }).statistics,
  };
}

const isCode = (code: TRPCError['code']) => (error: unknown) =>
  error instanceof TRPCError && error.code === code;

describe('statistics.getSeason (router)', () => {
  it('pide "Ver estadísticas generales"', async () => {
    const caller = await userWith(['events:read', 'events:read_all']);
    await assert.rejects(
      caller.statistics.getSeason({ from: FROM, to: TO }),
      isCode('FORBIDDEN'),
    );
  });

  it('valida el rango: formato, orden y largo', async () => {
    const caller = await userWith(['statistics:read']);
    for (const input of [
      { from: '2026-11-1', to: TO },
      { from: TO, to: FROM },
      { from: '2025-01-01', to: '2026-02-05' },
    ]) {
      await assert.rejects(
        caller.statistics.getSeason(input),
        isCode('BAD_REQUEST'),
        JSON.stringify(input),
      );
    }
    // 399 días sí: entran también la del 23/10 y la del 4/12.
    const longest = await caller.statistics.getSeason({
      from: '2025-11-23',
      to: '2026-12-27',
    });
    assert.equal(longest.nights.length, 6);
  });

  it('sin "Ver estadísticas de organizadores" no trae el ranking', async () => {
    const caller = await userWith(['statistics:read']);
    const report = await caller.statistics.getSeason({ from: FROM, to: TO });
    assert.deepEqual(report.byOrganizer, []);
    assert.equal(report.totals.tickets.valid, 10);
    assert.equal(report.nights.length, 4);
  });

  it('con todos los organizadores, el ranking entero', async () => {
    const caller = await userWith([
      'statistics:read',
      'organizers:read',
      'organizers:read_all',
      'organizers:statistics',
    ]);
    const report = await caller.statistics.getSeason({ from: FROM, to: TO });
    assert.deepEqual(
      report.byOrganizer.map((row) => [row.id, row.valid, row.nights]),
      [
        [brunoId, 5, 3],
        [anaId, 4, 3],
        [null, 1, 1],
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
    const outsiderReport = await outsider.statistics.getSeason({
      from: FROM,
      to: TO,
    });
    assert.deepEqual(outsiderReport.byOrganizer, []);

    const chief = await userWith(permissions);
    await load.raw.query(
      `UPDATE "user" SET "chiefOrganizerId" = $1 WHERE id = $2`,
      [chief.id, brunoId],
    );
    try {
      const chiefReport = await chief.statistics.getSeason({
        from: FROM,
        to: TO,
      });
      assert.deepEqual(
        chiefReport.byOrganizer.map((row) => [row.id, row.valid]),
        [[brunoId, 5]],
      );
    } finally {
      await load.raw.query(
        `UPDATE "user" SET "chiefOrganizerId" = NULL WHERE id = $1`,
        [brunoId],
      );
    }
  });
});
