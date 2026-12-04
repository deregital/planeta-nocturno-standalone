import z from 'zod';

import { ticketTypeCategory } from '@/drizzle/schema';

export const ticketTypeSchema = z.object({
  id: z.uuid({ error: 'El id debe ser un UUID válido' }),
  name: z.string().min(1, { error: 'El nombre es requerido' }),
  description: z.string().min(1, { error: 'La descripción es requerida' }),
  price: z.number().min(0, { error: 'El precio debe ser positivo' }).nullable(),
  maxPerPurchase: z
    .number()
    .min(1, { error: 'Debe ser al menos 1 por compra' }),
  maxAvailable: z.number().min(1, { error: 'Debe ser al menos 1 disponible' }),
  maxSellDate: z.coerce
    .date({ error: 'La fecha de venta máxima no es válida' })
    .nullable(),
  category: z.enum(ticketTypeCategory.enumValues, {
    error: 'La categoría es requerida',
  }),
  startingDate: z.coerce
    .date({ error: 'La fecha de inicio no es válida' })
    .nullable(),
  scanLimit: z.coerce
    .date({ error: 'La fecha de escaneo no es válida' })
    .nullable(),
  allowMultipleScans: z.boolean().default(false),
  visibleInWeb: z.boolean(),
  lowStockThreshold: z
    .number()
    .min(0, {
      error:
        'La cantidad de tickets para mostrar baja disponibilidad debe ser mayor o igual a 0',
    })
    .nullable(),
  imageUrl: z
    .union([
      z.null(),
      z.url({
        error: 'La URL de la imagen no es válida',
      }),
    ])
    .optional()
    .transform((val) => val ?? null),
  organizers: z
    .array(z.uuid())
    .nullable()
    .optional()
    .transform((val) => val ?? null), // Convierte undefined a null
  slug: z.string().optional(), // opcional en input, se genera automáticamente
  // Sólo al editar: el server baja el cupo a lo vendido al guardar, así no hay
  // que cargar a mano la cantidad exacta para cerrar la venta.
  soldOut: z.boolean().optional(),
});

export const createTicketTypeSchema = ticketTypeSchema;

export type CreateTicketTypeSchema = z.infer<typeof createTicketTypeSchema>;
export type TicketTypeSchema = z.infer<typeof ticketTypeSchema>;
