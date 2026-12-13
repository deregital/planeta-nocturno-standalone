/**
 * "Agendar contactos" contra un Postgres real con las migraciones del repo:
 * permisos y opción del evento, escaneo que no registra el ingreso, repetidos,
 * subida offline idempotente, aislamiento entre organizadores y papelera.
 *
 *   npm run test:scanner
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
import {
  insertEvent,
  insertSoldTickets,
  insertUser,
} from '@tests/load/lib/seed';
import { CONTACT_SCAN_LEAD_MS } from '@/lib/contacts/contact-scan';
import {
  moveTicketToTrash,
  restoreTicketFromTrash,
} from '@/server/services/ticketTrash';
import { encryptString } from '@/server/utils/utils';

process.env.BARCODE_SECRET ??= 'scanner-test-secret';

const HOUR = 3_600_000;

let load: LoadDb;
/** Pasando ahora, con la opción: orgA y orgB. */
let feria: string;
/** Pasando ahora, con la opción: sólo orgA. */
let expo: string;
/** Pasando ahora, sin la opción: orgA. */
let sinOpcion: string;
/** Con la opción, pero orgA no es organizador. */
let ajeno: string;
/** Con la opción, empieza en 3 días. */
let futuro: string;
/** Con la opción, terminó hace 2 horas. */
let terminado: string;

const tickets: Record<string, string[]> = {};
let orgA: string;
let orgB: string;
let orgSinOpcion: string;

const caller = (id: string) => callerFor(load.db, { id, role: 'ORGANIZER' });
const qr = (ticketId: string) => encryptString(ticketId);

async function expectTrpcError(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof TRPCError, String(error));
    assert.equal(error.code, code);
    return true;
  });
}

async function seedEvent(
  name: string,
  {
    startingDate,
    allowContactScan,
    organizers,
  }: { startingDate: Date; allowContactScan: boolean; organizers: string[] },
) {
  const { raw } = load;
  const created = await insertEvent(raw, {
    name,
    startingDate,
    ticketTypes: [{ name: 'General', price: 1000, maxAvailable: 200 }],
  });
  await raw.query(`UPDATE event SET "allowContactScan" = $2 WHERE id = $1`, [
    created.eventId,
    allowContactScan,
  ]);
  for (const organizerId of organizers) {
    await raw.query(
      `INSERT INTO "eventXOrganizer" ("eventId", "organizerId") VALUES ($1, $2)`,
      [created.eventId, organizerId],
    );
  }
  await insertSoldTickets(raw, {
    eventId: created.eventId,
    ticketTypeIds: created.ticketTypeIds,
    groups: 6,
    withAnswers: false,
  });
  tickets[created.eventId] = (
    await raw.query(
      `SELECT id FROM "emittedTicket" WHERE "eventId" = $1 ORDER BY id`,
      [created.eventId],
    )
  ).rows.map((row) => row.id as string);
  return created.eventId;
}

async function contactRows(organizerId: string, ticketId: string) {
  const { rows } = await load.raw.query(
    `SELECT id, "eventId", "scannedAt", note FROM "organizerContact"
     WHERE "organizerId" = $1 AND "emittedTicketId" = $2`,
    [organizerId, ticketId],
  );
  return rows;
}

async function doorState(ticketId: string) {
  const { rows } = await load.raw.query(
    `SELECT t.scanned, (SELECT count(*)::int FROM "emittedTicketScan" s WHERE s."emittedTicketId" = t.id) AS scans
     FROM "emittedTicket" t WHERE t.id = $1`,
    [ticketId],
  );
  return rows[0] as { scanned: boolean; scans: number };
}

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('contacts_server'));
  const { raw } = load;
  orgA = await insertUser(raw, 'ORGANIZER');
  orgB = await insertUser(raw, 'CHIEF_ORGANIZER');
  orgSinOpcion = await insertUser(raw, 'ORGANIZER');
  const otro = await insertUser(raw, 'ORGANIZER');

  const now = Date.now();
  const startedAnHourAgo = new Date(now - HOUR);
  feria = await seedEvent('Feria', {
    startingDate: startedAnHourAgo,
    allowContactScan: true,
    organizers: [orgA, orgB],
  });
  // Empieza en 6 h: ya entra en la ventana de 12 h antes.
  expo = await seedEvent('Expo', {
    startingDate: new Date(now + 6 * HOUR),
    allowContactScan: true,
    organizers: [orgA],
  });
  sinOpcion = await seedEvent('Sin opcion', {
    startingDate: startedAnHourAgo,
    allowContactScan: false,
    organizers: [orgA, orgSinOpcion],
  });
  ajeno = await seedEvent('Ajeno', {
    startingDate: startedAnHourAgo,
    allowContactScan: true,
    organizers: [otro],
  });
  futuro = await seedEvent('Futuro', {
    startingDate: new Date(now + 72 * HOUR),
    allowContactScan: true,
    organizers: [orgA],
  });
  // insertEvent pone el fin 8 h después del inicio: terminó hace 2 h.
  terminado = await seedEvent('Terminado', {
    startingDate: new Date(now - 10 * HOUR),
    allowContactScan: true,
    organizers: [orgA],
  });
});

after(async () => {
  await load?.close();
});

describe('acceso', () => {
  it('sin eventos con la opción: no ve el menú y los endpoints dan 403', async () => {
    assert.equal(await caller(orgSinOpcion).contacts.enabled(), false);
    await expectTrpcError(caller(orgSinOpcion).contacts.list(), 'FORBIDDEN');
    await expectTrpcError(
      caller(orgSinOpcion).contacts.scan({
        clientScanId: randomUUID(),
        code: qr(tickets[sinOpcion]![0]!),
        at: Date.now(),
      }),
      'FORBIDDEN',
    );
  });

  it('el personal de la puerta no tiene el permiso', async () => {
    const door = await insertUser(load.raw, 'CONTROL_TICKETING');
    await expectTrpcError(
      callerFor(load.db, {
        id: door,
        role: 'CONTROL_TICKETING',
      }).contacts.list(),
      'FORBIDDEN',
    );
  });

  it('el escáner toma solos los eventos suyos, con la opción y pasando', async () => {
    assert.equal(await caller(orgA).contacts.enabled(), true);
    const events = await caller(orgA).contacts.scannerEvents();
    assert.deepEqual(
      events.map((event) => event.id),
      [feria, expo],
    );
    assert.ok(CONTACT_SCAN_LEAD_MS > 6 * HOUR);
  });
});

describe('escanear', () => {
  it('agenda el contacto sin registrar el ingreso', async () => {
    const ticketId = tickets[feria]![0]!;
    const result = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    assert.equal(result.outcome, 'created');
    assert.equal(result.contact?.eventId, feria);
    assert.ok(result.contact?.fullName);
    assert.ok(!('dni' in (result.contact ?? {})));

    const rows = await contactRows(orgA, ticketId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].eventId, feria);
    assert.deepEqual(await doorState(ticketId), { scanned: false, scans: 0 });
  });

  it('escanearla de nuevo no la duplica, avisa y conserva la nota', async () => {
    const ticketId = tickets[feria]![1]!;
    const first = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    await caller(orgA).contacts.updateNote({
      id: first.contact!.id,
      note: 'Quiere sponsorear',
    });
    const again = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    assert.equal(again.outcome, 'existing');
    assert.equal(again.contact?.id, first.contact!.id);
    assert.equal(again.contact?.note, 'Quiere sponsorear');
    assert.equal((await contactRows(orgA, ticketId)).length, 1);
  });

  it('la misma subida repetida devuelve el mismo contacto', async () => {
    const ticketId = tickets[feria]![2]!;
    const clientScanId = randomUUID();
    const input = { clientScanId, code: qr(ticketId), at: Date.now() };
    const first = await caller(orgA).contacts.scan(input);
    const replay = await caller(orgA).contacts.scan(input);
    assert.equal(first.outcome, 'created');
    assert.equal(replay.outcome, 'created');
    assert.equal(replay.contact?.id, first.contact?.id);
    assert.equal((await contactRows(orgA, ticketId)).length, 1);
  });

  it('un ticket de otro evento da rojo y no se guarda', async () => {
    for (const eventId of [sinOpcion, ajeno, futuro, terminado]) {
      const ticketId = tickets[eventId]![0]!;
      const result = await caller(orgA).contacts.scan({
        clientScanId: randomUUID(),
        code: qr(ticketId),
        at: Date.now(),
      });
      assert.equal(result.outcome, 'not-allowed', eventId);
      assert.equal(result.contact, null);
      assert.equal((await contactRows(orgA, ticketId)).length, 0);
    }
  });

  it('un QR que no es un ticket es inválido', async () => {
    const result = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: 'cualquier-cosa',
      at: Date.now(),
    });
    assert.equal(result.outcome, 'invalid');
  });
});

describe('sin señal (sync)', () => {
  it('sube 5 escaneos con nota una sola vez aunque se reintente', async () => {
    const scans = tickets[expo]!.slice(0, 5).map((ticketId, index) => ({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now() - (5 - index) * 1000,
      note: `Nota ${index + 1}`,
    }));
    const first = await caller(orgA).contacts.sync({ scans });
    assert.deepEqual(
      first.map((result) => result.outcome),
      ['created', 'created', 'created', 'created', 'created'],
    );
    // Se cortó la respuesta y el celular vuelve a subir lo mismo.
    const retry = await caller(orgA).contacts.sync({ scans });
    assert.deepEqual(
      retry.map((result) => result.contact?.id),
      first.map((result) => result.contact?.id),
    );

    const list = await caller(orgA).contacts.list();
    for (const [index, scan] of scans.entries()) {
      const ticketId = tickets[expo]![index]!;
      assert.equal((await contactRows(orgA, ticketId)).length, 1);
      const listed = list.filter(
        (contact) => contact.id === first[index]!.contact!.id,
      );
      assert.equal(listed.length, 1);
      assert.equal(listed[0]!.note, scan.note);
    }
  });

  it('el mismo ticket dos veces sin señal suma las dos notas', async () => {
    const ticketId = tickets[expo]![5]!;
    const results = await caller(orgA).contacts.sync({
      scans: [
        {
          clientScanId: randomUUID(),
          code: qr(ticketId),
          at: Date.now() - 2000,
          note: 'Primera',
        },
        {
          clientScanId: randomUUID(),
          code: qr(ticketId),
          at: Date.now() - 1000,
          note: 'Segunda',
        },
      ],
    });
    assert.deepEqual(
      results.map((result) => result.outcome),
      ['created', 'existing'],
    );
    assert.equal(results[1]!.contact?.note, 'Primera\nSegunda');
  });

  it('vale la hora del escaneo: uno hecho durante el evento sube después de que terminó', async () => {
    const ticketId = tickets[terminado]![1]!;
    const [during] = await caller(orgA).contacts.sync({
      scans: [
        {
          clientScanId: randomUUID(),
          code: qr(ticketId),
          at: Date.now() - 3 * HOUR,
          note: null,
        },
      ],
    });
    assert.equal(during!.outcome, 'created');
    // Y la lista incluye eventos terminados.
    const list = await caller(orgA).contacts.list();
    assert.ok(list.some((contact) => contact.eventId === terminado));
  });
});

describe('cada organizador ve los suyos', () => {
  it('otro organizador agenda el mismo ticket por separado y no ve los de A', async () => {
    const ticketId = tickets[feria]![0]!;
    const result = await caller(orgB).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    assert.equal(result.outcome, 'created');

    const listA = await caller(orgA).contacts.list();
    const listB = await caller(orgB).contacts.list();
    assert.equal(listB.length, 1);
    assert.ok(!listA.some((contact) => contact.id === result.contact!.id));
    assert.ok(
      !listB.some((contact) => listA.some((own) => own.id === contact.id)),
    );

    await expectTrpcError(
      caller(orgB).contacts.updateNote({ id: listA[0]!.id, note: 'pisada' }),
      'NOT_FOUND',
    );
  });

  it('la lista viene del más nuevo al más viejo', async () => {
    const list = await caller(orgA).contacts.list();
    const times = list.map((contact) => Date.parse(contact.scannedAt));
    assert.deepEqual(
      times,
      [...times].sort((a, b) => b - a),
    );
  });
});

describe('papelera', () => {
  it('el contacto se va con el ticket y vuelve con su nota al restaurarlo', async () => {
    const ticketId = tickets[feria]![3]!;
    const scanned = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
      note: 'Volver a llamar',
    });
    assert.equal(scanned.outcome, 'created');

    await moveTicketToTrash(load.db, {
      ticketId,
      reason: 'prueba',
      deletedByUserId: null,
    });
    let list = await caller(orgA).contacts.list();
    assert.ok(!list.some((contact) => contact.id === scanned.contact!.id));

    await restoreTicketFromTrash(load.db, ticketId);
    list = await caller(orgA).contacts.list();
    const restored = list.find((contact) => contact.id === scanned.contact!.id);
    assert.equal(restored?.note, 'Volver a llamar');
  });
});

describe('borrar contacto', () => {
  it('lo saca de la lista sin tocar el ticket ni a otros organizadores', async () => {
    const ticketId = tickets[feria]![8]!;
    const mine = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
      note: 'Para borrar',
    });
    const theirs = await caller(orgB).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    assert.equal(mine.outcome, 'created');
    assert.equal(theirs.outcome, 'created');

    // Otro organizador no puede borrarlo.
    await expectTrpcError(
      caller(orgB).contacts.delete({ id: mine.contact!.id }),
      'NOT_FOUND',
    );

    await caller(orgA).contacts.delete({ id: mine.contact!.id });
    assert.equal((await contactRows(orgA, ticketId)).length, 0);
    assert.equal((await contactRows(orgB, ticketId)).length, 1);
    assert.deepEqual(await doorState(ticketId), { scanned: false, scans: 0 });
    const { rows } = await load.raw.query(
      `SELECT count(*)::int AS n FROM "emittedTicket" WHERE id = $1`,
      [ticketId],
    );
    assert.equal(rows[0].n, 1);

    // Borrarlo dos veces avisa que ya no está.
    await expectTrpcError(
      caller(orgA).contacts.delete({ id: mine.contact!.id }),
      'NOT_FOUND',
    );

    // Si lo vuelve a escanear, se agenda de nuevo (sin la nota vieja).
    const again = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: qr(ticketId),
      at: Date.now(),
    });
    assert.equal(again.outcome, 'created');
    assert.equal(again.contact?.note, null);
  });
});

describe('ID personalizable', () => {
  it('se edita, no se repite entre los suyos y otro organizador puede usarlo', async () => {
    const scan = (organizerId: string, ticketId: string) =>
      caller(organizerId).contacts.scan({
        clientScanId: randomUUID(),
        code: qr(ticketId),
        at: Date.now(),
      });
    const first = await scan(orgA, tickets[feria]![4]!);
    const second = await scan(orgA, tickets[feria]![5]!);
    const theirs = await scan(orgB, tickets[feria]![4]!);
    const idOf = async (organizerId: string, contactId: string) =>
      (await caller(organizerId).contacts.list()).find(
        (contact) => contact.id === contactId,
      )?.customId;

    assert.equal(await idOf(orgA, first.contact!.id), null);
    await caller(orgA).contacts.updateCustomId({
      id: first.contact!.id,
      customId: ' 42 ',
    });
    assert.equal(await idOf(orgA, first.contact!.id), '42');

    // Repetido entre los suyos: no.
    await expectTrpcError(
      caller(orgA).contacts.updateCustomId({
        id: second.contact!.id,
        customId: '42',
      }),
      'CONFLICT',
    );
    // Volver a guardar el mismo en el mismo contacto: sí.
    await caller(orgA).contacts.updateCustomId({
      id: first.contact!.id,
      customId: '42',
    });
    // Otro organizador puede usar el mismo número.
    await caller(orgB).contacts.updateCustomId({
      id: theirs.contact!.id,
      customId: '42',
    });
    assert.equal(await idOf(orgB, theirs.contact!.id), '42');

    // Sólo números, y no puede tocar los de otro.
    await expectTrpcError(
      caller(orgA).contacts.updateCustomId({
        id: second.contact!.id,
        customId: 'A-1',
      }),
      'BAD_REQUEST',
    );
    await expectTrpcError(
      caller(orgB).contacts.updateCustomId({
        id: second.contact!.id,
        customId: '7',
      }),
      'NOT_FOUND',
    );

    // Vacío lo borra y libera el número.
    await caller(orgA).contacts.updateCustomId({
      id: first.contact!.id,
      customId: '',
    });
    assert.equal(await idOf(orgA, first.contact!.id), null);
    await caller(orgA).contacts.updateCustomId({
      id: second.contact!.id,
      customId: '42',
    });
    assert.equal(await idOf(orgA, second.contact!.id), '42');
  });
});

describe('QR de contacto (sin ticket)', () => {
  /** Organizador con la opción en un evento que no está pasando. */
  let orgSinEventosActivos: string;
  const vcard = (lines: string[]) =>
    ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD'].join('\r\n');

  before(async () => {
    orgSinEventosActivos = await insertUser(load.raw, 'ORGANIZER');
    await load.raw.query(
      `INSERT INTO "eventXOrganizer" ("eventId", "organizerId") VALUES ($1, $2)`,
      [futuro, orgSinEventosActivos],
    );
  });

  it('se agenda aunque no haya eventos activos, sin ticket ni evento', async () => {
    const org = caller(orgSinEventosActivos);
    assert.deepEqual(await org.contacts.scannerEvents(), []);

    const result = await org.contacts.scan({
      clientScanId: randomUUID(),
      code: vcard([
        'FN:Gabi Organiza',
        'TEL;TYPE=CELL:+54 9 11 5555-0000',
        'EMAIL:Gabi@Example.com',
      ]),
      at: Date.now(),
      note: 'Conocida en la feria',
    });
    assert.equal(result.outcome, 'created');
    assert.equal(result.contact?.fullName, 'Gabi Organiza');
    assert.equal(result.contact?.eventId, null);
    assert.equal(result.contact?.eventName, null);
    assert.equal(result.contact?.source, 'card');
    assert.equal(result.contact?.age, null);
    assert.equal(result.contact?.note, 'Conocida en la feria');

    // Un ticket, en cambio, sigue necesitando un evento activo.
    const ticket = await org.contacts.scan({
      clientScanId: randomUUID(),
      code: qr(tickets[futuro]![0]!),
      at: Date.now(),
    });
    assert.equal(ticket.outcome, 'not-allowed');
  });

  it('el mismo teléfono o mail no se duplica: suma la nota y completa datos', async () => {
    const org = caller(orgSinEventosActivos);
    // Mismo teléfono con otro formato, ahora con Instagram.
    const byPhone = await org.contacts.scan({
      clientScanId: randomUUID(),
      code: vcard([
        'FN:Gabi',
        'TEL:5491155550000',
        'X-SOCIALPROFILE;TYPE=instagram:https://instagram.com/gabi.o',
      ]),
      at: Date.now(),
      note: 'Le interesa sponsorear',
    });
    assert.equal(byPhone.outcome, 'existing');
    assert.equal(byPhone.contact?.fullName, 'Gabi Organiza');
    assert.equal(byPhone.contact?.instagram, 'gabi.o');
    assert.equal(
      byPhone.contact?.note,
      'Conocida en la feria\nLe interesa sponsorear',
    );

    // Mismo mail en mayúsculas, en MeCard.
    const byMail = await org.contacts.scan({
      clientScanId: randomUUID(),
      code: 'MECARD:N:Organiza,Gabi;EMAIL:GABI@EXAMPLE.COM;;',
      at: Date.now(),
    });
    assert.equal(byMail.outcome, 'existing');
    assert.equal(byMail.contact?.id, byPhone.contact?.id);

    const list = await org.contacts.list();
    assert.equal(list.length, 1);
  });

  it('se sube igual desde la cola offline, una sola vez', async () => {
    const org = caller(orgSinEventosActivos);
    const scan = {
      clientScanId: randomUUID(),
      code: vcard(['FN:Otra Persona', 'EMAIL:otra@example.com']),
      at: Date.now() - 60_000,
      note: null,
    };
    const [first] = await org.contacts.sync({ scans: [scan] });
    const [retry] = await org.contacts.sync({ scans: [scan] });
    assert.equal(first!.outcome, 'created');
    assert.equal(retry!.outcome, 'created');
    assert.equal(retry!.contact?.id, first!.contact?.id);
    assert.equal((await org.contacts.list()).length, 2);
  });

  it('cada organizador tiene los suyos y los puede borrar', async () => {
    const card = vcard(['FN:Gabi Organiza', 'EMAIL:gabi@example.com']);
    const mine = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: card,
      at: Date.now(),
    });
    // Para orgA es nuevo, aunque otro organizador ya lo tenga.
    assert.equal(mine.outcome, 'created');
    await expectTrpcError(
      caller(orgSinEventosActivos).contacts.delete({ id: mine.contact!.id }),
      'NOT_FOUND',
    );
    await caller(orgA).contacts.delete({ id: mine.contact!.id });
    const listA = await caller(orgA).contacts.list();
    assert.ok(!listA.some((contact) => contact.id === mine.contact!.id));
  });

  it('sin acceso a Contactos, tampoco puede agendar QR de contacto', async () => {
    await expectTrpcError(
      caller(orgSinOpcion).contacts.scan({
        clientScanId: randomUUID(),
        code: vcard(['FN:X', 'EMAIL:x@example.com']),
        at: Date.now(),
      }),
      'FORBIDDEN',
    );
  });

  it('una tarjeta que no sirve da QR inválido', async () => {
    const result = await caller(orgA).contacts.scan({
      clientScanId: randomUUID(),
      code: vcard(['FN:Sólo nombre']),
      at: Date.now(),
    });
    assert.equal(result.outcome, 'invalid');
  });
});
