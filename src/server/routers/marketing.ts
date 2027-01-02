import { z } from 'zod';

import { logger } from '@/server/observability/logger';
import {
  addContactsSchema,
  addNoteSchema,
  archivedInputSchema,
  assignContactsSchema,
  boardInputSchema,
  contactIdsInputSchema,
  groupNameSchema,
  moveContactsSchema,
  saveStagesSchema,
  setContactsGroupSchema,
  stageContactIdsSchema,
  whatsappMessageSchema,
} from '@/server/schemas/marketing';
import {
  addContacts,
  addNote,
  archiveContacts,
  assignContacts,
  createGroup,
  deleteGroup,
  deleteNote,
  getArchived,
  getBoard,
  getContact,
  getStageContactIds,
  getWhatsappMessage,
  listGroups,
  listMembers,
  listStages,
  moveContacts,
  removeContacts,
  renameGroup,
  restoreContacts,
  saveStages,
  saveWhatsappMessage,
  setContactsGroup,
} from '@/server/services/marketingBoard';
import { permissionProcedure, router } from '@/server/trpc';

const readProcedure = permissionProcedure('marketing:read');
const updateProcedure = permissionProcedure('marketing:update');

/** Mesa de Trabajo: un tablero por productora, compartido. */
export const marketingRouter = router({
  board: readProcedure
    .input(boardInputSchema)
    .query(({ ctx, input }) => getBoard(ctx.db, input, ctx.session.user.id)),

  /** Etapas, grupos y equipo, para el modal de "Enviar a la mesa". */
  options: readProcedure.query(async ({ ctx }) => {
    const [stages, groups, members] = await Promise.all([
      listStages(ctx.db),
      listGroups(ctx.db),
      listMembers(ctx.db, ctx.session.user.id),
    ]);
    return { stages, groups, members };
  }),

  stageContactIds: updateProcedure
    .input(stageContactIdsSchema)
    .query(({ ctx, input }) => getStageContactIds(ctx.db, input)),

  /** Archivados, del más nuevo al más viejo y de a tandas. */
  archived: readProcedure
    .input(archivedInputSchema)
    .query(({ ctx, input }) => getArchived(ctx.db, input)),

  /** null si alguien lo quitó del tablero. */
  contact: readProcedure
    .input(z.uuid())
    .query(({ ctx, input }) => getContact(ctx.db, input, ctx.session.user.id)),

  addContacts: permissionProcedure('marketing:update', 'database:read')
    .input(addContactsSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const result = await addContacts(ctx.db, {
        ...input,
        authorId: userId,
        onlyInvitedById: ctx.can('database:read_all') ? null : userId,
      });
      logger.info('Marketing contacts added', {
        operation: 'marketing_add_contacts',
        count: result.added,
      });
      return result;
    }),

  move: updateProcedure
    .input(moveContactsSchema)
    .mutation(async ({ ctx, input }) => ({
      moved: await moveContacts(ctx.db, {
        ...input,
        authorId: ctx.session.user.id,
      }),
    })),

  assign: updateProcedure
    .input(assignContactsSchema)
    .mutation(async ({ ctx, input }) => ({
      assigned: await assignContacts(ctx.db, {
        ...input,
        authorId: ctx.session.user.id,
      }),
    })),

  archive: updateProcedure
    .input(contactIdsInputSchema)
    .mutation(async ({ ctx, input }) => ({
      archived: await archiveContacts(ctx.db, {
        ...input,
        authorId: ctx.session.user.id,
      }),
    })),

  restore: updateProcedure
    .input(contactIdsInputSchema)
    .mutation(async ({ ctx, input }) => ({
      restored: await restoreContacts(ctx.db, {
        ...input,
        authorId: ctx.session.user.id,
      }),
    })),

  remove: updateProcedure
    .input(contactIdsInputSchema)
    .mutation(async ({ ctx, input }) => {
      const removed = await removeContacts(ctx.db, input.ids);
      logger.info('Marketing contacts removed', {
        operation: 'marketing_remove_contacts',
        count: removed,
      });
      return { removed };
    }),

  setGroup: updateProcedure
    .input(setContactsGroupSchema)
    .mutation(({ ctx, input }) => setContactsGroup(ctx.db, input)),

  addNote: updateProcedure
    .input(addNoteSchema)
    .mutation(({ ctx, input }) =>
      addNote(ctx.db, { ...input, authorId: ctx.session.user.id }),
    ),

  deleteNote: updateProcedure
    .input(z.uuid())
    .mutation(({ ctx, input }) =>
      deleteNote(ctx.db, input, ctx.session.user.id),
    ),

  createGroup: updateProcedure
    .input(groupNameSchema)
    .mutation(({ ctx, input }) => createGroup(ctx.db, input)),

  renameGroup: updateProcedure
    .input(z.object({ id: z.uuid(), name: groupNameSchema }))
    .mutation(({ ctx, input }) => renameGroup(ctx.db, input.id, input.name)),

  deleteGroup: updateProcedure
    .input(z.uuid())
    .mutation(({ ctx, input }) => deleteGroup(ctx.db, input)),

  /** Personal: cada uno lee y edita sólo el suyo, así que alcanza con ver. */
  whatsappMessage: readProcedure.query(({ ctx }) =>
    getWhatsappMessage(ctx.db, ctx.session.user.id),
  ),

  saveWhatsappMessage: readProcedure
    .input(whatsappMessageSchema)
    .mutation(({ ctx, input }) =>
      saveWhatsappMessage(ctx.db, ctx.session.user.id, input),
    ),

  saveStages: permissionProcedure('marketing:configure')
    .input(saveStagesSchema)
    .mutation(({ ctx, input }) =>
      saveStages(ctx.db, input, ctx.session.user.id),
    ),
});
