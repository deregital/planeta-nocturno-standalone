import { logger } from '@/server/observability/logger';
import {
  buildTicketsEmail,
  type TicketsMail,
  type TicketsMailEvent,
  type TicketsMailTicket,
} from '@/server/emails/tickets-email';
import { type EmailInstance } from '@/server/emails/theme';
import { sendRenderedMail } from '@/server/services/mail';
import { retryWithBackoff } from '@/server/utils/retry';

/** Manda el mail de tickets con los PDF adjuntos. Reintenta y tira error si no sale. */
export async function sendTicketsMail(
  instance: EmailInstance,
  {
    to,
    subject,
    mail,
    pdfs,
  }: {
    to: string;
    subject: string;
    mail: TicketsMail;
    pdfs: (Blob | Buffer)[];
  },
) {
  const { html, text, images } = await buildTicketsEmail(instance, mail);
  const pdfBuffers = await Promise.all(
    pdfs.map(async (pdf) =>
      Buffer.isBuffer(pdf) ? pdf : Buffer.from(await pdf.arrayBuffer()),
    ),
  );

  const result = await retryWithBackoff(
    async () =>
      await sendRenderedMail(instance, {
        to,
        subject,
        html,
        text,
        attachments: [
          ...pdfBuffers.map((content) => ({
            content,
            filename: `${instance.name}-${mail.event.name}.pdf`,
            contentType: 'application/pdf',
          })),
          ...images,
        ],
      }),
    3,
    2000,
  );

  if (result.error) {
    throw new Error(`Error al enviar el mail: ${JSON.stringify(result.error)}`);
  }
  return result.data;
}

/**
 * Ticket de organizador. Sale dentro de la transacción que guarda el evento: si el
 * mail falla se registra y sigue, como antes, para no deshacer los cambios.
 */
export async function sendOrganizerTicketMail(
  instance: EmailInstance,
  {
    to,
    recipientName,
    event,
    ticket,
    pdf,
  }: {
    to: string;
    recipientName: string;
    event: TicketsMailEvent;
    ticket: TicketsMailTicket;
    pdf: Blob;
  },
) {
  try {
    await sendTicketsMail(instance, {
      to,
      subject: `Ticket de ${event.name}`,
      mail: { recipientName, event, tickets: [ticket] },
      pdfs: [pdf],
    });
  } catch (error) {
    logger.error('Unable to send organizer ticket email', {
      ticketId: ticket.id,
      error,
    });
  }
}

/** Un ticket con su PDF, como lo devuelve `generateTicketGroupPdfs`. */
export type TicketWithPdf = {
  event: TicketsMailEvent;
  ticket: {
    id: string;
    fullName: string;
    mail: string;
    ticketType: { name: string };
  };
  pdf: { blob: Blob };
};

/**
 * Manda los tickets de un grupo. Con `to`, todos en un solo mail a esa dirección;
 * si no, un mail por dirección con los tickets de esa persona.
 */
export async function sendTicketGroupMails(
  instance: EmailInstance,
  items: TicketWithPdf[],
  { subject, to }: { subject: string; to?: string },
) {
  if (items.length === 0) return;

  const byRecipient = new Map<string, TicketWithPdf[]>();
  for (const item of items) {
    const address = to ?? item.ticket.mail;
    byRecipient.set(address, [...(byRecipient.get(address) ?? []), item]);
  }

  // De a uno para no chocar con el límite de envíos.
  for (const [address, own] of byRecipient) {
    await sendTicketsMail(instance, {
      to: address,
      subject,
      mail: {
        recipientName: own[0].ticket.fullName,
        event: own[0].event,
        tickets: own.map((item) => ({
          id: item.ticket.id,
          typeName: item.ticket.ticketType.name,
        })),
      },
      pdfs: own.map((item) => item.pdf.blob),
    });
  }
}
