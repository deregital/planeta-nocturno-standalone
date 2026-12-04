import z from 'zod';

/**
 * Entrada en PDF personalizada de un evento (`event.ticketPdfTemplate`).
 *
 * El fondo es un PDF de una página (el diseño del cliente, con una caja vacía)
 * guardado en S3. Adentro de la caja se dibujan los rótulos con nombre, DNI y
 * tipo de entrada a la izquierda y el QR a la derecha. Se carga con
 * `scripts/set-event-ticket-pdf.ts`.
 *
 * Medidas en mm desde la esquina de arriba a la izquierda (como pdfme). La
 * entrada de siempre mide 882 × 1919 pt (311,15 × 676,98 mm).
 */
export const ticketPdfTemplateSchema = z
  .object({
    version: z.literal(1),
    /** Clave del fondo en el bucket de S3. */
    backgroundKey: z.string().min(1),
    box: z.object({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive(),
    }),
    labels: z
      .object({
        fullName: z.string().max(60),
        dni: z.string().max(60),
        ticketType: z.string().max(60),
      })
      .partial()
      .optional(),
    textColor: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
  })
  .strict();

export type TicketPdfTemplate = z.infer<typeof ticketPdfTemplateSchema>;

export const DEFAULT_TICKET_PDF_LABELS = {
  fullName: 'Nombre y apellido',
  dni: 'DNI',
  ticketType: 'Tipo de entrada',
} as const;
