/**
 * Mesa de Trabajo contra un Postgres real con las migraciones del repo:
 * permisos, envío desde la base de datos, etapas, grupos, notas e historial.
 *
 *   npm run test:marketing
 */
import '@tests/load/bootstrap';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { TRPCError } from '@trpc/server';

import { ARCHIVED_PER_PAGE, CARDS_PER_STAGE } from '@/lib/marketing/workboard';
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

let load: LoadDb;
let admin: ReturnType<typeof callerFor>;
let organizer: ReturnType<typeof callerFor>;
let organizerId: string;
let organizerRoleId: string;
let dnis: string[];
let ownDnis: string[];

async function expectTrpcError(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof TRPCError, String(error));
    assert.equal(error.code, code, error.message);
    return true;
  });
}

const board = (input: Parameters<typeof admin.marketing.board>[0] = {}) =>
  admin.marketing.board(input);
const cardOf = async (dni: string) =>
  (await board({ limit: 1000 })).contacts.find((card) => card.dni === dni);

const movesOf = async (contactId: string) =>
  (await admin.marketing.contact(contactId))!.activity
    .filter((item) => item.kind === 'moved')
    .map((item) => [item.fromStage, item.toStage]);

async function grant(...permissions: string[]) {
  for (const permission of permissions) {
    await load.raw.query(
      `INSERT INTO "accessRolePermission" ("roleId", permission) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [organizerRoleId, permission],
    );
  }
}

before(async () => {
  load = await openLoadDb(await createScenarioDatabase('marketing_board'));
  const adminId = await insertUser(load.raw, 'ADMIN');
  organizerId = await insertUser(load.raw, 'ORGANIZER');
  organizerRoleId = (
    await load.raw.query(`SELECT "accessRoleId" FROM "user" WHERE id = $1`, [
      organizerId,
    ])
  ).rows[0].accessRoleId;
  admin = callerFor(load.db, { id: adminId, role: 'ADMIN' });

  const fiesta = await insertEvent(load.raw, {
    name: 'Fiesta',
    ticketTypes: [{ name: 'General', price: 1000, maxAvailable: 500 }],
  });
  const sold = { eventId: fiesta.eventId, ticketTypeIds: fiesta.ticketTypeIds };
  await insertSoldTickets(load.raw, {
    ...sold,
    groups: 20,
    withAnswers: false,
  });
  await insertSoldTickets(load.raw, {
    ...sold,
    groups: 4,
    withAnswers: false,
    invitedByIds: [organizerId],
  });
  const people = await load.raw.query(
    `SELECT t.dni, bool_or(g."invitedById" IS NOT NULL) AS own
     FROM "emittedTicket" t JOIN "ticketGroup" g ON g.id = t."ticketGroupId"
     GROUP BY t.dni ORDER BY t.dni`,
  );
  dnis = people.rows.filter((row) => !row.own).map((row) => row.dni);
  ownDnis = people.rows.filter((row) => row.own).map((row) => row.dni);
});

after(async () => {
  await load?.close();
});

// `organizer` se vuelve a armar después de cambiar los permisos: se leen una vez.
const refreshOrganizer = () => {
  organizer = callerFor(load.db, { id: organizerId, role: 'ORGANIZER' });
};

describe('permisos', () => {
  it('sin el permiso no se ve ni se toca', async () => {
    refreshOrganizer();
    await expectTrpcError(organizer.marketing.board({}), 'FORBIDDEN');
    await expectTrpcError(
      organizer.marketing.addContacts({ dnis: ownDnis }),
      'FORBIDDEN',
    );
  });

  it('ver no alcanza para mover ni para editar las etapas', async () => {
    await grant('marketing:read');
    refreshOrganizer();
    const { stages } = await organizer.marketing.board({});
    await expectTrpcError(
      organizer.marketing.move({ ids: [randomUUID()], stageId: stages[0]!.id }),
      'FORBIDDEN',
    );
    await expectTrpcError(
      organizer.marketing.saveStages({
        stages: [{ name: 'X', color: 'red' }],
      }),
      'FORBIDDEN',
    );
  });

  it('sin "Ver todos los compradores" sólo manda a los suyos', async () => {
    await grant('marketing:update');
    refreshOrganizer();
    await expectTrpcError(
      organizer.marketing.addContacts({ dnis: [dnis[0]!] }),
      'NOT_FOUND',
    );
    const result = await organizer.marketing.addContacts({
      dnis: [dnis[0]!, ownDnis[0]!],
    });
    assert.equal(result.added, 1);
    assert.equal(await cardOf(dnis[0]!), undefined);
    assert.ok(await cardOf(ownDnis[0]!));
  });
});

describe('envío desde la base de datos', () => {
  it('entran a la primera etapa, con grupo y nota', async () => {
    const group = await admin.marketing.createGroup('Cumples de enero');
    const result = await admin.marketing.addContacts({
      dnis: dnis.slice(0, 5),
      groupIds: [group.id],
      note: 'Salen de la fiesta de enero',
    });
    assert.deepEqual(result, {
      added: 5,
      restored: 0,
      alreadyInBoard: 0,
      stageName: 'Por contactar',
    });

    const card = await cardOf(dnis[0]!);
    assert.deepEqual(card?.groupIds, [group.id]);
    assert.equal(card?.lastNote, 'Salen de la fiesta de enero');
    assert.equal(card?.noteCount, 1);

    const detail = await admin.marketing.contact(card!.id);
    assert.deepEqual(
      detail?.activity.map((item) => item.kind),
      ['note', 'added'],
    );
    assert.equal(detail?.events[0]?.eventName, 'Fiesta');
  });

  it('quien ya estaba no se duplica ni cambia de etapa', async () => {
    const { stages } = await board();
    const card = await cardOf(dnis[0]!);
    await admin.marketing.move({ ids: [card!.id], stageId: stages[2]!.id });
    const result = await admin.marketing.addContacts({
      dnis: [dnis[0]!, dnis[5]!],
      note: 'Segunda vez',
    });
    assert.equal(result.added, 1);
    assert.equal(result.alreadyInBoard, 1);
    const after = await cardOf(dnis[0]!);
    assert.equal(after?.id, card!.id);
    assert.equal(after?.stageId, stages[2]!.id);
    assert.equal(after?.noteCount, 2);
  });

  it('muestra los datos del último ticket', async () => {
    await load.raw.query(
      `UPDATE "emittedTicket" SET "phoneNumber" = '+541155551234', "fullName" = 'José Núñez' WHERE dni = $1`,
      [dnis[1]],
    );
    const card = await cardOf(dnis[1]!);
    assert.equal(card?.phoneNumber, '+541155551234');
    assert.equal(card?.fullName, 'José Núñez');
  });
});

describe('tablero', () => {
  it('busca sin acentos, por teléfono con espacios y sin comodines', async () => {
    const found = async (search: string) =>
      (await board({ search })).contacts.map((card) => card.dni);
    assert.deepEqual(await found('jose nunez'), [dnis[1]]);
    assert.deepEqual(await found('JOSÉ'), [dnis[1]]);
    assert.deepEqual(await found('11 5555-1234'), [dnis[1]]);
    assert.deepEqual(await found(dnis[2]!), [dnis[2]]);
    assert.deepEqual(await found('%'), []);
  });

  it('filtra por grupo, y el total de la etapa no depende del límite', async () => {
    const { groups } = await board();
    const filtered = await board({ groupId: groups[0]!.id, limit: 1 });
    const first = filtered.stages[0]!;
    assert.equal(first.count, 4);
    assert.equal(
      filtered.contacts.filter((card) => card.stageId === first.id).length,
      1,
    );
    const ids = await admin.marketing.stageContactIds({
      stageId: first.id,
      groupId: groups[0]!.id,
    });
    assert.equal(ids.length, 4);
  });

  it('mueve de etapa y queda en el historial', async () => {
    const { stages } = await board();
    const card = await cardOf(dnis[2]!);
    const ids = [card!.id];
    assert.deepEqual(
      await admin.marketing.move({ ids, stageId: stages[1]!.id }),
      { moved: 1 },
    );
    // Repetido (doble toque): no suma otro movimiento.
    assert.deepEqual(
      await admin.marketing.move({ ids, stageId: stages[1]!.id }),
      { moved: 0 },
    );
    assert.deepEqual(await movesOf(card!.id), [
      ['Por contactar', 'Contactado'],
    ]);
  });

  it('junta los movimientos seguidos, y una ida y vuelta no deja rastro', async () => {
    const { stages } = await board();
    const before = await cardOf(dnis[3]!);
    const ids = [before!.id];
    const move = (index: number) =>
      admin.marketing.move({ ids, stageId: stages[index]!.id });

    await move(1);
    await move(2);
    assert.deepEqual(await movesOf(ids[0]!), [['Por contactar', 'Respondió']]);
    await move(0);
    assert.deepEqual(await movesOf(ids[0]!), []);
    const after = await cardOf(dnis[3]!);
    assert.equal(after?.stageId, stages[0]!.id);
    assert.equal(after?.stageChangedAt, before!.stageChangedAt);
  });

  it('no junta si pasó tiempo, si hubo una nota o si movió otra persona', async () => {
    refreshOrganizer();
    const { stages } = await board();
    const card = await cardOf(dnis[4]!);
    const ids = [card!.id];

    await admin.marketing.move({ ids, stageId: stages[1]!.id });
    await organizer.marketing.move({ ids, stageId: stages[2]!.id });
    assert.equal((await movesOf(ids[0]!)).length, 2);

    await organizer.marketing.addNote({ contactId: ids[0]!, note: 'Llamó' });
    await organizer.marketing.move({ ids, stageId: stages[1]!.id });
    assert.equal((await movesOf(ids[0]!)).length, 3);

    await load.raw.query(
      `UPDATE "marketingActivity" SET "createdAt" = "createdAt" - interval '10 minutes' WHERE "contactId" = $1`,
      ids,
    );
    await organizer.marketing.move({ ids, stageId: stages[0]!.id });
    assert.equal((await movesOf(ids[0]!)).length, 4);
  });

  it('cada uno tiene su mensaje de WhatsApp', async () => {
    refreshOrganizer();
    assert.equal(await admin.marketing.whatsappMessage(), '');
    await admin.marketing.saveWhatsappMessage('  Hola {nombre}  ');
    await organizer.marketing.saveWhatsappMessage('Buenas');
    await admin.marketing.saveWhatsappMessage('Hola {nombre}!');
    assert.equal(await admin.marketing.whatsappMessage(), 'Hola {nombre}!');
    assert.equal(await organizer.marketing.whatsappMessage(), 'Buenas');
    await admin.marketing.saveWhatsappMessage('');
    assert.equal(await admin.marketing.whatsappMessage(), '');
    await expectTrpcError(
      admin.marketing.saveWhatsappMessage('a'.repeat(1001)),
      'BAD_REQUEST',
    );
  });

  it('cada uno borra sólo sus notas', async () => {
    refreshOrganizer();
    const card = await cardOf(dnis[2]!);
    await admin.marketing.addNote({ contactId: card!.id, note: 'Del admin' });
    const note = (await admin.marketing.contact(card!.id))!.activity[0]!;
    assert.equal(note.note, 'Del admin');
    await expectTrpcError(organizer.marketing.deleteNote(note.id), 'NOT_FOUND');
    await admin.marketing.deleteNote(note.id);
  });

  it('un grupo no se repite aunque cambien las mayúsculas', async () => {
    await expectTrpcError(
      admin.marketing.createGroup('CUMPLES DE ENERO'),
      'CONFLICT',
    );
  });

  it('quitar a alguien no toca sus tickets', async () => {
    const card = await cardOf(dnis[5]!);
    assert.deepEqual(await admin.marketing.remove({ ids: [card!.id] }), {
      removed: 1,
    });
    assert.equal(await admin.marketing.contact(card!.id), null);
    const { rowCount } = await load.raw.query(
      `SELECT 1 FROM "emittedTicket" WHERE dni = $1`,
      [dnis[5]],
    );
    assert.ok(rowCount);
  });
});

describe('responsable', () => {
  it('se asigna al enviar, sin sacárselo a quien ya lo tenía', async () => {
    const { members } = await board();
    const me = members.find((member) => member.isMe)!;
    assert.equal(members[0], me);
    await admin.marketing.addContacts({
      dnis: [dnis[6]!],
      assigneeId: me.id,
    });
    assert.equal((await cardOf(dnis[6]!))?.assigneeId, me.id);

    // dnis[7] es nuevo y dnis[0] estaba sin responsable; dnis[6] sigue igual.
    await admin.marketing.addContacts({
      dnis: [dnis[0]!, dnis[6]!, dnis[7]!],
      assigneeId: organizerId,
    });
    assert.equal((await cardOf(dnis[0]!))?.assigneeId, organizerId);
    assert.equal((await cardOf(dnis[6]!))?.assigneeId, me.id);
    assert.equal((await cardOf(dnis[7]!))?.assigneeId, organizerId);
  });

  it('filtra por persona y por los que no tienen, y "elegir todos" también', async () => {
    const own = await board({ assignee: organizerId });
    assert.deepEqual(
      own.contacts.map((card) => card.dni).sort(),
      [dnis[0]!, dnis[7]!].sort(),
    );
    const { contacts } = await board({ assignee: 'none' });
    assert.ok(contacts.length > 0);
    assert.ok(contacts.every((card) => card.assigneeId === null));
    const card = await cardOf(dnis[7]!);
    assert.deepEqual(
      await admin.marketing.stageContactIds({
        stageId: card!.stageId,
        assignee: organizerId,
      }),
      [card!.id],
    );
  });

  it('se reasigna y se quita, y queda en el historial', async () => {
    const card = await cardOf(dnis[7]!);
    const ids = [card!.id];
    const me = (await board()).members[0]!;
    const assign = (assigneeId: string | null) =>
      admin.marketing.assign({ ids, assigneeId });
    assert.deepEqual(await assign(me.id), { assigned: 1 });
    assert.deepEqual(await assign(me.id), { assigned: 0 });
    assert.deepEqual(await assign(null), { assigned: 1 });
    const detail = await admin.marketing.contact(card!.id);
    assert.equal(detail?.assigneeId, null);
    assert.deepEqual(
      detail?.activity
        .filter((item) => item.kind === 'assigned')
        .map((item) => item.note)
        .slice(0, 2),
      [null, me.name],
    );
  });

  it('sólo se asigna a quien puede gestionar el tablero', async () => {
    const card = await cardOf(dnis[7]!);
    const outsider = await insertUser(load.raw, 'TICKETING');
    assert.ok(!(await board()).members.some((item) => item.id === outsider));
    await expectTrpcError(
      admin.marketing.assign({ ids: [card!.id], assigneeId: outsider }),
      'BAD_REQUEST',
    );
  });

  it('al eliminar al usuario, sus contactos quedan sin responsable', async () => {
    const { rows } = await load.raw.query(
      `SELECT "accessRoleId" FROM "user" WHERE id = $1`,
      [organizerId],
    );
    const leaving = await insertUser(load.raw, 'ORGANIZER');
    await load.raw.query(
      `UPDATE "user" SET "accessRoleId" = $1 WHERE id = $2`,
      [rows[0].accessRoleId, leaving],
    );
    const card = await cardOf(dnis[7]!);
    await admin.marketing.assign({ ids: [card!.id], assigneeId: leaving });
    await load.raw.query(`DELETE FROM "user" WHERE id = $1`, [leaving]);
    assert.equal((await cardOf(dnis[7]!))?.assigneeId, null);
  });
});

describe('archivados', () => {
  const kindsOf = async (contactId: string) =>
    (await admin.marketing.contact(contactId))!.activity.map(
      (item) => item.kind,
    );
  /** Como si se hubieran archivado hace un rato: ya no es "Deshacer". */
  const age = (contactId: string) =>
    load.raw.query(
      `WITH c AS (
         UPDATE "marketingContact" SET "archivedAt" = "archivedAt" - interval '1 hour'
         WHERE id = $1 RETURNING id
       )
       UPDATE "marketingActivity" a SET "createdAt" = a."createdAt" - interval '1 hour'
       FROM c WHERE a."contactId" = c.id`,
      [contactId],
    );

  it('sale del tablero, queda en archivados y conserva todo', async () => {
    await admin.marketing.addContacts({ dnis: [dnis[8]!, dnis[9]!] });
    const card = (await cardOf(dnis[8]!))!;
    await admin.marketing.addNote({ contactId: card.id, note: 'No atiende' });
    const before = await board();
    assert.deepEqual(await admin.marketing.archive({ ids: [card.id] }), {
      archived: 1,
    });
    assert.deepEqual(await admin.marketing.archive({ ids: [card.id] }), {
      archived: 0,
    });
    const after = await board();
    assert.equal(after.total, before.total - 1);
    assert.equal(await cardOf(dnis[8]!), undefined);
    assert.ok(
      !(
        await admin.marketing.stageContactIds({ stageId: card.stageId })
      ).includes(card.id),
    );
    const { contacts, total } = await admin.marketing.archived({});
    assert.equal(total, 1);
    assert.equal(contacts[0]!.lastNote, 'No atiende');
    // Alguien con la pantalla vieja no lo mueve.
    assert.deepEqual(
      await admin.marketing.move({
        ids: [card.id],
        stageId: before.stages[2]!.id,
      }),
      { moved: 0 },
    );
  });

  it('se devuelve a su etapa, primero, y queda en el historial', async () => {
    const [archived] = (await admin.marketing.archived({})).contacts;
    await age(archived!.id);
    assert.deepEqual(await admin.marketing.restore({ ids: [archived!.id] }), {
      restored: 1,
    });
    const card = (await cardOf(dnis[8]!))!;
    assert.equal(card.stageId, archived!.stageId);
    const first = (await board()).contacts.find(
      (item) => item.stageId === card.stageId,
    );
    assert.equal(first?.id, card.id);
    assert.deepEqual((await kindsOf(card.id)).slice(0, 2), [
      'restored',
      'archived',
    ]);
    assert.equal((await admin.marketing.archived({})).total, 0);
  });

  it('deshacer enseguida no deja rastro', async () => {
    const card = (await cardOf(dnis[9]!))!;
    const kinds = await kindsOf(card.id);
    await admin.marketing.archive({ ids: [card.id] });
    assert.deepEqual(await admin.marketing.restore({ ids: [card.id] }), {
      restored: 1,
    });
    assert.deepEqual(await kindsOf(card.id), kinds);
    assert.equal((await cardOf(dnis[9]!))!.stageChangedAt, card.stageChangedAt);
  });

  it('mandarlo de nuevo desde la base lo devuelve a la etapa elegida', async () => {
    const card = (await cardOf(dnis[9]!))!;
    await admin.marketing.archive({ ids: [card.id] });
    const { stages } = await board();
    const target = stages.find((stage) => stage.id !== card.stageId)!;
    const sent = await admin.marketing.addContacts({
      dnis: [dnis[9]!],
      stageId: target.id,
    });
    assert.deepEqual(
      [sent.added, sent.restored, sent.alreadyInBoard],
      [0, 1, 0],
    );
    assert.equal((await cardOf(dnis[9]!))!.stageId, target.id);
  });

  it('ver no alcanza para archivar ni devolver', async () => {
    const viewer = await insertUser(load.raw, 'ORGANIZER');
    const { rows } = await load.raw.query(
      `INSERT INTO "accessRole" (name, "baseRole") VALUES ('Sólo mira', 'ORGANIZER') RETURNING id`,
    );
    await load.raw.query(
      `INSERT INTO "accessRolePermission" ("roleId", permission) VALUES ($1, 'marketing:read')`,
      [rows[0].id],
    );
    await load.raw.query(
      `UPDATE "user" SET "accessRoleId" = $1 WHERE id = $2`,
      [rows[0].id, viewer],
    );
    const caller = callerFor(load.db, { id: viewer, role: 'ORGANIZER' });
    const ids = [(await cardOf(dnis[9]!))!.id];
    await caller.marketing.archived({});
    await expectTrpcError(caller.marketing.archive({ ids }), 'FORBIDDEN');
    await expectTrpcError(caller.marketing.restore({ ids }), 'FORBIDDEN');
  });
});

describe('etapas', () => {
  it('eliminar una etapa pasa sus contactos a otra', async () => {
    const { stages } = await board();
    const removed = stages[2]!;
    const kept = stages.filter((stage) => stage.id !== removed.id);
    const card = await cardOf(dnis[0]!);
    assert.equal(card?.stageId, removed.id);

    await admin.marketing.saveStages({
      stages: [
        { ...kept[1]!, name: 'Le escribimos' },
        kept[0]!,
        { name: 'Vino al evento', color: 'pink' },
        ...kept.slice(2),
      ],
      deleted: [{ id: removed.id, moveToStageId: kept[1]!.id }],
    });

    const next = await board();
    assert.deepEqual(
      next.stages.slice(0, 3).map((stage) => stage.name),
      ['Le escribimos', 'Por contactar', 'Vino al evento'],
    );
    assert.equal((await cardOf(dnis[0]!))?.stageId, kept[1]!.id);
    const detail = await admin.marketing.contact(card!.id);
    assert.equal(detail?.activity[0]?.toStage, 'Le escribimos');
  });

  it('no deja contactos sin etapa ni pierde una creada por otra persona', async () => {
    const { stages } = await board();
    const [first, second, ...rest] = stages;
    await expectTrpcError(
      admin.marketing.saveStages({
        stages: [first!, ...rest],
        deleted: [{ id: second!.id, moveToStageId: second!.id }],
      }),
      'BAD_REQUEST',
    );
    // Se guarda sin mencionar `second`: sigue, al final.
    await admin.marketing.saveStages({ stages: [first!, ...rest] });
    assert.equal((await board()).stages.at(-1)?.id, second!.id);
  });
});

it('con 15.000 personas el tablero sigue respondiendo rápido', async () => {
  const gala = await insertEvent(load.raw, {
    name: 'Gala',
    ticketTypes: [{ name: 'General', price: 1000, maxAvailable: 50_000 }],
  });
  await insertSoldTickets(load.raw, {
    eventId: gala.eventId,
    ticketTypeIds: gala.ticketTypeIds,
    groups: 7000,
    withAnswers: false,
  });
  await load.raw.query('ANALYZE');
  const all = await load.raw.query(
    `SELECT DISTINCT dni FROM "emittedTicket" LIMIT 15000`,
  );
  const time = async <T>(label: string, work: () => Promise<T>) => {
    const start = performance.now();
    const result = await work();
    const ms = Math.round(performance.now() - start);
    console.log(`${label}: ${ms} ms`);
    assert.ok(ms < 8000, `${label} tardó ${ms} ms`);
    return result;
  };
  const [me] = (await board()).members;
  const { added } = await time('enviar', () =>
    admin.marketing.addContacts({
      dnis: all.rows.map((row) => row.dni),
      note: 'Todos',
      assigneeId: me!.id,
    }),
  );
  assert.ok(added > 10_000);
  const { stages, contacts } = await time('tablero', () => board());
  assert.ok(contacts.length <= CARDS_PER_STAGE * stages.length);
  await time('buscar', () => board({ search: 'persona 3001' }));
  const from = stages.find((stage) => stage.count > 10_000)!;
  const ids = await admin.marketing.stageContactIds({ stageId: from.id });
  const target = stages.find((stage) => stage.id !== from.id)!;
  const { moved } = await time('mover todos', () =>
    admin.marketing.move({ ids, stageId: target.id }),
  );
  assert.equal(moved, ids.length);
});

it('con 60.000 archivados, la lista y el tablero siguen rápidos', async () => {
  const { stages } = await board();
  await load.raw.query(
    `INSERT INTO "marketingContact" (dni, "fullName", mail, "phoneNumber", "stageId", "archivedAt")
     SELECT 'arch-' || g, 'Archivada ' || g, g || '@archivo.test', '+54911' || g, $1,
       -- Tandas de 100 con la misma hora: archivar varios a la vez.
       now() - (g / 100) * interval '1 minute'
     FROM generate_series(1, 60000) g`,
    [stages[0]!.id],
  );
  await load.raw.query('ANALYZE "marketingContact"');
  const time = async <T>(label: string, work: () => Promise<T>) => {
    const start = performance.now();
    const result = await work();
    const ms = Math.round(performance.now() - start);
    console.log(`${label}: ${ms} ms`);
    assert.ok(ms < 4000, `${label} tardó ${ms} ms`);
    return result;
  };

  const first = await time('archivados', () => admin.marketing.archived({}));
  assert.equal(first.total, 60_000);

  // Todas las tandas del principio, sin repetir ni saltear a nadie.
  const seen = new Set(first.contacts.map((contact) => contact.id));
  let cursor = first.nextCursor;
  for (let page = 1; page < 6; page += 1) {
    const next = await admin.marketing.archived({ cursor });
    assert.equal(next.total, null);
    for (const contact of next.contacts) seen.add(contact.id);
    cursor = next.nextCursor;
  }
  assert.equal(seen.size, ARCHIVED_PER_PAGE * 6);
  const { rows } = await load.raw.query(
    `SELECT id FROM "marketingContact" WHERE "archivedAt" IS NOT NULL
     ORDER BY "archivedAt" DESC, id DESC LIMIT $1`,
    [ARCHIVED_PER_PAGE * 6],
  );
  assert.ok(rows.every((row) => seen.has(row.id)));

  const { rows: deep } = await load.raw.query(
    `SELECT id, "archivedAt"::text AS "archivedAt" FROM "marketingContact"
     WHERE "archivedAt" IS NOT NULL
     ORDER BY "archivedAt" DESC, id DESC OFFSET 59970 LIMIT 1`,
  );
  const last = await time('última tanda', () =>
    admin.marketing.archived({ cursor: deep[0] }),
  );
  assert.equal(last.contacts.length, 29);
  assert.equal(last.nextCursor, null);

  const found = await time('buscar archivados', () =>
    admin.marketing.archived({ search: 'archivada 59999' }),
  );
  assert.equal(found.total, 1);
  await time('tablero con archivados', () => board());
  await time('tablero con archivados (2)', () => board());
});
