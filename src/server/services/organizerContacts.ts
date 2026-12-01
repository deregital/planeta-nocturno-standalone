import 'server-only';

import { createHash, randomBytes } from 'node:crypto';

import { and, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { type Db } from '@/drizzle';

import {
  contactShare,
  emittedTicket,
  event as eventTable,
  eventXorganizer,
  organizerContact,
  user,
} from '@/drizzle/schema';
import {
  CONTACT_SHARE_PREFIX,
  CONTACT_SHARE_TTL_MS,
  contactScanTime,
  type ContactScanOutcome,
  isContactScanWindowOpen,
  mergeNote,
  normalizeNote,
  parseContactShareCode,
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
  /** El contacto para la tarjeta; null si no hubo o si llegaron varios. */
  contactId: string | null;
  /** QR para compartir: cuántos contactos y quién los compartió. */
  shared?: { count: number; sharedBy: string | null } | null;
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

  if (input.code.startsWith(CONTACT_SHARE_PREFIX)) {
    const token = parseContactShareCode(input.code);
    return token
      ? importContactShare(db, input, token, now)
      : result('invalid');
  }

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
 * Id de cada contacto que crea un escaneo de un QR compartido (uno por
 * ticket). Sale del `clientScanId` del escaneo: si la subida se repite, son
 * los mismos ids y el servidor reconoce lo que ya creó.
 */
function sharedRowScanId(clientScanId: string, ticketId: string) {
  const hex = createHash('sha256')
    .update(`pn-contact-share:${clientScanId}:${ticketId}`)
    .digest('hex');
  // Formato uuid (versión 5, variante RFC 4122) para la columna uuid.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Contactos propios que existen (con su ticket fuera de la papelera). */
async function ownContacts(db: Db, organizerId: string, contactIds: string[]) {
  if (contactIds.length === 0) return [];
  return db
    .select({
      id: organizerContact.id,
      emittedTicketId: organizerContact.emittedTicketId,
      eventId: organizerContact.eventId,
    })
    .from(organizerContact)
    .where(
      and(
        eq(organizerContact.organizerId, organizerId),
        inArray(organizerContact.id, contactIds),
      ),
    );
}

/** Arma el QR para compartir contactos propios con otro organizador. */
export async function createContactShare(
  db: Db,
  organizerId: string,
  contactIds: string[],
  now = Date.now(),
) {
  const contacts = await ownContacts(db, organizerId, [...new Set(contactIds)]);
  if (contacts.length === 0) return null;
  const token = randomBytes(18).toString('base64url');
  const expiresAt = new Date(now + CONTACT_SHARE_TTL_MS).toISOString();
  await db.insert(contactShare).values({
    token,
    organizerId,
    contactIds: contacts.map((contact) => contact.id),
    expiresAt,
  });
  return {
    code: `${CONTACT_SHARE_PREFIX}${token}`,
    expiresAt,
    count: contacts.length,
  };
}

/**
 * Agenda los contactos de un QR para compartir. Sólo los de eventos que el
 * que escanea también organiza, con la opción prendida. La nota no viaja: es
 * de quien la escribió. Vale la hora del escaneo (uno hecho sin señal antes
 * de que venza el QR sirve aunque suba después).
 */
async function importContactShare(
  db: Db,
  input: ContactScanInput,
  token: string,
  now: number,
): Promise<ContactScanRecord> {
  const { organizerId, clientScanId } = input;
  const result = (
    outcome: ContactScanOutcome,
    contactId: string | null = null,
    shared: ContactScanRecord['shared'] = null,
  ): ContactScanRecord => ({ clientScanId, outcome, contactId, shared });

  const [share] = await db
    .select({
      organizerId: contactShare.organizerId,
      contactIds: contactShare.contactIds,
      expiresAt: contactShare.expiresAt,
      sharedBy: user.fullName,
    })
    .from(contactShare)
    .leftJoin(user, eq(user.id, contactShare.organizerId))
    .where(eq(contactShare.token, token))
    .limit(1);
  // De otra productora o inventado.
  if (!share) return result('invalid');

  const scannedAt = contactScanTime(input.at, now);
  const sharedBy = share.sharedBy ?? null;
  if (scannedAt >= Date.parse(share.expiresAt)) {
    return result('expired', null, { count: 0, sharedBy });
  }

  const sources = await ownContacts(db, share.organizerId, share.contactIds);
  if (sources.length === 0) return result('invalid');

  const allowedEvents = new Set(
    (
      await db
        .select({ id: eventTable.id })
        .from(eventXorganizer)
        .innerJoin(eventTable, eq(eventTable.id, eventXorganizer.eventId))
        .where(
          contactEventsWhere(
            organizerId,
            inArray(
              eventTable.id,
              sources.map((source) => source.eventId),
            ),
          ),
        )
    ).map((row) => row.id),
  );
  const allowed = sources.filter((source) => allowedEvents.has(source.eventId));
  if (allowed.length === 0) {
    return result('not-allowed', null, { count: sources.length, sharedBy });
  }

  const rowScanIds = allowed.map((source) =>
    sharedRowScanId(clientScanId, source.emittedTicketId),
  );
  await db
    .insert(organizerContact)
    .values(
      allowed.map((source, index) => ({
        emittedTicketId: source.emittedTicketId,
        eventId: source.eventId,
        organizerId,
        scannedAt: new Date(scannedAt).toISOString(),
        clientScanId: rowScanIds[index]!,
        source: 'shared',
        // Escanear el QR propio no cuenta como compartido.
        sharedByOrganizerId:
          share.organizerId === organizerId ? null : share.organizerId,
      })),
    )
    .onConflictDoNothing();

  // Lo que creó este escaneo: ahora o en una subida anterior del mismo.
  const created = await db
    .select({ id: organizerContact.id })
    .from(organizerContact)
    .where(
      and(
        eq(organizerContact.organizerId, organizerId),
        inArray(organizerContact.clientScanId, rowScanIds),
      ),
    );

  if (created.length > 0) {
    return result(
      'created',
      created.length === 1 && allowed.length === 1 ? created[0]!.id : null,
      { count: created.length, sharedBy },
    );
  }

  let existingId: string | null = null;
  if (allowed.length === 1) {
    const [existing] = await db
      .select({ id: organizerContact.id })
      .from(organizerContact)
      .where(
        and(
          eq(organizerContact.organizerId, organizerId),
          eq(organizerContact.emittedTicketId, allowed[0]!.emittedTicketId),
        ),
      )
      .limit(1);
    existingId = existing?.id ?? null;
  }
  return result('existing', existingId, { count: allowed.length, sharedBy });
}

/** Contactos del organizador, el más nuevo primero. Sin DNI ni fecha de nacimiento. */
export async function listContacts(
  db: Db,
  organizerId: string,
  ids?: string[],
) {
  if (ids && ids.length === 0) return [];
  const sharer = alias(user, 'sharer');
  const rows = await db
    .select({
      id: organizerContact.id,
      eventId: organizerContact.eventId,
      eventName: eventTable.name,
      fullName: emittedTicket.fullName,
      mail: emittedTicket.mail,
      phoneNumber: emittedTicket.phoneNumber,
      instagram: emittedTicket.instagram,
      birthDate: emittedTicket.birthDate,
      scannedAt: organizerContact.scannedAt,
      note: organizerContact.note,
      noteUpdatedAt: organizerContact.noteUpdatedAt,
      source: organizerContact.source,
      sharedByName: sharer.fullName,
    })
    .from(organizerContact)
    .innerJoin(
      emittedTicket,
      eq(emittedTicket.id, organizerContact.emittedTicketId),
    )
    .innerJoin(eventTable, eq(eventTable.id, organizerContact.eventId))
    .leftJoin(sharer, eq(sharer.id, organizerContact.sharedByOrganizerId))
    .where(
      and(
        eq(organizerContact.organizerId, organizerId),
        ids ? inArray(organizerContact.id, ids) : undefined,
      ),
    )
    .orderBy(desc(organizerContact.scannedAt))
    .limit(MAX_LISTED_CONTACTS);

  return rows.map(({ birthDate, ...row }) => {
    const age = ageFromBirthDate(birthDate);
    return { ...row, age: age === '-' ? null : Number(age) };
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
