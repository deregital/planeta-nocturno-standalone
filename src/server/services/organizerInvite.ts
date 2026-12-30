import { and, eq } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import { ticketType, ticketTypeXOrganizers, user } from '@/drizzle/schema';

/** Lo que lleva el link de un organizador: su código y sus tipos de ticket. */
export async function getOrganizerLinkData(
  db: Db,
  { eventId, organizerId }: { eventId: string; organizerId: string },
) {
  const [[me], ticketTypes] = await Promise.all([
    db
      .select({ code: user.code })
      .from(user)
      .where(eq(user.id, organizerId))
      .limit(1),
    db
      .select({ slug: ticketType.slug })
      .from(ticketType)
      .innerJoin(
        ticketTypeXOrganizers,
        eq(ticketTypeXOrganizers.a, ticketType.id),
      )
      .where(
        and(
          eq(ticketType.eventId, eventId),
          eq(ticketTypeXOrganizers.b, organizerId),
        ),
      ),
  ]);
  return {
    code: me?.code ?? null,
    ticketTypeSlugs: ticketTypes.map((row) => row.slug),
  };
}
