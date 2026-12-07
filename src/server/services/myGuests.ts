import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  emittedTicketScan,
  ticketGroup,
  ticketType,
  ticketXorganizer,
  user,
} from '@/drizzle/schema';
import { type GuestStatus, type MyGuests } from '@/lib/my-guests';
import {
  getNightMetrics,
  isNightTicketGroup,
} from '@/server/services/nightMetrics';

/**
 * "Mis invitados" de un evento: cada entrada de quien mira (o de su equipo,
 * si es jefe) y si entró. Cuenta igual que las métricas de la noche, así los
 * números coinciden con el panel del admin, /control y Pluto:
 *
 * - son las entradas válidas del evento (`isNightTicketGroup`): sin las de los
 *   organizadores ni las reservas sin pagar;
 * - entró si su primer escaneo cae dentro del horario de ingreso que
 *   devuelve `getNightMetrics` (`entryWindow`, con las fechas de repuesto);
 * - una entrada vieja sin historial de escaneos usa la hora guardada en ella.
 *
 * Sólo trae el nombre de cada invitado: nada que el organizador no vea hoy en
 * su lista de ventas.
 */
export async function getMyGuests(
  db: Db,
  {
    eventId,
    viewerId,
    isTeam,
  }: { eventId: string; viewerId: string; isTeam: boolean },
): Promise<MyGuests | null> {
  const team = isTeam
    ? await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.chiefOrganizerId, viewerId))
    : [];
  const organizerIds = [viewerId, ...team.map((member) => member.id)];

  const [metrics] = await getNightMetrics(
    db,
    [eventId],
    { kind: 'invitedBy', userIds: organizerIds },
    { byOrganizer: false, entriesPerMinute: false },
  );
  if (!metrics) return null;
  const { from, to } = metrics.entryWindow;

  const firstScan = db
    .select({
      ticketId: emittedTicketScan.emittedTicketId,
      firstAt: sql<string>`min(${emittedTicketScan.scannedAt})`.as('first_at'),
    })
    .from(emittedTicketScan)
    .innerJoin(
      emittedTicket,
      eq(emittedTicket.id, emittedTicketScan.emittedTicketId),
    )
    .where(eq(emittedTicket.eventId, eventId))
    .groupBy(emittedTicketScan.emittedTicketId)
    .as('first_scan');

  const entryAt = sql<
    string | null
  >`case when ${emittedTicket.scanned} then coalesce(${firstScan.firstAt}, ${emittedTicket.scannedAt}) end`;
  // Los extremos del horario van como parámetros: se compara en la base, con
  // la misma precisión que nightMetrics.
  const bounds: SQL[] = [];
  if (from) bounds.push(sql`${entryAt} >= ${from}::timestamptz`);
  if (to) bounds.push(sql`${entryAt} <= ${to}::timestamptz`);
  const status = sql<GuestStatus>`case
    when (${entryAt}) is null then 'pending'
    when ${bounds.length ? sql.join(bounds, sql` and `) : sql`true`} then 'entered'
    else 'outsideWindow'
  end`;

  const rows = await db
    .select({
      id: emittedTicket.id,
      fullName: emittedTicket.fullName,
      ticketTypeName: ticketType.name,
      organizerId: ticketGroup.invitedById,
      codeShortId: ticketXorganizer.shortId,
      codeOrganizerId: ticketXorganizer.organizerId,
      sharedWith: ticketXorganizer.sharedWith,
      entryAt: entryAt.as('entry_at'),
      status: status.as('status'),
    })
    .from(emittedTicket)
    .innerJoin(ticketGroup, eq(ticketGroup.id, emittedTicket.ticketGroupId))
    .innerJoin(ticketType, eq(ticketType.id, emittedTicket.ticketTypeId))
    .leftJoin(firstScan, eq(firstScan.ticketId, emittedTicket.id))
    .leftJoin(ticketXorganizer, eq(ticketXorganizer.ticketId, emittedTicket.id))
    .where(
      and(
        eq(emittedTicket.eventId, eventId),
        isNightTicketGroup,
        inArray(ticketGroup.invitedById, organizerIds),
      ),
    );

  const names = await db
    .select({ id: user.id, fullName: user.fullName })
    .from(user)
    .where(inArray(user.id, organizerIds));

  return {
    inviteCondition: metrics.event.inviteCondition,
    entryWindow: { from, to },
    isTeam,
    organizers: names.map((row) => ({
      id: row.id,
      name: row.fullName,
      isMe: row.id === viewerId,
    })),
    guests: rows.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      ticketTypeName: row.ticketTypeName,
      organizerId: row.organizerId!,
      codeShortId: row.codeShortId,
      // El "para quién" es una nota de quien compartió el código: sólo la ve él.
      sharedWith: row.codeOrganizerId === viewerId ? row.sharedWith : null,
      entryAt:
        row.entryAt === null ? null : new Date(row.entryAt).toISOString(),
      status: row.status,
    })),
  };
}
