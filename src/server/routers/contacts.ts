import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import {
  CONTACT_CUSTOM_ID_MAX_LENGTH,
  CONTACT_CUSTOM_ID_PATTERN,
  CONTACT_NOTE_MAX_LENGTH,
  MAX_CONTACT_SYNC,
} from '@/lib/contacts/contact-scan';
import { logger } from '@/server/observability/logger';
import {
  contactScanEvents,
  deleteContact,
  hasContactsAccess,
  listContacts,
  recordContactScan,
  updateContactCustomId,
  updateContactNote,
  type ContactScanRecord,
} from '@/server/services/organizerContacts';
import { permissionProcedure, router } from '@/server/trpc';

export const CONTACTS_ACCESS_DENIED_MESSAGE =
  'No tenés eventos con agendar contactos.';

/**
 * "Agendar contactos" (ferias y exposiciones). Además del permiso, el usuario
 * tiene que organizar algún evento con la opción prendida (o tener contactos
 * de antes). Cada organizador ve y toca sólo los suyos.
 */
const contactsProcedure = permissionProcedure('organizer:contacts').use(
  async ({ ctx, next }) => {
    if (!(await hasContactsAccess(ctx.db, ctx.session.user.id))) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: CONTACTS_ACCESS_DENIED_MESSAGE,
      });
    }
    return next();
  },
);

const noteSchema = z.string().max(CONTACT_NOTE_MAX_LENGTH).nullable();

const customIdSchema = z
  .string()
  .trim()
  .max(CONTACT_CUSTOM_ID_MAX_LENGTH, {
    error: `El ID no puede superar los ${CONTACT_CUSTOM_ID_MAX_LENGTH} caracteres`,
  })
  .regex(CONTACT_CUSTOM_ID_PATTERN, { error: 'El ID sólo puede tener números' })
  .transform((value) => value || null);

const scanSchema = z.object({
  /** Lo genera el celular: una subida repetida no duplica el contacto. */
  clientScanId: z.uuid(),
  // Un ticket o un QR de contacto (vCard/MeCard), que es más largo.
  code: z.string().max(4000),
  /** Hora del escaneo en el celular (ms epoch). */
  at: z.number(),
  note: noteSchema.optional(),
});

/** Resultado con los datos del contacto, para la tarjeta del escáner. */
async function withContacts(
  ctx: { db: Parameters<typeof listContacts>[0] },
  organizerId: string,
  records: ContactScanRecord[],
) {
  const ids = records
    .map((record) => record.contactId)
    .filter((id): id is string => !!id);
  const contacts = await listContacts(ctx.db, organizerId, ids);
  const byId = new Map(contacts.map((contact) => [contact.id, contact]));
  return records.map((record) => ({
    clientScanId: record.clientScanId,
    outcome: record.outcome,
    contact: record.contactId ? (byId.get(record.contactId) ?? null) : null,
  }));
}

export const contactsRouter = router({
  /** Si mostrar "Contactos" en el menú (no tira 403: lo pide el layout). */
  enabled: permissionProcedure('organizer:contacts').query(({ ctx }) =>
    hasContactsAccess(ctx.db, ctx.session.user.id),
  ),

  /** Eventos que toma el escáner ahora: suyos, con la opción y pasando. */
  scannerEvents: contactsProcedure.query(({ ctx }) =>
    contactScanEvents(ctx.db, ctx.session.user.id, Date.now()),
  ),

  scan: contactsProcedure.input(scanSchema).mutation(async ({ ctx, input }) => {
    const organizerId = ctx.session.user.id;
    const record = await recordContactScan(ctx.db, {
      organizerId,
      code: input.code,
      clientScanId: input.clientScanId,
      at: input.at,
      note: input.note ?? null,
    });
    logger.info('Contact scan', {
      operation: 'contact_scan',
      outcome: record.outcome,
    });
    const [result] = await withContacts(ctx, organizerId, [record]);
    return result!;
  }),

  /** Escaneos que quedaron en el celular sin señal. */
  sync: contactsProcedure
    .input(
      z.object({
        scans: z.array(scanSchema).min(1).max(MAX_CONTACT_SYNC),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const organizerId = ctx.session.user.id;
      const records: ContactScanRecord[] = [];
      // En orden: dos escaneos del mismo ticket con nota suman las dos notas.
      for (const scan of input.scans) {
        records.push(
          await recordContactScan(ctx.db, {
            organizerId,
            code: scan.code,
            clientScanId: scan.clientScanId,
            at: scan.at,
            note: scan.note ?? null,
          }),
        );
      }
      logger.info('Contact sync', {
        operation: 'contact_sync',
        count: records.length,
      });
      return withContacts(ctx, organizerId, records);
    }),

  list: contactsProcedure.query(({ ctx }) =>
    listContacts(ctx.db, ctx.session.user.id),
  ),

  updateNote: contactsProcedure
    .input(z.object({ id: z.uuid(), note: noteSchema }))
    .mutation(async ({ ctx, input }) => {
      const updated = await updateContactNote(
        ctx.db,
        ctx.session.user.id,
        input.id,
        input.note,
      );
      if (!updated) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'No encontramos ese contacto.',
        });
      }
      return { ok: true };
    }),

  /** ID personalizable del contacto (vacío lo borra). */
  updateCustomId: contactsProcedure
    .input(z.object({ id: z.uuid(), customId: customIdSchema }))
    .mutation(async ({ ctx, input }) => {
      const result = await updateContactCustomId(
        ctx.db,
        ctx.session.user.id,
        input.id,
        input.customId,
      );
      if (result === 'not-found') {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'No encontramos ese contacto.',
        });
      }
      if (result === 'taken') {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Ya tenés otro contacto con ese ID.',
        });
      }
      return { customId: input.customId };
    }),

  /** Saca el contacto de su lista. No toca el ticket ni los de otros organizadores. */
  delete: contactsProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const deleted = await deleteContact(
        ctx.db,
        ctx.session.user.id,
        input.id,
      );
      if (!deleted) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'No encontramos ese contacto.',
        });
      }
      logger.info('Contact deleted', { operation: 'contact_delete' });
      return { ok: true };
    }),
});
