import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import {
  event,
  eventXorganizer,
  ticketXorganizer,
  user,
} from '@/drizzle/schema';
import { eventSchema } from '@/server/schemas/event';
import { organizerBaseSchema } from '@/server/schemas/organizer';
import { assertCanAccessOrganizer } from '@/server/rbac/scope';
import {
  attendanceRate,
  getNightMetrics,
  getNightsBetween,
  sumNightMetrics,
} from '@/server/services/nightMetrics';
import { permissionProcedure, router } from '@/server/trpc';
import { getUserLinks } from '@/server/services/userLinks';
import { endOfDayUTC } from '@/server/utils/utils';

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
    .input(
      z.object({
        organizerId: organizerBaseSchema.shape.id,
        from: z.date(),
        to: z.date(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { organizerId, from, to } = input;
      await assertCanAccessOrganizer(ctx, organizerId);

      const targetUser = await ctx.db.query.user.findFirst({
        where: eq(user.id, organizerId),
        columns: { id: true },
      });

      if (!targetUser) {
        throw new Error('User not found');
      }

      // Las estadísticas de quien lidera un equipo incluyen a sus organizadores.
      const teamMembers = await ctx.db.query.user.findMany({
        where: eq(user.chiefOrganizerId, organizerId),
        columns: { id: true },
      });
      const organizerIds = [organizerId, ...teamMembers.map((o) => o.id)];

      // Las mismas cuentas que el resto de las pantallas (nightMetrics), con
      // las compras e invitaciones de este organizador y su equipo, en las
      // noches que empiezan en el rango.
      const nights = await getNightsBetween(ctx.db, {
        from,
        to: endOfDayUTC(to),
      });
      const totals = sumNightMetrics(
        await getNightMetrics(
          ctx.db,
          nights.map((night) => night.id),
          { kind: 'invitedBy', userIds: organizerIds },
          { byOrganizer: false, entriesPerMinute: false },
        ),
      );

      return {
        statistics: {
          ticketsSold: totals.tickets.valid,
          attendancePercentage: attendanceRate(totals.tickets),
          totalGenerated: Math.round(totals.raised * 100) / 100,
        },
      };
    }),
});
