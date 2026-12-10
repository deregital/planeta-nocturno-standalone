import 'server-only';

import { and, desc, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';

import { type Db } from '@/drizzle';

import {
  emittedTicket,
  event as eventTable,
  eventXorganizer,
  organizerContact,
} from '@/drizzle/schema';
import {
  contactCardKeys,
  parseContactCard,
  type ScannedContactCard,
} from '@/lib/contacts/contact-card-qr';
import {
  contactScanTime,
  type ContactScanOutcome,
  isContactScanWindowOpen,
  mergeNote,
  normalizeNote,
} from '@/lib/contacts/contact-scan';
import { ageFromBirthDate } from '@/lib/date-only';
import { isTicketId } from '@/lib/scan/protocol';
import { decryptString } from '@/server/utils/utils';

/** Tope de la lista: un organizador agenda a mano, uno por uno. */
const MAX_LISTED_CONTACTS = 5000;

/** Eventos no borrados donde el usuario es organizador y la opción está prendida. */
function contactEventsWhere(userId: string, extra?: SQL) {
  return and(
    eq(eventXorganizer.organizerId, userId),
    eq(eventTable.allowContactScan, true),
    eq(eventTable.isDeleted, false),
    extra,
  );
}

/**
 * Ve "Contactos" quien organiza algún evento con la opción prendida, o ya
 * agendó a alguien: si después apagan la opción, no pierde su lista.
 */
export async function hasContactsAccess(db: Db, userId: string) {
  const [withOption, withContacts] = await Promise.all([
    db
      .select({ id: eventTable.id })
      .from(eventXorganizer)
      .innerJoin(eventTable, eq(eventTable.id, eventXorganizer.eventId))
      .where(contactEventsWhere(userId))
      .limit(1),
    db
      .select({ id: organizerContact.id })
      .from(organizerContact)
      .where(eq(organizerContact.organizerId, userId))
      .limit(1),
  ]);
  return withOption.length > 0 || withContacts.length > 0;
}

/** Los eventos que toma el escáner a esa hora: suyos, con la opción y pasando. */
export async function contactScanEvents(db: Db, userId: string, at: number) {
  const events = await db
    .select({
      id: eventTable.id,
      name: eventTable.name,
      startingDate: eventTable.startingDate,
      endingDate: eventTable.endingDate,
    })
    .from(eventXorganizer)
    .innerJoin(eventTable, eq(eventTable.id, eventXorganizer.eventId))
    .where(contactEventsWhere(userId));
  return events
    .filter((event) => isContactScanWindowOpen(event, at))
    .sort(
      (a, b) =>
        (a.startingDate ? Date.parse(a.startingDate) : 0) -
        (b.startingDate ? Date.parse(b.startingDate) : 0),
    )
    .map(({ id, name }) => ({ id, name }));
}

function readTicketId(code: string): string | null {
  try {
    const decrypted = decryptString(code);
    return isTicketId(decrypted) ? decrypted.toLowerCase() : null;
  } catch {
    return null;
  }
}

export type ContactScanInput = {
  organizerId: string;
  code: string;
  clientScanId: string;
  /** Hora del escaneo en el celular (ms epoch). */
  at: number;
  note: string | null;
};

export type ContactScanRecord = {
  clientScanId: string;
  outcome: ContactScanOutcome;
  contactId: string | null;
};

/**
 * Agenda el ticket como contacto del organizador. No registra el ingreso: no
 * toca `emittedTicket.scanned` ni `emittedTicketScan`.
 *
 * Idempotente por `clientScanId`: una subida repetida (respuesta perdida, o la
 * cola offline que reintenta) devuelve el mismo resultado sin duplicar.
 */
export async function recordContactScan(
  db: Db,
  input: ContactScanInput,
  now = Date.now(),
): Promise<ContactScanRecord> {
  const { organizerId, clientScanId } = input;
  const result = (
    outcome: ContactScanOutcome,
    contactId: string | null = null,
  ): ContactScanRecord => ({ clientScanId, outcome, contactId });

  const [replay] = await db
    .select({
      id: organizerContact.id,
      organizerId: organizerContact.organizerId,
    })
    .from(organizerContact)
    .where(eq(organizerContact.clientScanId, clientScanId))
    .limit(1);
  if (replay) {
    return replay.organizerId === organizerId
      ? result('created', replay.id)
      : result('invalid');
  }

  // QR de contacto (vCard o MeCard): no hace falta ticket ni evento activo.
  const card = parseContactCard(input.code);
  if (card) return recordCardContact(db, input, card, now);

  const ticketId = readTicketId(input.code);
  if (!ticketId) return result('invalid');

  const [ticket] = await db
    .select({ id: emittedTicket.id, eventId: emittedTicket.eventId })
    .from(emittedTicket)
    .where(eq(emittedTicket.id, ticketId))
    .limit(1);
  // En la papelera o de otra productora: para el organizador es un QR que no sirve.
  if (!ticket) return result('invalid');

  const scannedAt = contactScanTime(input.at, now);
  const [allowed] = await db
    .select({
      startingDate: eventTable.startingDate,
      endingDate: eventTable.endingDate,
    })
    .from(eventXorganizer)
    .innerJoin(eventTable, eq(eventTable.id, eventXorganizer.eventId))
    .where(contactEventsWhere(organizerId, eq(eventTable.id, ticket.eventId)))
    .limit(1);
  // La ventana se mira a la hora del escaneo: uno hecho sin señal durante la
  // feria vale aunque suba al otro día.
  if (!allowed || !isContactScanWindowOpen(allowed, scannedAt)) {
    return result('not-allowed');
  }

  const note = normalizeNote(input.note);
  const nowIso = new Date(now).toISOString();
  const inserted = await db
    .insert(organizerContact)
    .values({
      emittedTicketId: ticket.id,
      eventId: ticket.eventId,
      organizerId,
      scannedAt: new Date(scannedAt).toISOString(),
      note,
      noteUpdatedAt: note ? nowIso : null,
      clientScanId,
    })
    .onConflictDoNothing()
    .returning({ id: organizerContact.id });
  if (inserted.length > 0) return result('created', inserted[0].id);

  const [existing] = await db
    .select({
      id: organizerContact.id,
      note: organizerContact.note,
      clientScanId: organizerContact.clientScanId,
    })
    .from(organizerContact)
    .where(
      and(
        eq(organizerContact.organizerId, organizerId),
        eq(organizerContact.emittedTicketId, ticket.id),
      ),
    )
    .limit(1);
  // Chocó sólo el clientScanId (de otro organizador): no es de este celular.
  if (!existing) return result('invalid');
  // La misma subida, que llegó dos veces a la vez.
  if (existing.clientScanId === clientScanId) {
    return result('created', existing.id);
  }

  const merged = mergeNote(existing.note, note);
  if (merged !== existing.note) {
    await db
      .update(organizerContact)
      .set({ note: merged, noteUpdatedAt: nowIso, updatedAt: nowIso })
      .where(eq(organizerContact.id, existing.id));
  }
  return result('existing', existing.id);
}

/**
 * Agenda un QR de contacto. Si ya tenía a alguien con el mismo teléfono o
 * mail (de otro QR de contacto), es el mismo: suma la nota y completa los
 * datos que le faltaban, sin pisar los que tenía.
 */
async function recordCardContact(
  db: Db,
  input: ContactScanInput,
  card: ScannedContactCard,
  now: number,
): Promise<ContactScanRecord> {
  const { organizerId, clientScanId } = input;
  const keys = contactCardKeys(card);
  const note = normalizeNote(input.note);
  const nowIso = new Date(now).toISOString();

  const inserted = await db
    .insert(organizerContact)
    .values({
      organizerId,
      source: 'card',
      fullName: card.fullName,
      phoneNumber: card.phoneNumber,
      mail: card.mail,
      instagram: card.instagram,
      phoneKey: keys.phoneKey,
      mailKey: keys.mailKey,
      scannedAt: new Date(contactScanTime(input.at, now)).toISOString(),
      note,
      noteUpdatedAt: note ? nowIso : null,
      clientScanId,
    })
    .onConflictDoNothing()
    .returning({ id: organizerContact.id });
  if (inserted.length > 0) {
    return { clientScanId, outcome: 'created', contactId: inserted[0]!.id };
  }

  const matches = [
    keys.phoneKey ? eq(organizerContact.phoneKey, keys.phoneKey) : undefined,
    keys.mailKey ? eq(organizerContact.mailKey, keys.mailKey) : undefined,
  ].filter((condition): condition is SQL => !!condition);
  const [existing] = matches.length
    ? await db
        .select({
          id: organizerContact.id,
          note: organizerContact.note,
          clientScanId: organizerContact.clientScanId,
          phoneNumber: organizerContact.phoneNumber,
          mail: organizerContact.mail,
          instagram: organizerContact.instagram,
          phoneKey: organizerContact.phoneKey,
          mailKey: organizerContact.mailKey,
        })
        .from(organizerContact)
        .where(
          and(eq(organizerContact.organizerId, organizerId), or(...matches)),
        )
        .limit(1)
    : [];
  if (!existing) return { clientScanId, outcome: 'invalid', contactId: null };
  if (existing.clientScanId === clientScanId) {
    return { clientScanId, outcome: 'created', contactId: existing.id };
  }

  const merged = mergeNote(existing.note, note);
  // Completa sólo lo que faltaba; una clave nueva no puede chocar con otro
  // contacto suyo (si choca, se deja como estaba).
  const fill = {
    ...(!existing.phoneNumber && card.phoneNumber
      ? { phoneNumber: card.phoneNumber, phoneKey: keys.phoneKey }
      : {}),
    ...(!existing.mail && card.mail
      ? { mail: card.mail, mailKey: keys.mailKey }
      : {}),
    ...(!existing.instagram && card.instagram
      ? { instagram: card.instagram }
      : {}),
  };
  const noteChanged = merged !== existing.note;
  if (noteChanged || Object.keys(fill).length > 0) {
    const update = {
      ...(noteChanged ? { note: merged, noteUpdatedAt: nowIso } : {}),
      updatedAt: nowIso,
    };
    try {
      await db
        .update(organizerContact)
        .set({ ...update, ...fill })
        .where(eq(organizerContact.id, existing.id));
    } catch {
      await db
        .update(organizerContact)
        .set(update)
        .where(eq(organizerContact.id, existing.id));
    }
  }
  return { clientScanId, outcome: 'existing', contactId: existing.id };
}

/** Contactos del organizador, el más nuevo primero. Sin DNI ni fecha de nacimiento. */
export async function listContacts(
  db: Db,
  organizerId: string,
  ids?: string[],
) {
  if (ids && ids.length === 0) return [];
  const rows = await db
    .select({
      id: organizerContact.id,
      customId: organizerContact.customId,
      eventId: organizerContact.eventId,
      eventName: eventTable.name,
      source: organizerContact.source,
      // Los de un ticket, del ticket; los de un QR de contacto, los guardados.
      fullName: sql<string>`coalesce(${emittedTicket.fullName}, ${organizerContact.fullName}, '')`,
      mail: sql<
        string | null
      >`coalesce(${emittedTicket.mail}, ${organizerContact.mail})`,
      phoneNumber: sql<
        string | null
      >`coalesce(${emittedTicket.phoneNumber}, ${organizerContact.phoneNumber})`,
      instagram: sql<
        string | null
      >`coalesce(${emittedTicket.instagram}, ${organizerContact.instagram})`,
      birthDate: emittedTicket.birthDate,
      scannedAt: organizerContact.scannedAt,
      note: organizerContact.note,
      noteUpdatedAt: organizerContact.noteUpdatedAt,
    })
    .from(organizerContact)
    .leftJoin(
      emittedTicket,
      eq(emittedTicket.id, organizerContact.emittedTicketId),
    )
    .leftJoin(eventTable, eq(eventTable.id, organizerContact.eventId))
    .where(
      and(
        eq(organizerContact.organizerId, organizerId),
        ids ? inArray(organizerContact.id, ids) : undefined,
      ),
    )
    .orderBy(desc(organizerContact.scannedAt))
    .limit(MAX_LISTED_CONTACTS);

  return rows.map(({ birthDate, ...row }) => {
    const age = birthDate ? ageFromBirthDate(birthDate) : '-';
    return {
      ...row,
      source: row.source === 'card' ? ('card' as const) : ('ticket' as const),
      age: age === '-' ? null : Number(age),
    };
  });
}

export type OrganizerContactView = Awaited<
  ReturnType<typeof listContacts>
>[number];

/** Cambia la nota de un contacto propio. Devuelve false si no es suyo. */
export async function updateContactNote(
  db: Db,
  organizerId: string,
  contactId: string,
  note: string | null,
) {
  const nowIso = new Date().toISOString();
  const updated = await db
    .update(organizerContact)
    .set({
      note: normalizeNote(note),
      noteUpdatedAt: nowIso,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(organizerContact.id, contactId),
        eq(organizerContact.organizerId, organizerId),
      ),
    )
    .returning({ id: organizerContact.id });
  return updated.length > 0;
}

function isUniqueViolation(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (
      typeof current === 'object' &&
      'code' in current &&
      current.code === '23505'
    ) {
      return true;
    }
    current =
      typeof current === 'object' && 'cause' in current
        ? current.cause
        : undefined;
  }
  return false;
}

export type ContactCustomIdResult = 'updated' | 'not-found' | 'taken';

/**
 * Cambia el ID personalizable de un contacto propio (null lo borra). No se
 * repite entre los contactos del mismo organizador; otro organizador puede
 * usar el mismo.
 */
export async function updateContactCustomId(
  db: Db,
  organizerId: string,
  contactId: string,
  customId: string | null,
): Promise<ContactCustomIdResult> {
  if (customId) {
    const [taken] = await db
      .select({ id: organizerContact.id })
      .from(organizerContact)
      .where(
        and(
          eq(organizerContact.organizerId, organizerId),
          eq(organizerContact.customId, customId),
          ne(organizerContact.id, contactId),
        ),
      )
      .limit(1);
    if (taken) return 'taken';
  }
  try {
    const updated = await db
      .update(organizerContact)
      .set({ customId, updatedAt: new Date().toISOString() })
      .where(
        and(
          eq(organizerContact.id, contactId),
          eq(organizerContact.organizerId, organizerId),
        ),
      )
      .returning({ id: organizerContact.id });
    return updated.length > 0 ? 'updated' : 'not-found';
  } catch (error) {
    // Lo tomó otro contacto entre la consulta y el cambio.
    if (isUniqueViolation(error)) return 'taken';
    throw error;
  }
}

/**
 * Saca un contacto de la lista del organizador. El ticket no se toca (ni el
 * ingreso ni los contactos de otros organizadores); si lo vuelve a escanear,
 * se agenda de nuevo. Devuelve false si no es suyo.
 */
export async function deleteContact(
  db: Db,
  organizerId: string,
  contactId: string,
) {
  const deleted = await db
    .delete(organizerContact)
    .where(
      and(
        eq(organizerContact.id, contactId),
        eq(organizerContact.organizerId, organizerId),
      ),
    )
    .returning({ id: organizerContact.id });
  return deleted.length > 0;
}
