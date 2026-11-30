import { z } from 'zod';

import { inviteCondition } from '@/drizzle/schema';
import { isSupportedEventVideoUrl } from '@/lib/event-video-url';

export const eventQuestionSchema = z.object({
  id: z.uuid().optional(),
  text: z.string().min(1, { error: 'La pregunta es requerida' }),
  isRequired: z.boolean().default(false),
});

export const eventQuestionsSchema = z.array(eventQuestionSchema).default([]);

export type EventQuestionSchema = z.infer<typeof eventQuestionSchema>;

export const eventSchema = z.object({
  id: z.uuid({
    error: 'El id debe ser UUID',
  }),
  slug: z.string(),
  name: z.string().min(1, { error: 'El nombre es requerido' }),
  description: z.string().min(1, { error: 'La descripción es requerida' }),
  coverImageUrl: z.url({
    error: 'La imagen de portada es requerida',
  }),
  videoUrl: z
    .union([
      z.null(),
      z.literal(''),
      z.url({
        error: 'La URL del video no es válida',
      }),
    ])
    .transform((value) => (value === '' ? null : value))
    .refine((value) => value === null || isSupportedEventVideoUrl(value), {
      error: 'Solo se admiten videos de YouTube',
    }),

  startingDate: z.date().nullable(),
  endingDate: z.date().nullable(),

  minAge: z
    .number()
    .min(1, {
      error: 'La edad mínima debe ser mayor a 0',
    })
    .nullable(),
  isActive: z.boolean().default(false),

  locationId: z
    .union([
      z.null(),
      z.literal(''),
      z.uuid({
        error: 'La ubicación no es válida',
      }),
    ])
    .transform((value) => (value === '' ? null : value)),
  categoryId: z
    .union([
      z.null(),
      z.literal(''),
      z.uuid({
        error: 'La categoría no es válida',
      }),
    ])
    .transform((value) => (value === '' ? null : value)),
  authorizedUsers: z
    .object({
      id: z.uuid(),
      name: z.string(),
    })
    .array(),
  inviteCondition: z.enum(inviteCondition.enumValues, {
    error: 'La condición de invitación es requerida',
  }),
  extraTicketData: z.boolean(),
  serviceFee: z.number().min(0).nullable(),
  emailNotification: z
    .union([
      z.null(),
      z.literal(''),
      z.email({
        error: 'El email no es válido',
      }),
    ])
    .transform((v) => (v === '' ? null : v)),
  ticketSlugVisibleInPdf: z.boolean(),
  hasSimpleInvitation: z.boolean(),
  allowContactScan: z.boolean().default(false),
  descriptionTitleVisible: z.boolean(),
});

export const createEventSchema = eventSchema.omit({
  id: true,
  slug: true,
});

export type EventSchema = z.infer<typeof eventSchema>;
export type CreateEventSchema = z.infer<typeof createEventSchema>;
