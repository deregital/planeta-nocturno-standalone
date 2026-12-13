import type { ResolvedInstance } from '@/server/instance/resolve-instance';

import { eq } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import { ticketGroup as ticketGroupSchema } from '@/drizzle/schema';
import { formatCurrency } from '@/lib/utils';
import { logger } from '@/server/observability/logger';
import { generateSaleNotificationEmail } from '@/server/emails/messages';
import { sendMailWithoutAttachments } from '@/server/services/mail';
import { retryWithBackoff } from '@/server/utils/retry';

export async function sendNotificationService(
  db: Db,
  instance: ResolvedInstance,
  {
    eventName,
    ticketGroupId,
    email,
  }: {
    eventName: string;
    ticketGroupId: string;
    email: string;
  },
) {
  const ticketGroup = await db.query.ticketGroup.findFirst({
    where: eq(ticketGroupSchema.id, ticketGroupId),
    with: {
      event: {
        with: {
          eventXorganizers: true,
        },
      },
      emittedTickets: { columns: { fullName: true }, limit: 1 },
      ticketTypePerGroups: {
        with: {
          ticketType: {
            columns: {
              name: true,
            },
          },
        },
      },
    },
  });

  // Filter eventXorganizers by invitedById after fetching
  if (ticketGroup?.event.eventXorganizers && ticketGroup.invitedById) {
    ticketGroup.event.eventXorganizers =
      ticketGroup.event.eventXorganizers.filter(
        (eo) => eo.organizerId === ticketGroup.invitedById,
      );
  }

  const saleEmail = await generateSaleNotificationEmail(instance, {
    eventName,
    ticketLines:
      ticketGroup?.ticketTypePerGroups.map(
        (ticketType) => `${ticketType.amount} × ${ticketType.ticketType.name}`,
      ) ?? [],
    total: formatCurrency(Number(ticketGroup?.totalAmount ?? 0)),
    buyerName: ticketGroup?.emittedTickets[0]?.fullName ?? null,
    salesUrl: ticketGroup
      ? `${instance.publicUrl}/admin/event/${ticketGroup.event.slug}#purchases`
      : null,
  });

  const result = await retryWithBackoff(
    async () =>
      await sendMailWithoutAttachments(instance, {
        to: email,
        subject: `Ticket vendido - ${eventName}`,
        ...saleEmail,
      }),
    3, // intentos máximos
    2000, // segundos de delay
  );

  if (result.error) {
    logger.error('Unable to send purchase notification', {
      eventName,
      ticketGroupId,
      error: result.error,
    });
  }
}
