import { z } from 'zod';

import {
  CARDS_PER_STAGE,
  GROUP_NAME_MAX_LENGTH,
  MAX_CARDS_PER_STAGE,
  MAX_CONTACTS_PER_REQUEST,
  MAX_STAGES,
  NO_ASSIGNEE,
  NOTE_MAX_LENGTH,
  STAGE_COLORS,
  STAGE_NAME_MAX_LENGTH,
  WHATSAPP_MESSAGE_MAX_LENGTH,
} from '@/lib/marketing/workboard';

const noteSchema = z
  .string()
  .trim()
  .max(NOTE_MAX_LENGTH, {
    error: `La nota no puede superar los ${NOTE_MAX_LENGTH} caracteres`,
  });

const contactIdsSchema = z
  .array(z.uuid())
  .min(1, { error: 'Elegí al menos un contacto' })
  .max(MAX_CONTACTS_PER_REQUEST, {
    error: `Hasta ${MAX_CONTACTS_PER_REQUEST} contactos por vez`,
  });

export const groupNameSchema = z
  .string()
  .trim()
  .min(1, { error: 'El nombre del grupo es requerido' })
  .max(GROUP_NAME_MAX_LENGTH, {
    error: `El nombre del grupo no puede superar los ${GROUP_NAME_MAX_LENGTH} caracteres`,
  });

export const boardFilterSchema = z.object({
  search: z.string().trim().max(100).default(''),
  groupId: z.uuid().nullable().default(null),
  /** Un responsable, los que no tienen (`none`) o todos (null). */
  assignee: z
    .union([z.literal(NO_ASSIGNEE), z.uuid()])
    .nullable()
    .default(null),
});

export const boardInputSchema = boardFilterSchema.extend({
  /** Tarjetas por etapa. */
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_CARDS_PER_STAGE)
    .default(CARDS_PER_STAGE),
});

export const archivedInputSchema = boardFilterSchema.extend({
  /** El último de la tanda anterior. */
  cursor: z.object({ archivedAt: z.string().max(40), id: z.uuid() }).nullish(),
});

export const stageContactIdsSchema = boardFilterSchema.extend({
  stageId: z.uuid(),
});

export const addContactsSchema = z.object({
  dnis: z
    .array(z.string().max(100))
    .min(1, { error: 'Elegí al menos una persona' })
    .max(MAX_CONTACTS_PER_REQUEST, {
      error: `Hasta ${MAX_CONTACTS_PER_REQUEST} personas por vez`,
    }),
  /** Sin etapa, entran a la primera. */
  stageId: z.uuid().optional(),
  groupIds: z.array(z.uuid()).max(50).default([]),
  note: noteSchema.default(''),
  assigneeId: z.uuid().nullable().default(null),
});

export const moveContactsSchema = z.object({
  ids: contactIdsSchema,
  stageId: z.uuid(),
});

export const assignContactsSchema = z.object({
  ids: contactIdsSchema,
  /** null: sin responsable. */
  assigneeId: z.uuid().nullable(),
});

export const contactIdsInputSchema = z.object({ ids: contactIdsSchema });

export const setContactsGroupSchema = z.object({
  ids: contactIdsSchema,
  groupId: z.uuid(),
  assigned: z.boolean(),
});

export const addNoteSchema = z.object({
  contactId: z.uuid(),
  note: noteSchema.min(1, { error: 'Escribí la nota' }),
});

/** Vacío: sin mensaje. */
export const whatsappMessageSchema = z
  .string()
  .trim()
  .max(WHATSAPP_MESSAGE_MAX_LENGTH, {
    error: `El mensaje no puede superar los ${WHATSAPP_MESSAGE_MAX_LENGTH} caracteres`,
  });

export const saveStagesSchema = z.object({
  /** Todas las etapas que quedan, en orden. Sin id, es nueva. */
  stages: z
    .array(
      z.object({
        id: z.uuid().optional(),
        name: z
          .string()
          .trim()
          .min(1, { error: 'Todas las etapas necesitan un nombre' })
          .max(STAGE_NAME_MAX_LENGTH, {
            error: `El nombre de la etapa no puede superar los ${STAGE_NAME_MAX_LENGTH} caracteres`,
          }),
        color: z.enum(STAGE_COLORS),
      }),
    )
    .min(1, { error: 'Tiene que quedar al menos una etapa' })
    .max(MAX_STAGES, { error: `Hasta ${MAX_STAGES} etapas` }),
  /** Etapas a eliminar y a dónde van sus contactos. */
  deleted: z
    .array(z.object({ id: z.uuid(), moveToStageId: z.uuid() }))
    .max(50)
    .default([]),
});

export type BoardFilter = z.infer<typeof boardFilterSchema>;
export type SaveStagesInput = z.infer<typeof saveStagesSchema>;
