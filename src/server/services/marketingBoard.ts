import 'server-only';

import type { BoardFilter, SaveStagesInput } from '@/server/schemas/marketing';

import { TRPCError } from '@trpc/server';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  event,
  marketingActivity,
  marketingContact,
  marketingContactXGroup,
  marketingGroup,
  marketingStage,
  marketingWhatsappMessage,
  ticketGroup,
  user,
} from '@/drizzle/schema';
import {
  ARCHIVED_PER_PAGE,
  MERGE_MOVES_MINUTES,
  NO_ASSIGNEE,
  toStageColor,
} from '@/lib/marketing/workboard';
import {
  getRoleIdsWithPermission,
  visibleUserCondition,
} from '@/server/rbac/access';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Queryable = Db | Tx;

/** Un solo parámetro por lista: con uno por valor, 65.535 es el tope de Postgres. */
const uuidArray = (values: readonly string[]) =>
  sql`${sql.param([...values])}::uuid[]`;
const textArray = (values: readonly string[]) =>
  sql`${sql.param([...values])}::text[]`;

function notFound(message: string) {
  return new TRPCError({ code: 'NOT_FOUND', message });
}

/** Datos del último ticket de cada contacto (o la copia, si no le queda ninguno). */
function latestTicket(db: Queryable) {
  return db
    .select({
      fullName: emittedTicket.fullName,
      mail: emittedTicket.mail,
      phoneNumber: emittedTicket.phoneNumber,
      instagram: emittedTicket.instagram,
    })
    .from(emittedTicket)
    .where(eq(emittedTicket.dni, marketingContact.dni))
    .orderBy(desc(emittedTicket.createdAt))
    .limit(1)
    .as('latest');
}

type LatestTicket = ReturnType<typeof latestTicket>;

function personColumns(latest: LatestTicket) {
  return {
    fullName:
      sql<string>`coalesce(${latest.fullName}, ${marketingContact.fullName})`.as(
        'person_name',
      ),
    mail: sql<string>`coalesce(${latest.mail}, ${marketingContact.mail})`.as(
      'person_mail',
    ),
    phoneNumber:
      sql<string>`coalesce(${latest.phoneNumber}, ${marketingContact.phoneNumber})`.as(
        'person_phone',
      ),
    // Si el último ticket no lo cargó, sirve el que ya se tenía.
    instagram: sql<
      string | null
    >`coalesce(nullif(${latest.instagram}, ''), ${marketingContact.instagram})`.as(
      'person_instagram',
    ),
  };
}

/**
 * Sin acentos ni mayúsculas, sin depender de la extensión `unaccent` ni del
 * idioma de la base (con el "C", lower() no toca las letras con acento).
 */
const plain = (value: SQL) =>
  sql`lower(translate(${value}, 'áéíóúàèìòùäëïöüâêîôûãõñçÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÃÕÑÇ', 'aeiouaeiouaeiouaeiouaoncaeiouaeiouaeiouaeiouaonc'))`;

function filterCondition(
  { search, groupId, assignee }: BoardFilter,
  latest: LatestTicket,
) {
  const conditions: (SQL | undefined)[] = [];

  if (assignee) {
    conditions.push(
      assignee === NO_ASSIGNEE
        ? isNull(marketingContact.assigneeId)
        : eq(marketingContact.assigneeId, assignee),
    );
  }

  if (groupId) {
    conditions.push(
      sql`exists (select 1 from ${marketingContactXGroup} where ${marketingContactXGroup.contactId} = ${marketingContact.id} and ${marketingContactXGroup.groupId} = ${groupId})`,
    );
  }

  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const matches = (live: SQL, copy: SQL) =>
      sql`${plain(sql`coalesce(${live}, ${copy}, '')`)} like ${plain(sql`${pattern}::text`)}`;
    // "11 5555-1234" tiene que encontrar +541155551234.
    const digits = /^[\d\s()+-]+$/.test(search)
      ? search.replace(/\D/g, '')
      : '';
    conditions.push(
      or(
        matches(sql`${latest.fullName}`, sql`${marketingContact.fullName}`),
        matches(sql`${latest.mail}`, sql`${marketingContact.mail}`),
        matches(sql`${latest.instagram}`, sql`${marketingContact.instagram}`),
        sql`${marketingContact.dni} ilike ${pattern}`,
        digits
          ? sql`regexp_replace(coalesce(${latest.phoneNumber}, ${marketingContact.phoneNumber}), '\\D', '', 'g') like ${`%${digits}%`}`
          : undefined,
      ),
    );
  }

  return and(...conditions);
}

export async function listStages(db: Queryable) {
  const stages = await db
    .select({
      id: marketingStage.id,
      name: marketingStage.name,
      color: marketingStage.color,
    })
    .from(marketingStage)
    .orderBy(asc(marketingStage.position), asc(marketingStage.createdAt));
  return stages.map((stage) => ({
    ...stage,
    color: toStageColor(stage.color),
  }));
}

export function listGroups(db: Queryable) {
  return db
    .select({ id: marketingGroup.id, name: marketingGroup.name })
    .from(marketingGroup)
    .orderBy(asc(sql`lower(${marketingGroup.name})`));
}

/**
 * El equipo que puede tener contactos a cargo, con quien mira primero. Alguien
 * que perdió el permiso sigue en la lista mientras le queden contactos.
 */
export async function listMembers(db: Queryable, viewerId: string) {
  const roleIds = await getRoleIdsWithPermission(db, 'marketing:update');
  const canWork = and(
    inArray(user.accessRoleId, roleIds),
    visibleUserCondition,
  );
  const members = await db
    .select({
      id: user.id,
      name: user.fullName,
      /** Se le pueden asignar contactos. */
      active: sql<boolean>`(${canWork})`,
    })
    .from(user)
    .where(
      or(
        canWork,
        sql`exists (select 1 from "marketingContact" c where c."assigneeId" = "user"."id")`,
      ),
    )
    .orderBy(asc(sql`lower(${user.fullName})`));
  return members
    .map((member) => ({ ...member, isMe: member.id === viewerId }))
    .sort((x, y) => Number(y.isMe) - Number(x.isMe));
}

/** Valida que pueda ocuparse de contactos y devuelve su nombre. */
async function requireMember(db: Queryable, userId: string) {
  const member = (await listMembers(db, userId)).find((item) => item.isMe);
  if (!member?.active) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Esa persona no puede ser responsable de contactos',
    });
  }
  return member;
}

/** El tablero: etapas con su total y las primeras `limit` tarjetas de cada una. */
export async function getBoard(
  db: Db,
  { limit, ...filter }: BoardFilter & { limit: number },
  viewerId: string,
) {
  const latest = latestTicket(db);
  const ranked = db
    .select({
      id: marketingContact.id,
      dni: marketingContact.dni,
      ...personColumns(latest),
      stageId: marketingContact.stageId,
      stageChangedAt: marketingContact.stageChangedAt,
      assigneeId: marketingContact.assigneeId,
      rank: sql<number>`row_number() over (partition by ${marketingContact.stageId} order by ${marketingContact.stageChangedAt} desc, ${marketingContact.id})`.as(
        'rank',
      ),
      total:
        sql<number>`count(*) over (partition by ${marketingContact.stageId})`
          .mapWith(Number)
          .as('total'),
    })
    .from(marketingContact)
    .leftJoinLateral(latest, sql`true`)
    .where(
      and(isNull(marketingContact.archivedAt), filterCondition(filter, latest)),
    )
    .as('ranked');

  // Calificado a mano: sin joins, drizzle escribe "id" a secas y adentro de las
  // subconsultas sería el de la otra tabla.
  const cardId = sql`"ranked"."id"`;
  const [stages, groups, members, rows, [everyone]] = await Promise.all([
    listStages(db),
    listGroups(db),
    listMembers(db, viewerId),
    db
      .select({
        id: ranked.id,
        dni: ranked.dni,
        fullName: ranked.fullName,
        mail: ranked.mail,
        phoneNumber: ranked.phoneNumber,
        instagram: ranked.instagram,
        stageId: ranked.stageId,
        stageChangedAt: ranked.stageChangedAt,
        assigneeId: ranked.assigneeId,
        total: ranked.total,
        groupIds: sql<
          string[]
        >`array(select "groupId"::text from "marketingContactXGroup" where "contactId" = ${cardId})`,
        noteCount:
          sql<number>`(select count(*) from "marketingActivity" where "contactId" = ${cardId} and kind = 'note')`.mapWith(
            Number,
          ),
        lastNote: sql<
          string | null
        >`(select left(note, 200) from "marketingActivity" where "contactId" = ${cardId} and kind = 'note' order by "createdAt" desc limit 1)`,
      })
      .from(ranked)
      .where(sql`${ranked.rank} <= ${limit}`)
      .orderBy(asc(ranked.rank)),
    db
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(marketingContact)
      .where(isNull(marketingContact.archivedAt)),
  ]);

  const totals = new Map(rows.map((row) => [row.stageId, row.total]));

  return {
    stages: stages.map((stage) => ({
      ...stage,
      /** Contactos de la etapa que cumplen el filtro, traídos o no. */
      count: totals.get(stage.id) ?? 0,
    })),
    groups,
    members,
    contacts: rows.map(({ total: _total, ...contact }) => contact),
    /** Contactos en el tablero, sin filtrar. */
    total: everyone?.total ?? 0,
  };
}

/** Todos los contactos de una etapa con el filtro: "elegir todos". */
export async function getStageContactIds(
  db: Db,
  { stageId, ...filter }: BoardFilter & { stageId: string },
) {
  const latest = latestTicket(db);
  const rows = await db
    .select({ id: marketingContact.id })
    .from(marketingContact)
    .leftJoinLateral(latest, sql`true`)
    .where(
      and(
        eq(marketingContact.stageId, stageId),
        isNull(marketingContact.archivedAt),
        filterCondition(filter, latest),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Una tanda de archivados. Sigue desde el último de la anterior y no por número
 * de página: la 200 tarda lo mismo que la primera, y si mientras tanto archivan
 * a alguien no se repite ni se saltea nadie.
 */
export async function getArchived(
  db: Db,
  {
    cursor,
    ...filter
  }: BoardFilter & { cursor?: { archivedAt: string; id: string } | null },
) {
  const latest = latestTicket(db);
  const condition = filterCondition(filter, latest);
  // El total sale sólo con la primera tanda, que no cambia entre una y otra. Con
  // filtro hay que mirarlos a todos: se cuenta en el mismo recorrido.
  const countInline = !cursor && condition !== undefined;
  const [rows, counted] = await Promise.all([
    db
      .select({
        id: marketingContact.id,
        dni: marketingContact.dni,
        ...personColumns(latest),
        stageId: marketingContact.stageId,
        assigneeId: marketingContact.assigneeId,
        archivedAt: sql<string>`${marketingContact.archivedAt}::text`,
        lastNote: sql<
          string | null
        >`(select left(note, 200) from "marketingActivity" where "contactId" = "marketingContact"."id" and kind = 'note' order by "createdAt" desc limit 1)`,
        total: countInline
          ? sql<number>`count(*) over ()`.mapWith(Number)
          : sql<null>`null`,
      })
      .from(marketingContact)
      .leftJoinLateral(latest, sql`true`)
      .where(
        and(
          isNotNull(marketingContact.archivedAt),
          condition,
          cursor
            ? sql`(${marketingContact.archivedAt}, ${marketingContact.id}) < (${cursor.archivedAt}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(marketingContact.archivedAt), desc(marketingContact.id))
      .limit(ARCHIVED_PER_PAGE + 1),
    cursor || countInline
      ? null
      : db
          .select({ total: sql<number>`count(*)`.mapWith(Number) })
          .from(marketingContact)
          .where(isNotNull(marketingContact.archivedAt)),
  ]);

  const contacts = rows
    .slice(0, ARCHIVED_PER_PAGE)
    .map(({ total: _total, ...contact }) => contact);
  const last = contacts.at(-1);
  return {
    contacts,
    /** null después de la primera tanda. */
    total: countInline ? (rows[0]?.total ?? 0) : (counted?.[0]?.total ?? null),
    nextCursor:
      rows.length > ARCHIVED_PER_PAGE && last
        ? { archivedAt: last.archivedAt, id: last.id }
        : null,
  };
}

/** Detalle: datos, grupos, historial y de qué eventos viene. */
export async function getContact(db: Db, contactId: string, viewerId: string) {
  const latest = latestTicket(db);
  const [contact] = await db
    .select({
      id: marketingContact.id,
      dni: marketingContact.dni,
      ...personColumns(latest),
      stageId: marketingContact.stageId,
      assigneeId: marketingContact.assigneeId,
      archivedAt: marketingContact.archivedAt,
      createdAt: marketingContact.createdAt,
      groupIds: sql<
        string[]
      >`array(select "groupId"::text from "marketingContactXGroup" where "contactId" = "marketingContact"."id")`,
    })
    .from(marketingContact)
    .leftJoinLateral(latest, sql`true`)
    .where(eq(marketingContact.id, contactId));
  if (!contact) return null;

  const [activity, tickets] = await Promise.all([
    db
      .select({
        id: marketingActivity.id,
        kind: marketingActivity.kind,
        note: marketingActivity.note,
        fromStage: marketingActivity.fromStage,
        toStage: marketingActivity.toStage,
        createdAt: marketingActivity.createdAt,
        authorId: marketingActivity.authorId,
        authorName: user.fullName,
      })
      .from(marketingActivity)
      .leftJoin(user, eq(marketingActivity.authorId, user.id))
      .where(eq(marketingActivity.contactId, contactId))
      .orderBy(desc(marketingActivity.createdAt))
      .limit(200),
    db
      .selectDistinctOn([event.id], {
        eventId: event.id,
        eventName: event.name,
        startingDate: event.startingDate,
        invitedBy: user.fullName,
      })
      .from(emittedTicket)
      .innerJoin(event, eq(emittedTicket.eventId, event.id))
      .leftJoin(ticketGroup, eq(emittedTicket.ticketGroupId, ticketGroup.id))
      .leftJoin(user, eq(ticketGroup.invitedById, user.id))
      .where(eq(emittedTicket.dni, contact.dni))
      .orderBy(event.id, desc(emittedTicket.createdAt)),
  ]);

  return {
    ...contact,
    activity: activity.map(({ authorId, ...item }) => ({
      ...item,
      isMine: authorId === viewerId,
    })),
    events: tickets
      .sort((a, b) =>
        (b.startingDate ?? '').localeCompare(a.startingDate ?? ''),
      )
      .slice(0, 10),
    eventCount: tickets.length,
  };
}

async function requireStage(db: Queryable, stageId: string) {
  // FOR SHARE: que no la eliminen mientras se le pasan contactos.
  const [stage] = await db
    .select({ id: marketingStage.id, name: marketingStage.name })
    .from(marketingStage)
    .where(eq(marketingStage.id, stageId))
    .for('share');
  if (!stage) {
    throw notFound('Esa etapa ya no existe. Actualizá la página.');
  }
  return stage;
}

/**
 * Manda personas de la base de datos al tablero. Las que ya estaban se quedan
 * en su etapa y con su responsable, pero suman los grupos y la nota (y el
 * responsable, si no tenían). Las archivadas vuelven, a la etapa elegida.
 */
export async function addContacts(
  db: Db,
  {
    dnis,
    stageId,
    groupIds,
    note,
    assigneeId,
    authorId,
    onlyInvitedById,
  }: {
    dnis: string[];
    stageId?: string;
    groupIds: string[];
    note: string;
    assigneeId: string | null;
    authorId: string;
    /** Sin "Ver todos los compradores", sólo se mandan los propios. */
    onlyInvitedById: string | null;
  },
) {
  return db.transaction(async (tx) => {
    const targetId = stageId ?? (await listStages(tx))[0]?.id;
    if (!targetId) throw notFound('El tablero no tiene etapas');
    const stage = await requireStage(tx, targetId);
    const assignee = assigneeId ? await requireMember(tx, assigneeId) : null;

    const buyers = await tx
      .selectDistinctOn([emittedTicket.dni], {
        dni: emittedTicket.dni,
        fullName: emittedTicket.fullName,
        mail: emittedTicket.mail,
        phoneNumber: emittedTicket.phoneNumber,
        instagram: emittedTicket.instagram,
      })
      .from(emittedTicket)
      .leftJoin(ticketGroup, eq(emittedTicket.ticketGroupId, ticketGroup.id))
      .where(
        and(
          sql`${emittedTicket.dni} = any(${textArray(dnis)})`,
          onlyInvitedById
            ? eq(ticketGroup.invitedById, onlyInvitedById)
            : undefined,
        ),
      )
      .orderBy(emittedTicket.dni, desc(emittedTicket.createdAt));
    if (buyers.length === 0) {
      throw notFound('No encontramos a esas personas en la base de datos');
    }

    const added = await tx.execute<{ id: string }>(sql`
      insert into "marketingContact" ("dni", "fullName", "mail", "phoneNumber", "instagram", "stageId")
      select dni, name, mail, phone, nullif(instagram, ''), ${stage.id}::uuid
      from unnest(
        ${textArray(buyers.map((buyer) => buyer.dni))},
        ${textArray(buyers.map((buyer) => buyer.fullName))},
        ${textArray(buyers.map((buyer) => buyer.mail))},
        ${textArray(buyers.map((buyer) => buyer.phoneNumber))},
        ${textArray(buyers.map((buyer) => buyer.instagram ?? ''))}
      ) as buyer(dni, name, mail, phone, instagram)
      on conflict ("dni") do nothing
      returning id
    `);
    const addedIds = added.rows.map((row) => row.id);
    const buyerDnis = textArray(buyers.map((buyer) => buyer.dni));

    const restored = await restoreInTransaction(
      tx,
      sql`contact.dni = any(${buyerDnis})`,
      authorId,
      stage.id,
    );

    await tx.execute(sql`
      insert into "marketingActivity" ("contactId", "kind", "toStage", "authorId")
      select id, 'added', ${stage.name}, ${authorId}::uuid
      from unnest(${uuidArray(addedIds)}) as id
    `);

    const inBoard = sql`"marketingContact" where dni = any(${buyerDnis})`;
    if (groupIds.length > 0) {
      // El join descarta un grupo que hayan eliminado mientras tanto.
      await tx.execute(sql`
        insert into "marketingContactXGroup" ("contactId", "groupId")
        select contact.id, g.id
        from (select id from ${inBoard}) contact
        cross join "marketingGroup" g
        where g.id = any(${uuidArray(groupIds)})
        on conflict do nothing
      `);
    }
    if (assignee) {
      await assignInTransaction(
        tx,
        sql`contact.dni = any(${buyerDnis}) and contact."assigneeId" is null`,
        assignee,
        authorId,
      );
    }
    if (note) {
      // clock_timestamp: después del "agregado" de la misma transacción.
      await tx.execute(sql`
        insert into "marketingActivity" ("contactId", "kind", "note", "authorId", "createdAt")
        select id, 'note', ${note}, ${authorId}::uuid, clock_timestamp()
        from ${inBoard}
      `);
    }

    return {
      added: addedIds.length,
      /** Estaban archivados y volvieron. */
      restored,
      alreadyInBoard: buyers.length - addedIds.length - restored,
      stageName: stage.name,
    };
  });
}

async function moveInTransaction(
  tx: Tx,
  which: SQL,
  stage: { id: string; name: string },
  authorId: string,
) {
  const moved = await tx.execute(sql`
    with moving as (
      select contact.id, previous.name as "from"
      from "marketingContact" contact
      join "marketingStage" previous on previous.id = contact."stageId"
      where ${which} and contact."stageId" <> ${stage.id}::uuid
      for update of contact
    ), updated as (
      update "marketingContact" contact
      set "stageId" = ${stage.id}::uuid, "stageChangedAt" = now()
      from moving
      where contact.id = moving.id
      returning contact.id
    )
    insert into "marketingActivity" ("contactId", "kind", "fromStage", "toStage", "authorId")
    select moving.id, 'moved', moving."from", ${stage.name}, ${authorId}::uuid
    from moving join updated on updated.id = moving.id
  `);
  return moved.rowCount ?? 0;
}

/**
 * Junta el movimiento recién hecho con el anterior, si es de la misma persona,
 * hace minutos y sin nada en el medio: A → B → C queda A → C, y una ida y vuelta
 * no deja rastro ni reinicia el tiempo en la etapa.
 */
async function mergeQuickMoves(tx: Tx, ids: string[], authorId: string) {
  // now() es la hora de la transacción: la del movimiento recién insertado.
  const undone = await tx.execute<{ id: string }>(sql`
    with recent as (
      select a.*, row_number() over (
        partition by a."contactId" order by a."createdAt" desc, a.id
      ) as position
      from "marketingActivity" a
      where a."contactId" = any(${uuidArray(ids)})
    ), pair as (
      select latest."contactId", latest.id as latest_id, previous.id as previous_id,
        previous."fromStage" as origin, latest."toStage" as target
      from recent latest
      join recent previous
        on previous."contactId" = latest."contactId" and previous.position = 2
      where latest.position = 1
        and latest.kind = 'moved' and latest."createdAt" = now()
        and previous.kind = 'moved'
        and previous."authorId" = ${authorId}::uuid
        and previous."toStage" = latest."fromStage"
        and previous."createdAt" > now() - make_interval(mins => ${MERGE_MOVES_MINUTES})
    ), merged as (
      update "marketingActivity" a set "fromStage" = pair.origin
      from pair
      where a.id = pair.latest_id and pair.origin <> pair.target
    ), deleted as (
      delete from "marketingActivity" a using pair
      where a.id = pair.previous_id
        or (a.id = pair.latest_id and pair.origin = pair.target)
    )
    select "contactId" as id from pair where origin = target
  `);
  if (undone.rows.length === 0) return;

  await tx.execute(sql`
    update "marketingContact" contact
    set "stageChangedAt" = coalesce(
      (select max(a."createdAt") from "marketingActivity" a
       where a."contactId" = contact.id and a.kind in ('added', 'moved')),
      contact."createdAt"
    )
    where contact.id = any(${uuidArray(undone.rows.map((row) => row.id))})
  `);
}

export function moveContacts(
  db: Db,
  {
    ids,
    stageId,
    authorId,
  }: { ids: string[]; stageId: string; authorId: string },
) {
  return db.transaction(async (tx) => {
    const stage = await requireStage(tx, stageId);
    const moved = await moveInTransaction(
      tx,
      // Uno que otra persona archivó mientras tanto se queda como estaba.
      sql`contact.id = any(${uuidArray(ids)}) and contact."archivedAt" is null`,
      stage,
      authorId,
    );
    if (moved > 0) await mergeQuickMoves(tx, ids, authorId);
    return moved;
  });
}

async function assignInTransaction(
  tx: Tx,
  which: SQL,
  assignee: { id: string; name: string } | null,
  authorId: string,
) {
  // clock_timestamp: después del "agregado" de la misma transacción.
  const assigned = await tx.execute(sql`
    with updated as (
      update "marketingContact" contact
      set "assigneeId" = ${assignee?.id ?? null}::uuid
      where ${which}
        and contact."assigneeId" is distinct from ${assignee?.id ?? null}::uuid
      returning contact.id
    )
    insert into "marketingActivity" ("contactId", "kind", "note", "authorId", "createdAt")
    select id, 'assigned', ${assignee?.name ?? null}::text, ${authorId}::uuid, clock_timestamp()
    from updated
  `);
  return assigned.rowCount ?? 0;
}

export function assignContacts(
  db: Db,
  {
    ids,
    assigneeId,
    authorId,
  }: { ids: string[]; assigneeId: string | null; authorId: string },
) {
  return db.transaction(async (tx) =>
    assignInTransaction(
      tx,
      sql`contact.id = any(${uuidArray(ids)})`,
      assigneeId ? await requireMember(tx, assigneeId) : null,
      authorId,
    ),
  );
}

/** Los saca del tablero sin perder etapa, grupos, notas ni historial. */
export async function archiveContacts(
  db: Db,
  { ids, authorId }: { ids: string[]; authorId: string },
) {
  const archived = await db.execute(sql`
    with updated as (
      update "marketingContact" contact
      set "archivedAt" = now()
      where contact.id = any(${uuidArray(ids)}) and contact."archivedAt" is null
      returning contact.id
    )
    insert into "marketingActivity" ("contactId", "kind", "authorId", "createdAt")
    select id, 'archived', ${authorId}::uuid, now()
    from updated
  `);
  return archived.rowCount ?? 0;
}

/** Devuelve al tablero los archivados de `which`, a su etapa o a `stageId`. */
async function restoreInTransaction(
  tx: Tx,
  which: SQL,
  authorId: string,
  stageId: string | null = null,
) {
  const restored = await tx.execute(sql`
    with updated as (
      update "marketingContact" contact
      set "archivedAt" = null,
        "stageId" = coalesce(${stageId}::uuid, contact."stageId"),
        -- Primero en su etapa: con cientos de tarjetas, si no, no se encuentra.
        "stageChangedAt" = now()
      where ${which} and contact."archivedAt" is not null
      returning contact.id, contact."stageId"
    )
    insert into "marketingActivity" ("contactId", "kind", "toStage", "authorId")
    select updated.id, 'restored', stage.name, ${authorId}::uuid
    from updated join "marketingStage" stage on stage.id = updated."stageId"
  `);
  return restored.rowCount ?? 0;
}

export function restoreContacts(
  db: Db,
  { ids, authorId }: { ids: string[]; authorId: string },
) {
  return db.transaction(async (tx) => {
    // "Deshacer" enseguida: como si no se hubiera archivado, con su tiempo en la
    // etapa intacto.
    const undone = await tx.execute(sql`
      with target as (
        select contact.id, contact."archivedAt"
        from "marketingContact" contact
        where contact.id = any(${uuidArray(ids)})
          and contact."archivedAt" > now() - make_interval(mins => ${MERGE_MOVES_MINUTES})
        for update
      ), deleted as (
        delete from "marketingActivity" a using target
        where a."contactId" = target.id and a.kind = 'archived'
          and a."authorId" = ${authorId}::uuid
          and a."createdAt" = target."archivedAt"
        returning a."contactId"
      )
      update "marketingContact" contact set "archivedAt" = null
      from deleted where contact.id = deleted."contactId"
    `);
    const restored = await restoreInTransaction(
      tx,
      sql`contact.id = any(${uuidArray(ids)})`,
      authorId,
    );
    return (undone.rowCount ?? 0) + restored;
  });
}

/** Los saca del tablero con sus notas. No toca la base de datos ni sus tickets. */
export async function removeContacts(db: Db, ids: string[]) {
  const removed = await db
    .delete(marketingContact)
    .where(sql`${marketingContact.id} = any(${uuidArray(ids)})`)
    .returning({ id: marketingContact.id });
  return removed.length;
}

export async function setContactsGroup(
  db: Db,
  {
    ids,
    groupId,
    assigned,
  }: { ids: string[]; groupId: string; assigned: boolean },
) {
  if (!assigned) {
    await db
      .delete(marketingContactXGroup)
      .where(
        and(
          eq(marketingContactXGroup.groupId, groupId),
          sql`${marketingContactXGroup.contactId} = any(${uuidArray(ids)})`,
        ),
      );
    return;
  }

  const [group] = await db
    .select({ id: marketingGroup.id })
    .from(marketingGroup)
    .where(eq(marketingGroup.id, groupId));
  if (!group) throw notFound('Ese grupo ya no existe');

  await db.execute(sql`
    insert into "marketingContactXGroup" ("contactId", "groupId")
    select id, ${groupId}::uuid from "marketingContact"
    where id = any(${uuidArray(ids)})
    on conflict do nothing
  `);
}

export async function addNote(
  db: Db,
  {
    contactId,
    note,
    authorId,
  }: { contactId: string; note: string; authorId: string },
) {
  const [contact] = await db
    .select({ id: marketingContact.id })
    .from(marketingContact)
    .where(eq(marketingContact.id, contactId));
  if (!contact) throw notFound('Ese contacto ya no está en el tablero');
  await db
    .insert(marketingActivity)
    .values({ contactId, kind: 'note', note, authorId });
}

/** Cada uno borra las suyas. */
export async function deleteNote(db: Db, noteId: string, authorId: string) {
  const deleted = await db
    .delete(marketingActivity)
    .where(
      and(
        eq(marketingActivity.id, noteId),
        eq(marketingActivity.kind, 'note'),
        eq(marketingActivity.authorId, authorId),
      ),
    )
    .returning({ id: marketingActivity.id });
  if (deleted.length === 0) {
    throw notFound('No encontramos esa nota entre las tuyas');
  }
}

async function assertGroupNameFree(db: Db, name: string, exceptId?: string) {
  const [taken] = await db
    .select({ id: marketingGroup.id })
    .from(marketingGroup)
    .where(sql`lower(${marketingGroup.name}) = lower(${name})`);
  if (taken && taken.id !== exceptId) {
    throw new TRPCError({
      code: 'CONFLICT',
      message: 'Ya existe un grupo con ese nombre',
    });
  }
}

export async function createGroup(db: Db, name: string) {
  await assertGroupNameFree(db, name);
  const [created] = await db
    .insert(marketingGroup)
    .values({ name })
    .returning({ id: marketingGroup.id, name: marketingGroup.name });
  return created!;
}

export async function renameGroup(db: Db, id: string, name: string) {
  await assertGroupNameFree(db, name, id);
  const updated = await db
    .update(marketingGroup)
    .set({ name })
    .where(eq(marketingGroup.id, id))
    .returning({ id: marketingGroup.id });
  if (updated.length === 0) throw notFound('Ese grupo ya no existe');
}

export async function deleteGroup(db: Db, id: string) {
  await db.delete(marketingGroup).where(eq(marketingGroup.id, id));
}

/**
 * Guarda las etapas en el orden recibido. Una etapa que no viene ni en
 * `stages` ni en `deleted` (la creó otra persona mientras tanto) queda al final.
 */
export function saveStages(
  db: Db,
  { stages, deleted }: SaveStagesInput,
  authorId: string,
) {
  return db.transaction(async (tx) => {
    const current = await tx
      .select({ id: marketingStage.id, name: marketingStage.name })
      .from(marketingStage)
      .orderBy(asc(marketingStage.position), asc(marketingStage.createdAt))
      .for('update');
    const currentIds = new Set(current.map((stage) => stage.id));
    const deletedIds = new Set(deleted.map((item) => item.id));
    const keptIds = stages.flatMap((stage) => (stage.id ? [stage.id] : []));

    if (
      new Set(keptIds).size !== keptIds.length ||
      keptIds.some((id) => deletedIds.has(id)) ||
      deleted.some((item) => !keptIds.includes(item.moveToStageId))
    ) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Los contactos tienen que pasar a una etapa que quede',
      });
    }
    if (keptIds.some((id) => !currentIds.has(id))) {
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Otra persona cambió las etapas. Actualizá la página.',
      });
    }

    for (const [position, { id, name, color }] of stages.entries()) {
      if (id) {
        await tx
          .update(marketingStage)
          .set({ name, color, position })
          .where(eq(marketingStage.id, id));
      } else {
        await tx.insert(marketingStage).values({ name, color, position });
      }
    }

    const others = current.filter(
      (stage) => !keptIds.includes(stage.id) && !deletedIds.has(stage.id),
    );
    for (const [index, { id }] of others.entries()) {
      await tx
        .update(marketingStage)
        .set({ position: stages.length + index })
        .where(eq(marketingStage.id, id));
    }

    for (const { id, moveToStageId } of deleted) {
      const target = stages.find((stage) => stage.id === moveToStageId)!;
      await moveInTransaction(
        tx,
        sql`contact."stageId" = ${id}::uuid`,
        { id: moveToStageId, name: target.name },
        authorId,
      );
    }
    if (deletedIds.size > 0) {
      await tx
        .delete(marketingStage)
        .where(inArray(marketingStage.id, [...deletedIds]));
    }
  });
}

/** El mensaje propio de cada usuario; vacío si no tiene. */
export async function getWhatsappMessage(db: Db, userId: string) {
  const [row] = await db
    .select({ message: marketingWhatsappMessage.message })
    .from(marketingWhatsappMessage)
    .where(eq(marketingWhatsappMessage.userId, userId));
  return row?.message ?? '';
}

export async function saveWhatsappMessage(
  db: Db,
  userId: string,
  message: string,
) {
  await db
    .insert(marketingWhatsappMessage)
    .values({ userId, message })
    .onConflictDoUpdate({
      target: marketingWhatsappMessage.userId,
      set: { message },
    });
  return message;
}
