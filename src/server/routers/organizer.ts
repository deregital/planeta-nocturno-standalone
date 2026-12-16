import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  event,
  eventXorganizer,
  ticketXorganizer,
  user,
} from '@/drizzle/schema';
import { dayRangeInput, nightRangeBounds } from '@/lib/night-range';
import { eventSchema } from '@/server/schemas/event';
import { organizerBaseSchema } from '@/server/schemas/organizer';
import { assertCanAccessOrganizer } from '@/server/rbac/scope';
import { getMyGuests } from '@/server/services/myGuests';
import {
  attendanceRate,
  getNightMetrics,
  getNightsBetween,
  type NightMetricsTotals,
  sumNightMetrics,
} from '@/server/services/nightMetrics';
import { permissionProcedure, router } from '@/server/trpc';
import { getUserLinks } from '@/server/services/userLinks';

/**
 * Lo de un organizador (o de su equipo) en un rango: `sold`, las entradas
 * vendidas (pagas o a cobrar en el lugar); `invitations`, las sin cargo;
 * `valid`, las dos juntas; `entered`, las que ingresaron con el primer
 * escaneo dentro del horario; `attendance`, entered sobre valid (percentOf);
 * `raised`, lo cobrado.
 */
function organizerRangeStats(totals: NightMetricsTotals) {
  return {
    sold: totals.tickets.sold,
    invitations: totals.tickets.valid - totals.tickets.sold,
    valid: totals.tickets.valid,
    entered: totals.tickets.entered,
    attendance: attendanceRate(totals.tickets),
    raised: Math.round(totals.raised * 100) / 100,
  };
}

export const organizerRouter = router({
  getMyEvents: permissionProcedure('organizer:act').query(async ({ ctx }) => {
    const myEventsRelation = await ctx.db.query.eventXorganizer.findMany({
      where: eq(eventXorganizer.organizerId, ctx.session.user.id),
      with: {
        event: {
          with: {
            ticketTypes: true,
            location: true,
          },
        },
      },
    });
    return myEventsRelation.filter(
      (relation) => relation.event && !relation.event.isDeleted,
    );
  }),
  // Incluye los ya usados: el organizador ve quién terminó sacando el ticket.
  getMyCodes: permissionProcedure('organizer:invitation_codes')
    .input(eventSchema.shape.id)
    .query(async ({ ctx, input }) => {
      const codes = await ctx.db.query.ticketXorganizer.findMany({
        where: and(
          eq(ticketXorganizer.organizerId, ctx.session.user.id),
          eq(ticketXorganizer.eventId, input),
        ),
        with: { emittedTicket: { columns: { fullName: true } } },
        orderBy: asc(ticketXorganizer.shortId),
      });
      return codes.map((row) => ({
        id: row.code,
        shortId: row.shortId,
        code: row.code,
        shared: row.shared,
        sharedWith: row.sharedWith,
        createdAt: row.createdAt,
        usedBy: row.ticketId ? (row.emittedTicket?.fullName ?? '') : null,
      }));
    }),
  // Quién de su gente entró a la noche: el organizador ve sus entradas; el
  // jefe, también las de su equipo. Misma cuenta que las métricas de la noche.
  getMyGuests: permissionProcedure('organizer:act')
    .input(eventSchema.shape.id)
    .query(async ({ ctx, input }) => {
      const guests = await getMyGuests(ctx.db, {
        eventId: input,
        viewerId: ctx.session.user.id,
        isTeam: ctx.can('organizer:team'),
      });
      if (!guests) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Evento no encontrado',
        });
      }
      return guests;
    }),
  /**
   * Por organizador del equipo del jefe: códigos sin usar (`unused`) y,
   * de esos, cuántos ya compartió (`shared`). Sólo su equipo, sin él.
   */
  getTeamCodeShares: permissionProcedure('organizer:team')
    .input(eventSchema.shape.id)
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db
        .select({
          organizerId: ticketXorganizer.organizerId,
          unused: sql<number>`cast(count(*) filter (where ${ticketXorganizer.ticketId} is null) as int)`,
          shared: sql<number>`cast(count(*) filter (where ${ticketXorganizer.ticketId} is null and ${ticketXorganizer.shared}) as int)`,
        })
        .from(ticketXorganizer)
        .innerJoin(user, eq(user.id, ticketXorganizer.organizerId))
        .where(
          and(
            eq(ticketXorganizer.eventId, input),
            eq(user.chiefOrganizerId, ctx.session.user.id),
          ),
        )
        .groupBy(ticketXorganizer.organizerId);

      return Object.fromEntries(
        rows.map((row) => [
          row.organizerId,
          { unused: row.unused, shared: row.shared },
        ]),
      ) as Record<string, { unused: number; shared: number }>;
    }),
  setCodeSharedWith: permissionProcedure('organizer:invitation_codes')
    .input(
      z.object({
        eventId: eventSchema.shape.id,
        code: z.string().min(1),
        sharedWith: z.string().trim().max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db
        .update(ticketXorganizer)
        .set({ sharedWith: input.sharedWith || null })
        .where(
          and(
            eq(ticketXorganizer.eventId, input.eventId),
            eq(ticketXorganizer.code, input.code),
            eq(ticketXorganizer.organizerId, ctx.session.user.id),
            isNull(ticketXorganizer.ticketId),
          ),
        )
        .returning({
          code: ticketXorganizer.code,
          sharedWith: ticketXorganizer.sharedWith,
        });

      if (updated.length === 0) {
        throw new Error('Código de invitación no encontrado');
      }

      return updated[0];
    }),
  setCodeShared: permissionProcedure('organizer:invitation_codes')
    .input(
      z.object({
        eventId: eventSchema.shape.id,
        code: z.string().min(1),
        shared: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db
        .update(ticketXorganizer)
        .set({ shared: input.shared })
        .where(
          and(
            eq(ticketXorganizer.eventId, input.eventId),
            eq(ticketXorganizer.code, input.code),
            eq(ticketXorganizer.organizerId, ctx.session.user.id),
            isNull(ticketXorganizer.ticketId),
          ),
        )
        .returning({
          code: ticketXorganizer.code,
          shared: ticketXorganizer.shared,
        });

      if (updated.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Este código ya no es tuyo o ya se usó',
        });
      }

      return updated[0];
    }),
  // Compartir varios de una vez. Devuelve sólo los que siguen siendo suyos:
  // el resto lo redistribuyeron o ya se usó mientras tenía la lista abierta.
  setCodesShared: permissionProcedure('organizer:invitation_codes')
    .input(
      z.object({
        eventId: eventSchema.shape.id,
        codes: z.array(z.string().min(1)).min(1).max(500),
        sharedWith: z.string().trim().max(200).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const values: { shared: boolean; sharedWith?: string } = { shared: true };
      if (input.sharedWith) values.sharedWith = input.sharedWith;
      return ctx.db
        .update(ticketXorganizer)
        .set(values)
        .where(
          and(
            eq(ticketXorganizer.eventId, input.eventId),
            inArray(ticketXorganizer.code, input.codes),
            eq(ticketXorganizer.organizerId, ctx.session.user.id),
            isNull(ticketXorganizer.ticketId),
          ),
        )
        .returning({
          code: ticketXorganizer.code,
          sharedWith: ticketXorganizer.sharedWith,
        });
    }),
  getMyCode: permissionProcedure('organizer:act').query(async ({ ctx }) => {
    const code = await ctx.db.query.user.findFirst({
      where: eq(user.id, ctx.session.user.id),
      columns: {
        code: true,
      },
    });
    return code?.code;
  }),
  getInfoById: permissionProcedure('organizers:read')
    .input(organizerBaseSchema.shape.id)
    .query(async ({ ctx, input: organizerId }) => {
      await assertCanAccessOrganizer(ctx, organizerId);

      // Check if user exists
      const organizer = await ctx.db.query.user.findFirst({
        where: eq(user.id, organizerId),
        columns: {
          id: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          instagram: true,
          role: true,
          mercadopago: true,
        },
        with: { accessRole: { columns: { name: true } } },
      });

      if (!organizer) {
        throw new Error('Organizer not found');
      }

      // Get last 20 events
      const events = await ctx.db.query.event.findMany({
        where: and(eq(event.isDeleted, false), eq(event.isActive, true)),
        with: {
          ticketGroups: {
            columns: {
              isOrganizerGroup: true,
            },
            with: {
              emittedTickets: true,
            },
          },
          location: {
            columns: {
              name: true,
            },
          },
        },
        orderBy: desc(event.endingDate),
        limit: 20,
      });

      const assistedEvents = events.filter((e) =>
        e.ticketGroups.some((tg) =>
          tg.emittedTickets.some(
            (et) => et.scanned && et.mail === organizer.email,
          ),
        ),
      );

      return {
        recentEvents: assistedEvents.map((e) => ({
          id: e.id,
          name: e.name,
          startingDate: e.startingDate,
          endingDate: e.endingDate,
          location: e.location,
        })),
        organizer: {
          ...organizer,
          links: await getUserLinks(ctx.db, organizerId),
        },
      };
    }),
  getStatsById: permissionProcedure('organizers:statistics')
    .input(dayRangeInput.extend({ organizerId: organizerBaseSchema.shape.id }))
    .query(async ({ ctx, input }) => {
      const { organizerId } = input;
      await assertCanAccessOrganizer(ctx, organizerId);

      const targetUser = await ctx.db.query.user.findFirst({
        where: eq(user.id, organizerId),
        columns: { id: true },
      });

      if (!targetUser) {
        throw new Error('User not found');
      }

      // Las mismas cuentas que el resto de las pantallas (nightMetrics), en
      // los eventos de las fechas del rango (de 06:00 a 06:00, como en
      // Estadísticas): lo propio del organizador y, si lidera un equipo, lo
      // de su equipo aparte, como en "Mis invitados".
      const nights = await getNightsBetween(ctx.db, nightRangeBounds(input));
      const eventIds = nights.map((night) => night.id);
      const statsFor = async (userIds: string[]) =>
        organizerRangeStats(
          sumNightMetrics(
            await getNightMetrics(
              ctx.db,
              eventIds,
              { kind: 'invitedBy', userIds },
              { byOrganizer: false, entriesPerMinute: false },
            ),
          ),
        );

      const teamMembers = await ctx.db.query.user.findMany({
        where: eq(user.chiefOrganizerId, organizerId),
        columns: { id: true },
      });
      const [own, team] = await Promise.all([
        statsFor([organizerId]),
        teamMembers.length > 0
          ? statsFor(teamMembers.map((member) => member.id))
          : null,
      ]);

      return {
        own,
        team: team && { ...team, members: teamMembers.length },
      };
    }),
});
