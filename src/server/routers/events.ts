import { type Font } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { barcodes, line, table, text } from '@pdfme/schemas';
import { TRPCError } from '@trpc/server';
import { startOfYesterday } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  not,
  or,
  sql,
} from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import * as XLSX from 'xlsx';
import z from 'zod';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  eventFolder,
  eventQuestion,
  event as eventSchema,
  eventXorganizer,
  eventXUser,
  location as locationSchema,
  userEventListOrder,
  ticketGroup,
  ticketType,
  ticketTypePerGroup,
  ticketTypeXOrganizers,
  ticketXorganizer,
  user,
} from '@/drizzle/schema';
import { tryDateOnlyToLocalDate } from '@/lib/date-only';
import {
  applyUserEventListOrder,
  EVENT_LIST_ROOT_KEY,
  type EventListScope,
} from '@/lib/event-list-order';
import {
  EVENT_END_BEFORE_START_MESSAGE,
  eventEndsAfterStart,
  isEventPast,
  isEventUpcoming,
  toNullableIsoString,
} from '@/lib/event-dates';
import { type FolderScope, getFolderScope } from '@/lib/rbac/permissions';
import { genderTranslation } from '@/lib/translations';
import { buildImportRows, IMPORT_HEADERS } from '@/lib/userImportFormat';
import {
  createEventSchema,
  eventQuestionsSchema,
  eventSchema as eventSchemaZod,
} from '@/server/schemas/event';
import {
  organizerInvitationSchema,
  organizerSchema,
} from '@/server/schemas/organizer';
import {
  createTicketTypeSchema,
  ticketTypeSchema,
} from '@/server/schemas/ticket-type';
import { logger } from '@/server/observability/logger';
import { getScannableEventIds } from '@/server/rbac/event-access';
import { countIssuedTicketsByEventId } from '@/server/services/issuedTicketCounts';
import { sendOrganizerTicketMail } from '@/server/emails/tickets';
import { releaseExpiredHolds } from '@/server/services/ticketGroupHolds';
import {
  anyPermissionProcedure,
  forbidden,
  permissionProcedure,
  publicProcedure,
  router,
} from '@/server/trpc';
import { type TicketType } from '@/server/types';
import { applyChiefOrganizerInvitationDistribution } from '@/server/utils/chief-organizer-invitation-distribution';
import { ORGANIZER_TICKET_TYPE_NAME } from '@/server/utils/constants';
import {
  getUniqueEventSlug,
  getUniqueTicketTypeSlugsById,
} from '@/server/utils/db/utils';
import {
  type PDFDataGroupedTicketType,
  type PDFDataOrderName,
  presentismoPDFSchema,
  presentismoPDFSchemaGroupedTicketType,
} from '@/server/utils/presentismo-pdf';
import { generatePdf } from '@/server/utils/ticket-template';
import { allocateEmittedTicketShortIds } from '@/server/utils/emittedTicketShortId';
import {
  allocateTicketXOrganizerShortIds,
  countCodesByTicketGroup,
  decrementTicketGroupAmounts,
  deleteInvitationCodes,
  insertInvitationCodes,
} from '@/server/utils/ticketXOrganizerInvite';
import {
  generateSlug,
  getDMSansFonts,
  nextAvailableSlugInFamily,
} from '@/server/utils/utils';

async function withIssuedTicketCounts<
  TEvent extends { id: string },
  TFolder extends { events: TEvent[] },
>(
  db: Db,
  eventsWithFolders: TFolder[],
  eventsWithoutFolders: TEvent[],
): Promise<{
  eventsWithFolders: Array<
    Omit<TFolder, 'events'> & {
      events: Array<TEvent & { issuedTickets: number }>;
    }
  >;
  eventsWithoutFolders: Array<TEvent & { issuedTickets: number }>;
}> {
  const counts = await countIssuedTicketsByEventId(db, [
    ...eventsWithFolders.flatMap((folder) =>
      folder.events.map((event) => event.id),
    ),
    ...eventsWithoutFolders.map((event) => event.id),
  ]);

  const withCount = (event: TEvent): TEvent & { issuedTickets: number } => ({
    ...event,
    issuedTickets: counts.get(event.id) ?? 0,
  });

  return {
    eventsWithFolders: eventsWithFolders.map((folder) => ({
      ...folder,
      events: folder.events.map(withCount),
    })),
    eventsWithoutFolders: eventsWithoutFolders.map(withCount),
  };
}

/**
 * El formulario ya lo chequea, pero el servidor también: un evento que
 * termina antes de empezar deja sin horario a las métricas de la noche.
 */
function assertEventDates(event: {
  startingDate: Date | null;
  endingDate: Date | null;
}) {
  if (!eventEndsAfterStart(event.startingDate, event.endingDate)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: EVENT_END_BEFORE_START_MESSAGE,
    });
  }
}

function endingTime(event: { endingDate: string | null }) {
  if (event.endingDate == null) return Number.POSITIVE_INFINITY;
  const time = new Date(event.endingDate).getTime();
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
}

/**
 * Aplica qué carpetas ve el usuario a un grupo del listado (próximos o
 * pasados). Sin permiso de carpetas, sus eventos se listan sueltos.
 */
function applyFolderScope<
  TEvent extends { endingDate: string | null },
  TFolder extends { events: TEvent[] },
>(
  group: { folders: TFolder[]; withoutFolders: TEvent[] },
  scope: FolderScope,
): { folders: TFolder[]; withoutFolders: TEvent[] } {
  if (scope === 'all') return group;
  if (scope === 'assigned') {
    return {
      folders: group.folders.filter((folder) => folder.events.length > 0),
      withoutFolders: group.withoutFolders,
    };
  }
  return {
    folders: [],
    withoutFolders: [
      ...group.withoutFolders,
      ...group.folders.flatMap((folder) => folder.events),
    ].sort((a, b) => endingTime(b) - endingTime(a)),
  };
}

function ticketeraVisibleEventsWhere() {
  return and(
    eq(eventSchema.isActive, true),
    eq(eventSchema.isBlocked, false),
    eq(eventSchema.isDeleted, false),
    or(
      isNull(eventSchema.endingDate),
      gt(eventSchema.endingDate, new Date().toISOString()),
    ),
  );
}

const ticketeraEventsOrderBy = [
  asc(eventSchema.sortOrder),
  asc(eventSchema.startingDate),
];

/** Libera las reservas sin pagar vencidas para que el cupo vuelva a estar disponible. */
function findPublicEventBySlug(db: Db, slug: string) {
  return db.query.event.findFirst({
    where: and(eq(eventSchema.slug, slug), eq(eventSchema.isDeleted, false)),
    columns: { emailNotification: false },
    with: {
      ticketTypes: {
        orderBy: [asc(ticketType.sortOrder), asc(ticketType.name)],
      },
      location: {
        columns: {
          id: true,
          address: true,
          name: true,
        },
      },
      eventCategory: {
        columns: {
          id: true,
          name: true,
        },
      },
    },
  });
}

function deleteExpiredBookedTicketGroups(db: Db, eventSlug: string) {
  const eventIds = db
    .select({ id: eventSchema.id })
    .from(eventSchema)
    .where(
      and(eq(eventSchema.slug, eventSlug), eq(eventSchema.isDeleted, false)),
    );

  return releaseExpiredHolds(db, inArray(ticketGroup.eventId, eventIds));
}

type ReorderMyListInput = {
  scope: EventListScope;
  containerKey: string;
  items: { kind: 'folder' | 'event'; id: string }[];
};

function invalidListOrder() {
  return new TRPCError({
    code: 'BAD_REQUEST',
    message: 'No se puede guardar ese orden',
  });
}

async function withUserListOrder<
  TEvent extends { id: string },
  TFolder extends { id: string; events: TEvent[] },
>(
  db: Db,
  userId: string | undefined,
  groups: {
    pastEvents: { folders: TFolder[]; withoutFolders: TEvent[] };
    upcomingEvents: { folders: TFolder[]; withoutFolders: TEvent[] };
  },
) {
  const rows = userId
    ? await db
        .select({
          scope: userEventListOrder.scope,
          containerKey: userEventListOrder.containerKey,
          itemKind: userEventListOrder.itemKind,
          itemId: userEventListOrder.itemId,
          position: userEventListOrder.position,
        })
        .from(userEventListOrder)
        .where(eq(userEventListOrder.userId, userId))
    : [];

  return {
    pastEvents: applyUserEventListOrder(groups.pastEvents, 'past', rows),
    upcomingEvents: applyUserEventListOrder(
      groups.upcomingEvents,
      'upcoming',
      rows,
    ),
  };
}

async function assertReorderMyList(
  db: Db,
  userId: string,
  canReadAll: boolean,
  folderScope: FolderScope,
  input: ReorderMyListInput,
) {
  const isRoot = input.containerKey === EVENT_LIST_ROOT_KEY;
  if (!isRoot && !z.uuid().safeParse(input.containerKey).success) {
    throw invalidListOrder();
  }
  // Sin permiso de carpetas no hay carpetas en el listado: todo va en la raíz.
  const seesFolders = folderScope !== 'none';
  if (!isRoot && !seesFolders) throw forbidden();

  const seen = new Set<string>();
  for (const item of input.items) {
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) throw invalidListOrder();
    seen.add(key);
    if (item.kind === 'folder' && (!isRoot || !seesFolders)) {
      throw invalidListOrder();
    }
  }

  const eventIds = input.items
    .filter((item) => item.kind === 'event')
    .map((item) => item.id);
  const folderIds = input.items
    .filter((item) => item.kind === 'folder')
    .map((item) => item.id);

  if (!isRoot) {
    const folder = await db.query.eventFolder.findFirst({
      where: eq(eventFolder.id, input.containerKey),
      columns: { id: true },
    });
    if (!folder) throw invalidListOrder();
  }

  if (folderIds.length > 0) {
    const folders = await db.query.eventFolder.findMany({
      where: inArray(eventFolder.id, folderIds),
      columns: { id: true },
    });
    if (folders.length !== folderIds.length) throw invalidListOrder();
  }

  if (eventIds.length === 0) return;

  const events = await db.query.event.findMany({
    where: inArray(eventSchema.id, eventIds),
    columns: {
      id: true,
      folderId: true,
      endingDate: true,
      isDeleted: true,
    },
  });
  if (events.length !== eventIds.length) throw invalidListOrder();

  for (const found of events) {
    const inScope =
      input.scope === 'past'
        ? isEventPast(found.endingDate)
        : isEventUpcoming(found.endingDate);
    if (found.isDeleted || !inScope) throw invalidListOrder();
    const inContainer = isRoot
      ? found.folderId === null || !seesFolders
      : found.folderId === input.containerKey;
    if (!inContainer) throw invalidListOrder();
  }

  if (canReadAll) return;

  const allowed = await db.query.eventXUser.findMany({
    where: and(eq(eventXUser.b, userId), inArray(eventXUser.a, eventIds)),
    columns: { a: true },
  });
  if (allowed.length !== eventIds.length) throw forbidden();
}

export const eventsRouter = router({
  getAll: permissionProcedure('events:read_all').query(async ({ ctx }) => {
    const eventsWithFolders = await ctx.db.query.eventFolder.findMany({
      with: {
        events: {
          where: eq(eventSchema.isDeleted, false),
          with: {
            ticketTypes: true,
            location: {
              columns: {
                id: true,
                name: true,
                address: true,
              },
            },
          },
          orderBy: desc(eventSchema.endingDate),
        },
      },
      orderBy: desc(eventFolder.name),
    });

    const eventsWithoutFolders = await ctx.db.query.event.findMany({
      where: and(
        eq(eventSchema.isDeleted, false),
        isNull(eventSchema.folderId),
      ),
      with: {
        ticketTypes: true,
        location: {
          columns: {
            id: true,
            name: true,
            address: true,
          },
        },
      },
      orderBy: desc(eventSchema.endingDate),
    });

    const counted = await withIssuedTicketCounts(
      ctx.db,
      eventsWithFolders,
      eventsWithoutFolders,
    );

    const pastEvents = {
      folders: counted.eventsWithFolders.map((folder) => {
        return {
          id: folder.id,
          name: folder.name,
          color: folder.color,
          events: folder.events.filter((event) =>
            isEventPast(event.endingDate),
          ),
        };
      }),
      withoutFolders: counted.eventsWithoutFolders.filter((event) =>
        isEventPast(event.endingDate),
      ),
    };

    const upcomingEvents = {
      folders: counted.eventsWithFolders.map((folder) => {
        return {
          id: folder.id,
          name: folder.name,
          color: folder.color,
          events: folder.events.filter((event) =>
            isEventUpcoming(event.endingDate),
          ),
        };
      }),
      withoutFolders: counted.eventsWithoutFolders.filter((event) =>
        isEventUpcoming(event.endingDate),
      ),
    };

    const folderScope = getFolderScope(ctx.access.permissions);
    return withUserListOrder(ctx.db, ctx.session.user.id, {
      pastEvents: applyFolderScope(pastEvents, folderScope),
      upcomingEvents: applyFolderScope(upcomingEvents, folderScope),
    });
  }),
  getAllForTicketing: permissionProcedure('scanner:use').query(
    async ({ ctx }) => {
      // Asignados como personal o como organizador (todos con read_all).
      const authorizedEventIds = await getScannableEventIds(ctx.db, ctx.access);

      return ctx.db.query.event.findMany({
        where: and(
          eq(eventSchema.isDeleted, false),
          authorizedEventIds
            ? inArray(eventSchema.id, authorizedEventIds)
            : undefined,
          or(
            isNull(eventSchema.startingDate),
            gte(eventSchema.startingDate, startOfYesterday().toISOString()),
          ),
        ),
        columns: {
          id: true,
          name: true,
          startingDate: true,
          endingDate: true,
        },
        with: {
          location: {
            columns: { name: true },
          },
        },
        orderBy: asc(eventSchema.startingDate),
      });
    },
  ),
  getAllWithoutFolders: publicProcedure.query(async ({ ctx }) => {
    const events = await ctx.db.query.event.findMany({
      where: eq(eventSchema.isDeleted, false),
      with: {
        ticketTypes: true,
        location: {
          columns: {
            id: true,
            name: true,
            address: true,
          },
        },
      },
      orderBy: desc(eventSchema.endingDate),
    });
    return events;
  }),
  getAuthorized: permissionProcedure('events:read')
    .input(z.string())
    .query(async ({ ctx, input }) => {
      if (input !== ctx.session.user.id && !ctx.can('events:read_all')) {
        throw forbidden();
      }

      const userFound = await ctx.db.query.user.findFirst({
        where: eq(user.id, input),
        with: {
          eventXUsers: {
            with: {
              event: true,
            },
          },
        },
      });

      if (!userFound) throw 'Usuario no encontrado';

      const eventIds = userFound.eventXUsers.map((event) => event.event.id);

      const eventsWithFolders = await ctx.db.query.eventFolder.findMany({
        with: {
          events: {
            where: and(
              eq(eventSchema.isDeleted, false),
              inArray(eventSchema.id, eventIds),
            ),
            with: {
              ticketTypes: true,
              location: {
                columns: {
                  id: true,
                  name: true,
                  address: true,
                },
              },
            },
            orderBy: desc(eventSchema.endingDate),
          },
        },
        orderBy: desc(eventFolder.name),
      });

      const eventsWithoutFolders = await ctx.db.query.event.findMany({
        where: and(
          eq(eventSchema.isDeleted, false),
          isNull(eventSchema.folderId),
          inArray(eventSchema.id, eventIds),
        ),
        with: {
          ticketTypes: true,
          location: {
            columns: {
              id: true,
              name: true,
              address: true,
            },
          },
        },
        orderBy: desc(eventSchema.endingDate),
      });

      const counted = await withIssuedTicketCounts(
        ctx.db,
        eventsWithFolders,
        eventsWithoutFolders,
      );

      const pastEvents = {
        folders: counted.eventsWithFolders.map((folder) => {
          return {
            id: folder.id,
            name: folder.name,
            color: folder.color,
            events: folder.events.filter((event) =>
              isEventPast(event.endingDate),
            ),
          };
        }),
        withoutFolders: counted.eventsWithoutFolders.filter((event) =>
          isEventPast(event.endingDate),
        ),
      };

      const upcomingEvents = {
        folders: counted.eventsWithFolders.map((folder) => {
          return {
            id: folder.id,
            name: folder.name,
            color: folder.color,
            events: folder.events.filter((event) =>
              isEventUpcoming(event.endingDate),
            ),
          };
        }),
        withoutFolders: counted.eventsWithoutFolders.filter((event) =>
          isEventUpcoming(event.endingDate),
        ),
      };

      const folderScope = getFolderScope(ctx.access.permissions);
      return withUserListOrder(ctx.db, ctx.session.user.id, {
        pastEvents: applyFolderScope(pastEvents, folderScope),
        upcomingEvents: applyFolderScope(upcomingEvents, folderScope),
      });
    }),
  getActive: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.query.event.findMany({
      where: ticketeraVisibleEventsWhere(),
      columns: {
        id: true,
        name: true,
        slug: true,
        coverImageUrl: true,
        startingDate: true,
      },
      with: {
        eventCategory: {
          columns: { id: true },
        },
      },
      orderBy: ticketeraEventsOrderBy,
    });
  }),
  getActiveForOrdering: permissionProcedure('events:reorder').query(
    async ({ ctx }) => {
      return ctx.db.query.event.findMany({
        where: ticketeraVisibleEventsWhere(),
        columns: {
          id: true,
          name: true,
          startingDate: true,
          coverImageUrl: true,
        },
        with: {
          location: {
            columns: { name: true, address: true },
          },
        },
        orderBy: ticketeraEventsOrderBy,
      });
    },
  ),
  reorderActive: permissionProcedure('events:reorder')
    .input(z.array(z.uuid()).min(1))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        for (const [index, eventId] of input.entries()) {
          await tx
            .update(eventSchema)
            .set({ sortOrder: index + 1 })
            .where(eq(eventSchema.id, eventId));
        }
      });
    }),
  reorderMyList: permissionProcedure('events:read')
    .input(
      z.object({
        scope: z.enum(['upcoming', 'past']),
        containerKey: z.string().min(1),
        items: z
          .array(
            z.object({
              kind: z.enum(['folder', 'event']),
              id: z.uuid(),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertReorderMyList(
        ctx.db,
        ctx.session.user.id,
        ctx.can('events:read_all'),
        getFolderScope(ctx.access.permissions),
        input,
      );

      const userId = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        await tx
          .delete(userEventListOrder)
          .where(
            and(
              eq(userEventListOrder.userId, userId),
              eq(userEventListOrder.scope, input.scope),
              eq(userEventListOrder.containerKey, input.containerKey),
            ),
          );
        await tx.insert(userEventListOrder).values(
          input.items.map((item, index) => ({
            userId,
            scope: input.scope,
            containerKey: input.containerKey,
            itemKind: item.kind,
            itemId: item.id,
            position: index,
          })),
        );
      });
    }),
  // Trae nombre, DNI y mail de los organizadores: sólo para el staff. La
  // compra usa getPublicBySlug.
  getById: anyPermissionProcedure([
    'events:read',
    'events:update',
    'tickets:create',
    'tickets:change_organizer',
  ])
    .input(z.string())
    .query(async ({ ctx, input }) => {
      const data = await ctx.db.query.event.findFirst({
        where: and(eq(eventSchema.id, input), eq(eventSchema.isDeleted, false)),
        with: {
          ticketTypes: {
            columns: {
              id: true,
              description: true,
              maxPerPurchase: true,
              maxAvailable: true,
              startingDate: true,
              name: true,
              price: true,
              slug: true,
              sortOrder: true,
            },
            orderBy: [asc(ticketType.sortOrder), asc(ticketType.name)],
            with: {
              ticketTypeXOrganizers: true,
            },
          },
          location: {
            columns: {
              address: true,
            },
          },
          eventXorganizers: {
            columns: {
              organizerId: true,
            },
            with: {
              user: {
                columns: {
                  id: true,
                  fullName: true,
                  dni: true,
                  email: true,
                },
              },
            },
          },
          eventQuestions: {
            where: eq(eventQuestion.isDeleted, false),
            orderBy: [
              asc(eventQuestion.sortOrder),
              asc(eventQuestion.createdAt),
            ],
          },
        },
      });

      if (!data) throw 'Evento no encontrado'; // Otra forma manejar errores?

      return data;
    }),
  /** Lo que necesita la página de compra: sin compradores ni organizadores. */
  getPublicBySlug: publicProcedure
    .input(z.string())
    .query(async ({ ctx, input }) => {
      const [event] = await Promise.all([
        findPublicEventBySlug(ctx.db, input),
        deleteExpiredBookedTicketGroups(ctx.db, input),
      ]);

      // Bloqueado: no se entra a la página del evento, ni con el link ni con
      // sesión de staff.
      if (!event || event.isBlocked) return null;

      return event;
    }),
  /** El evento para el scanner: también si está bloqueado (la puerta sigue). */
  getForScanBySlug: permissionProcedure('scanner:use')
    .input(z.string())
    .query(async ({ ctx, input }) => {
      return (await findPublicEventBySlug(ctx.db, input)) ?? null;
    }),
  getBySlug: anyPermissionProcedure([
    'events:read',
    'events:update',
    'organizer:act',
  ])
    .input(z.string())
    .query(async ({ ctx, input }) => {
      const [event] = await Promise.all([
        ctx.db.query.event.findFirst({
          where: and(
            eq(eventSchema.slug, input),
            eq(eventSchema.isDeleted, false),
          ),
          with: {
            ticketGroups: {
              with: {
                emittedTickets: {
                  with: {
                    ticketType: true,
                  },
                },
                ticketGroupAnswers: {
                  with: {
                    eventQuestion: true,
                  },
                },
              },
            },
            eventQuestions: {
              orderBy: [
                asc(eventQuestion.sortOrder),
                asc(eventQuestion.createdAt),
              ],
            },
            ticketTypes: {
              orderBy: [asc(ticketType.sortOrder), asc(ticketType.name)],
              with: {
                ticketTypeXOrganizers: true,
              },
            },
            location: {
              columns: {
                id: true,
                address: true,
                name: true,
              },
            },
            eventCategory: {
              columns: {
                id: true,
                name: true,
              },
            },
            eventXUsers: {
              with: {
                user: {
                  columns: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
            eventXorganizers: {
              columns: {
                discountPercentage: true,
                ticketAmount: true,
              },
              with: {
                user: {
                  columns: {
                    dni: true,
                    id: true,
                    fullName: true,
                    phoneNumber: true,
                    chiefOrganizerId: true,
                    role: true,
                  },
                },
              },
            },
          },
        }),
        deleteExpiredBookedTicketGroups(ctx.db, input),
      ]);

      return event ?? null;
    }),
  validateOrganizerCode: publicProcedure
    .input(
      z.object({
        eventId: z.uuid(),
        code: z
          .string()
          .regex(
            /^[0-9A-Fa-f]{6}$/,
            'El código debe ser de 6 dígitos hexadecimales',
          ),
        ticketTypeIds: z.array(z.string().uuid()).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // Primero buscar el usuario por código
      const userByCode = await ctx.db.query.user.findFirst({
        where: eq(user.code, input.code.toUpperCase()),
        columns: {
          id: true,
          fullName: true,
        },
      });

      if (!userByCode) {
        return {
          valid: false,
          organizerName: null,
          organizerId: null,
          discountPercentage: null,
        };
      }

      // Buscar si el organizador está asociado al evento
      const eventOrganizer = await ctx.db.query.eventXorganizer.findFirst({
        where: and(
          eq(eventXorganizer.eventId, input.eventId),
          eq(eventXorganizer.organizerId, userByCode.id),
        ),
        columns: {
          discountPercentage: true,
        },
      });

      // Si está asociado al evento, retornar válido
      if (eventOrganizer) {
        return {
          valid: true,
          organizerName: userByCode.fullName,
          organizerId: userByCode.id,
          discountPercentage: eventOrganizer.discountPercentage,
        };
      }

      // Si no está asociado al evento, verificar si está asociado a alguno de los ticketTypes.
      // La columna B vive en _TICKET_TYPE_X_ORGANIZERS, no en ticketType.
      if (input.ticketTypeIds && input.ticketTypeIds.length > 0) {
        const [ticketTypeWithOrganizer] = await ctx.db
          .select({ id: ticketType.id })
          .from(ticketTypeXOrganizers)
          .innerJoin(ticketType, eq(ticketType.id, ticketTypeXOrganizers.a))
          .where(
            and(
              eq(ticketType.eventId, input.eventId),
              inArray(ticketType.id, input.ticketTypeIds),
              eq(ticketTypeXOrganizers.b, userByCode.id),
            ),
          )
          .limit(1);

        if (ticketTypeWithOrganizer) {
          // Si está asociado a un ticketType, retornar válido pero sin descuento (ya que no está en el evento)
          return {
            valid: true,
            organizerName: userByCode.fullName,
            organizerId: userByCode.id,
            discountPercentage: null, // No hay descuento porque no está asociado al evento
          };
        }
      }

      // Si no está asociado ni al evento ni a los ticketTypes, retornar inválido
      return {
        valid: false,
        organizerName: null,
        organizerId: null,
        discountPercentage: null,
      };
    }),
  validateInvitationCode: publicProcedure
    .input(
      z.object({
        eventId: z.uuid(),
        code: z
          .string()
          .regex(
            /^[0-9A-Fa-f]{6}$/,
            'El código debe ser de 6 dígitos hexadecimales',
          ),
      }),
    )
    .query(async ({ ctx, input }) => {
      // Buscar ticketXorganizer usando el código y el eventId
      const result = await ctx.db.query.ticketXorganizer.findFirst({
        where: and(
          eq(ticketXorganizer.eventId, input.eventId),
          eq(ticketXorganizer.code, input.code.toUpperCase()),
        ),
      });

      if (!result) {
        return {
          valid: false,
          organizerId: null,
          alreadyUsed: false,
        };
      }

      // Si el código ya tiene un ticketId asociado, significa que ya fue usado
      if (result.ticketId) {
        return {
          valid: false,
          organizerId: null,
          alreadyUsed: true,
        };
      }

      return {
        valid: true,
        organizerId: result.organizerId,
        alreadyUsed: false,
      };
    }),
  create: permissionProcedure('events:create')
    .input(
      z.object({
        event: createEventSchema,
        ticketTypes: createTicketTypeSchema.array(),
        organizersInput: organizerSchema.array(),
        sendOrganizerTicketEmail: z.boolean().optional().default(false),
        questions: eventQuestionsSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const {
        event,
        ticketTypes,
        organizersInput,
        sendOrganizerTicketEmail,
        questions,
      } = input;
      assertEventDates(event);
      const uniqueEventSlug = await getUniqueEventSlug(ctx.db, event.name);

      const organizers = await ctx.db.query.user.findMany({
        where: inArray(
          user.id,
          organizersInput.map((org) => org.id),
        ),
      });

      const eventData = {
        name: event.name,
        description: event.description,
        coverImageUrl: event.coverImageUrl,
        videoUrl: event.videoUrl,
        startingDate: toNullableIsoString(event.startingDate),
        endingDate: toNullableIsoString(event.endingDate),
        minAge: event.minAge,
        isActive: event.isActive,
        slug: uniqueEventSlug,
        locationId: event.locationId,
        categoryId: event.categoryId,
        inviteCondition: event.inviteCondition,
        extraTicketData: event.extraTicketData,
        serviceFee: event.serviceFee,
        emailNotification: event.emailNotification,
        ticketSlugVisibleInPdf: event.ticketSlugVisibleInPdf,
        hasSimpleInvitation: event.hasSimpleInvitation,
        allowContactScan: event.allowContactScan,
        descriptionTitleVisible: event.descriptionTitleVisible,
      };

      const { eventCreated, ticketTypesCreated } = await ctx.db.transaction(
        async (tx) => {
          try {
            const [eventCreated] = await tx
              .insert(eventSchema)
              .values(eventData)
              .returning();

            if (!eventCreated) throw 'Error al crear evento';

            let ticketTypesCreated: TicketType[] = [];

            if (ticketTypes.length !== 0) {
              const assignedTicketSlugs: string[] = [];

              ticketTypesCreated = await tx
                .insert(ticketType)
                .values(
                  ticketTypes.map((ticketType, index) => {
                    /* eslint-disable @typescript-eslint/no-unused-vars, no-unused-vars */
                    const {
                      slug: _,
                      organizers: __,
                      soldOut: ___,
                      ...rest
                    } = ticketType;
                    /* eslint-enable @typescript-eslint/no-unused-vars, no-unused-vars */

                    const baseSlug = generateSlug(ticketType.name);
                    const ticketTypeSlug = nextAvailableSlugInFamily(
                      baseSlug,
                      assignedTicketSlugs,
                    );
                    assignedTicketSlugs.push(ticketTypeSlug);

                    return {
                      ...rest,
                      maxSellDate:
                        ticketType.maxSellDate?.toISOString() ?? null,
                      startingDate:
                        ticketType.startingDate?.toISOString() ?? null,
                      scanLimit: ticketType.scanLimit?.toISOString() ?? null,
                      sortOrder: index + 1,
                      slug: ticketTypeSlug,
                      eventId: eventCreated.id,
                    };
                  }),
                )
                .returning();

              // Insertar organizadores específicos para cada ticketType
              for (let i = 0; i < ticketTypes.length; i++) {
                const inputTicketType = ticketTypes[i];
                const createdTicketType = ticketTypesCreated[i];
                if (
                  inputTicketType.organizers &&
                  inputTicketType.organizers.length > 0 &&
                  createdTicketType
                ) {
                  await tx.insert(ticketTypeXOrganizers).values(
                    inputTicketType.organizers.map((organizerId) => ({
                      a: createdTicketType.id,
                      b: organizerId,
                    })),
                  );
                }
              }
            }

            // Usuarios boleteria
            if (event.authorizedUsers.length !== 0) {
              await tx.insert(eventXUser).values(
                event.authorizedUsers.map((user) => ({
                  a: eventCreated.id,
                  b: user.id,
                })),
              );
            }

            // Agregar organizadores al evento
            if (organizersInput.length > 0) {
              await tx.insert(eventXorganizer).values(
                organizersInput.map((organizer) => ({
                  eventId: eventCreated.id,
                  organizerId: organizer.id,
                  discountPercentage:
                    event.inviteCondition === 'TRADITIONAL' &&
                    'discountPercentage' in organizer
                      ? organizer.discountPercentage
                      : null,
                  ticketAmount:
                    event.inviteCondition === 'INVITATION' &&
                    'ticketAmount' in organizer
                      ? organizer.ticketAmount
                      : null,
                })),
              );
            }

            if (questions.length > 0) {
              await tx.insert(eventQuestion).values(
                questions.map((question, index) => ({
                  text: question.text,
                  isRequired: question.isRequired,
                  sortOrder: index,
                  eventId: eventCreated.id,
                })),
              );
            }

            // Crear tickets para organizadores
            if (organizersInput.length > 0) {
              // Buscar o crear tipo de ticket "Organizador"
              const organizerTicketType = ticketTypesCreated.find(
                (tt) => tt.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
              );

              if (!organizerTicketType) {
                throw new Error(
                  `Tipo de ticket "${ORGANIZER_TICKET_TYPE_NAME}" no encontrado`,
                );
              }

              const [organizerTicketGroup] = await tx
                .insert(ticketGroup)
                .values({
                  eventId: eventCreated.id,
                  status: 'FREE',
                  amountTickets: organizersInput.length,
                  isOrganizerGroup: true,
                })
                .returning();

              let idx = 1;
              const organizerShortIds = await allocateEmittedTicketShortIds(
                tx,
                eventCreated.id,
                organizersInput.length,
              );
              for (const organizer of organizersInput) {
                const org = organizers.find((o) => o.id === organizer.id);
                if (!org) {
                  throw new Error('Organizador no encontrado');
                }

                // Crear ticket personal del organizador para entrar al evento
                const [organizerEmittedTicketId] = await tx
                  .insert(emittedTicket)
                  .values({
                    fullName: org.fullName,
                    dni: org.dni,
                    mail: org.email,
                    gender: org.gender,
                    phoneNumber: org.phoneNumber,
                    birthDate: org.birthDate,
                    instagram: org.instagram,
                    slug: generateSlug(`${ORGANIZER_TICKET_TYPE_NAME} ${idx}`),
                    ticketTypeId: organizerTicketType.id,
                    ticketGroupId: organizerTicketGroup.id,
                    eventId: eventCreated.id,
                    shortId: organizerShortIds[idx - 1]!,
                  })
                  .returning({
                    id: emittedTicket.id,
                  });
                idx++;

                // Mandar mail al organizador con su ticket
                const organizerEmittedTicket =
                  await tx.query.emittedTicket.findFirst({
                    where: eq(emittedTicket.id, organizerEmittedTicketId.id),
                    with: {
                      ticketType: true,
                      event: {
                        with: {
                          location: true,
                        },
                      },
                      ticketGroup: {
                        with: {
                          user: {
                            columns: {
                              fullName: true,
                            },
                          },
                        },
                      },
                    },
                  });

                if (!organizerEmittedTicket) {
                  throw new Error('Ticket no encontrado');
                }

                if (sendOrganizerTicketEmail) {
                  const pdf = await generatePdf(
                    {
                      id: organizerEmittedTicket.id,
                      invitedBy:
                        organizerEmittedTicket.ticketGroup.user?.fullName ??
                        '-',
                      slug: organizerEmittedTicket.slug,
                      eventName: organizerEmittedTicket.event.name,
                      startingDate:
                        organizerEmittedTicket.ticketType.startingDate,
                      eventStartingDate:
                        organizerEmittedTicket.event.startingDate,
                      eventLocation:
                        organizerEmittedTicket.event.location?.address ?? '-',
                      fullName: organizerEmittedTicket.fullName,
                      dni: organizerEmittedTicket.dni,
                      createdAt: organizerEmittedTicket.createdAt,
                      ticketType: organizerEmittedTicket.ticketType.name,
                      ticketSlugVisibleInPdf:
                        organizerEmittedTicket.event.ticketSlugVisibleInPdf,
                      pdfTemplate:
                        organizerEmittedTicket.event.ticketPdfTemplate,
                    },
                    ctx.instance,
                  );

                  await sendOrganizerTicketMail(ctx.instance, {
                    to: org.email,
                    recipientName: organizerEmittedTicket.fullName,
                    event: {
                      name: organizerEmittedTicket.event.name,
                      startsAt: organizerEmittedTicket.event.startingDate,
                      location: organizerEmittedTicket.event.location,
                    },
                    ticket: {
                      id: organizerEmittedTicket.id,
                      typeName: organizerEmittedTicket.ticketType.name,
                    },
                    pdf,
                  });
                }

                if (
                  event.inviteCondition === 'INVITATION' &&
                  'ticketAmount' in organizer &&
                  organizer.ticketAmount !== null
                ) {
                  // Agrupo todos los tickets del organizador en un solo grupo
                  const [thisOrganizerTicketGroup] = await tx
                    .insert(ticketGroup)
                    .values({
                      eventId: eventCreated.id,
                      status: 'FREE',
                      amountTickets: organizer.ticketAmount,
                    })
                    .returning();

                  const shortIds = await allocateTicketXOrganizerShortIds(
                    tx,
                    eventCreated.id,
                    organizer.ticketAmount,
                  );

                  // MODO INVITACIÓN: Crear solo registros TicketXOrganizer para códigos distribuibles.
                  // Un código repetido reintenta la tanda; no revierte el evento.
                  await insertInvitationCodes(
                    tx,
                    Array.from({ length: organizer.ticketAmount }).map(
                      (_, i) => ({
                        eventId: eventCreated.id,
                        organizerId: organizer.id,
                        ticketGroupId: thisOrganizerTicketGroup.id,
                        shortId: shortIds[i]!,
                      }),
                    ),
                  );
                }
              }
            }

            return { eventCreated, ticketTypesCreated };
          } catch (error) {
            logger.error('Event creation failed', { error });
            tx.rollback();
            throw error;
          }
        },
      );

      return { eventCreated, ticketTypesCreated };
    }),
  update: permissionProcedure('events:update')
    .input(
      z.object({
        event: eventSchemaZod,
        ticketTypes: ticketTypeSchema.array(),
        organizersInput: organizerSchema.array(),
        sendOrganizerTicketEmail: z.boolean().optional().default(false),
        questions: eventQuestionsSchema,
        /** Versión que tenía el evento al abrir la edición. */
        expectedVersion: z.number().int().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const {
        event,
        ticketTypes,
        organizersInput,
        sendOrganizerTicketEmail,
        questions,
        expectedVersion,
      } = input;
      assertEventDates(event);

      if (
        event.inviteCondition === 'INVITATION' &&
        organizersInput.length === 0
      ) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Debe agregar al menos un organizador para el evento.',
        });
      }

      const eventData = {
        id: event.id,
        name: event.name,
        description: event.description,
        coverImageUrl: event.coverImageUrl,
        videoUrl: event.videoUrl,
        startingDate: toNullableIsoString(event.startingDate),
        endingDate: toNullableIsoString(event.endingDate),
        minAge: event.minAge,
        // isActive no: se cambia desde el listado, y el formulario (que no lo
        // muestra) lo reescribía con el valor de cuando se abrió la pestaña.
        slug: event.slug,
        locationId: event.locationId,
        categoryId: event.categoryId,
        extraTicketData: event.extraTicketData,
        serviceFee: event.serviceFee,
        emailNotification: event.emailNotification,
        ticketSlugVisibleInPdf: event.ticketSlugVisibleInPdf,
        hasSimpleInvitation: event.hasSimpleInvitation,
        allowContactScan: event.allowContactScan,
        descriptionTitleVisible: event.descriptionTitleVisible,
      };

      const { eventUpdated, ticketTypesUpdated } = await ctx.db.transaction(
        async (tx) => {
          try {
            // Una pestaña vieja guardaba el formulario entero encima de los
            // cambios de otra sesión (y borraba los tipos que ella no conocía).
            const [eventUpdated] = await tx
              .update(eventSchema)
              .set({
                ...eventData,
                version: sql`${eventSchema.version} + 1`,
              })
              .where(
                and(
                  eq(eventSchema.id, eventData.id),
                  expectedVersion === undefined
                    ? undefined
                    : eq(eventSchema.version, expectedVersion),
                ),
              )
              .returning();

            if (!eventUpdated) {
              throw new TRPCError({
                code: 'CONFLICT',
                message:
                  'Alguien más (u otra pestaña) cambió este evento mientras lo editabas. Recargá la página para ver los cambios y volvé a aplicar los tuyos.',
              });
            }

            const ticketTypesDB = await tx.query.ticketType.findMany({
              where: eq(ticketType.eventId, eventUpdated.id),
            });
            const deletedTicketTypes = ticketTypesDB
              .filter((type) => !ticketTypes.some((t) => t.id === type.id))
              .filter(
                (type) =>
                  type.name.trim() !== ORGANIZER_TICKET_TYPE_NAME.trim(),
              );
            const deletedTicketTypesIds = deletedTicketTypes.map(
              (type) => type.id,
            );
            if (deletedTicketTypesIds.length > 0) {
              // Antes se borraban también las entradas emitidas, pagas incluidas,
              // y el comprador se quedaba con un QR que ya no existía.
              const emittedByType = await tx
                .select({
                  ticketTypeId: emittedTicket.ticketTypeId,
                  emitted: sql<number>`count(*)::int`,
                })
                .from(emittedTicket)
                .where(
                  inArray(emittedTicket.ticketTypeId, deletedTicketTypesIds),
                )
                .groupBy(emittedTicket.ticketTypeId);
              if (emittedByType.length > 0) {
                const names = emittedByType
                  .map((row) => {
                    const type = deletedTicketTypes.find(
                      (t) => t.id === row.ticketTypeId,
                    );
                    return `«${type?.name}» (${row.emitted})`;
                  })
                  .join(', ');
                throw new TRPCError({
                  code: 'BAD_REQUEST',
                  message: `No se puede borrar un tipo con entradas emitidas: ${names}. Para dejar de venderlo, ocultalo de la web o cerrale la venta.`,
                });
              }

              // Sin entradas sólo quedan reservas del checkout en curso.
              await tx
                .delete(ticketTypePerGroup)
                .where(
                  inArray(
                    ticketTypePerGroup.ticketTypeId,
                    deletedTicketTypesIds,
                  ),
                );
              await tx
                .delete(ticketType)
                .where(inArray(ticketType.id, deletedTicketTypesIds));
            }

            // Bajar el cupo por debajo de lo vendido cerraba la venta sin avisar
            // ('2 de 1, 200 %'). En invitaciones el cupo del tipo no se usa.
            if (eventUpdated.inviteCondition !== 'INVITATION') {
              const keptTypes = ticketTypes.filter(
                (type) =>
                  ticketTypesDB.some((t) => t.id === type.id) &&
                  type.name.trim() !== ORGANIZER_TICKET_TYPE_NAME.trim(),
              );
              if (keptTypes.length > 0) {
                const soldByType = await tx
                  .select({
                    ticketTypeId: emittedTicket.ticketTypeId,
                    sold: sql<number>`count(*)::int`,
                  })
                  .from(emittedTicket)
                  .innerJoin(
                    ticketGroup,
                    eq(emittedTicket.ticketGroupId, ticketGroup.id),
                  )
                  .where(
                    and(
                      inArray(
                        emittedTicket.ticketTypeId,
                        keptTypes.map((type) => type.id),
                      ),
                      inArray(ticketGroup.status, ['PAID', 'FREE']),
                    ),
                  )
                  .groupBy(emittedTicket.ticketTypeId);
                for (const type of keptTypes) {
                  const sold = Number(
                    soldByType.find((row) => row.ticketTypeId === type.id)
                      ?.sold ?? 0,
                  );
                  // Agotado: el cupo queda en lo vendido ahora mismo, no en lo
                  // que se veía al abrir el formulario.
                  if (type.soldOut) type.maxAvailable = sold;
                  if (type.maxAvailable < sold) {
                    throw new TRPCError({
                      code: 'BAD_REQUEST',
                      message: `El cupo de «${type.name}» no puede ser menor a lo ya vendido (${sold}).`,
                    });
                  }
                }
              }
            }

            // Obtener el grupo organizador actual para decrementar correctamente
            let currentOrganizerGroup = await tx.query.ticketGroup.findFirst({
              where: and(
                eq(ticketGroup.eventId, eventUpdated.id),
                eq(ticketGroup.isOrganizerGroup, true),
              ),
            });

            // Obtener organizadores actuales de la base de datos
            const organizersDB = await tx.query.eventXorganizer.findMany({
              where: eq(eventXorganizer.eventId, eventUpdated.id),
            });

            // Obtener conteo real de ticketXorganizer para cada organizador (solo INVITATION)
            // Este será la fuente de verdad para la cantidad de tickets
            const organizerTicketCounts = new Map<string, number>();
            if (event.inviteCondition === 'INVITATION') {
              const countRows = await tx
                .select({
                  organizerId: ticketXorganizer.organizerId,
                  count: sql<number>`cast(count(*) as int)`,
                })
                .from(ticketXorganizer)
                .where(eq(ticketXorganizer.eventId, eventUpdated.id))
                .groupBy(ticketXorganizer.organizerId);
              const countsByOrganizer = new Map(
                countRows.map((row) => [row.organizerId, row.count]),
              );
              for (const org of organizersDB) {
                organizerTicketCounts.set(
                  org.organizerId,
                  countsByOrganizer.get(org.organizerId) ?? 0,
                );
              }
            }

            // === ELIMINAR ORGANIZADORES ===
            // Solo eliminar de eventXorganizer para este evento específico
            const deletedOrganizersIds = organizersDB
              .filter(
                (org) => !organizersInput.some((o) => o.id === org.organizerId),
              )
              .map((org) => org.organizerId);

            if (deletedOrganizersIds.length > 0) {
              // Si es evento de tipo INVITATION, eliminar TicketXOrganizer y emittedTicket
              if (event.inviteCondition === 'INVITATION') {
                // Obtener datos de los organizadores eliminados para buscar sus emittedTickets
                const deletedOrganizers = await tx.query.user.findMany({
                  where: inArray(user.id, deletedOrganizersIds),
                  columns: {
                    id: true,
                    dni: true,
                  },
                });

                // Obtener el tipo de ticket "Organizador"
                const organizerTicketType = ticketTypesDB.find(
                  (tt) => tt.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
                );

                // Eliminar TicketXOrganizer con ticketId null para cada organizador eliminado
                // Primero obtener los TicketXOrganizer para actualizar los ticketGroups
                const ticketGroupsToUpdate = new Map<string, number>();

                for (const organizerId of deletedOrganizersIds) {
                  const ticketXOrgsToDelete =
                    await tx.query.ticketXorganizer.findMany({
                      where: and(
                        eq(ticketXorganizer.eventId, eventUpdated.id),
                        eq(ticketXorganizer.organizerId, organizerId),
                        isNull(ticketXorganizer.ticketId),
                      ),
                    });

                  // Agrupar por ticketGroupId para actualizar los amountTickets
                  for (const ticketXOrg of ticketXOrgsToDelete) {
                    if (ticketXOrg.ticketGroupId) {
                      const currentCount =
                        ticketGroupsToUpdate.get(ticketXOrg.ticketGroupId) || 0;
                      ticketGroupsToUpdate.set(
                        ticketXOrg.ticketGroupId,
                        currentCount + 1,
                      );
                    }
                  }

                  // Eliminar los TicketXOrganizer
                  await tx
                    .delete(ticketXorganizer)
                    .where(
                      and(
                        eq(ticketXorganizer.eventId, eventUpdated.id),
                        eq(ticketXorganizer.organizerId, organizerId),
                        isNull(ticketXorganizer.ticketId),
                      ),
                    );
                }

                // Actualizar amountTickets de los ticketGroups afectados
                for (const [
                  ticketGroupId,
                  deletedCount,
                ] of ticketGroupsToUpdate.entries()) {
                  const group = await tx.query.ticketGroup.findFirst({
                    where: eq(ticketGroup.id, ticketGroupId),
                  });

                  if (group) {
                    await tx
                      .update(ticketGroup)
                      .set({
                        amountTickets: Math.max(
                          0,
                          group.amountTickets - deletedCount,
                        ),
                      })
                      .where(eq(ticketGroup.id, ticketGroupId));
                  }
                }

                // Eliminar emittedTicket de cada organizador eliminado
                if (organizerTicketType && currentOrganizerGroup) {
                  for (const deletedOrg of deletedOrganizers) {
                    const organizerEmittedTicket =
                      await tx.query.emittedTicket.findFirst({
                        where: and(
                          eq(emittedTicket.eventId, eventUpdated.id),
                          eq(emittedTicket.dni, deletedOrg.dni),
                          eq(
                            emittedTicket.ticketTypeId,
                            organizerTicketType.id,
                          ),
                          eq(
                            emittedTicket.ticketGroupId,
                            currentOrganizerGroup.id,
                          ),
                        ),
                      });

                    if (organizerEmittedTicket) {
                      await tx
                        .delete(emittedTicket)
                        .where(eq(emittedTicket.id, organizerEmittedTicket.id));
                    }
                  }

                  // Actualizar amountTickets del grupo de organizadores
                  const currentCount = deletedOrganizers.length;
                  await tx
                    .update(ticketGroup)
                    .set({
                      amountTickets: Math.max(
                        0,
                        (currentOrganizerGroup.amountTickets ?? 0) -
                          currentCount,
                      ),
                    })
                    .where(eq(ticketGroup.id, currentOrganizerGroup.id));
                }
              }

              // Eliminar SOLO de EventXOrganizer para este evento específico
              await tx
                .delete(eventXorganizer)
                .where(
                  and(
                    eq(eventXorganizer.eventId, eventUpdated.id),
                    inArray(eventXorganizer.organizerId, deletedOrganizersIds),
                  ),
                );
            }

            // === AGREGAR ORGANIZADORES ===
            const addedOrganizersIds = organizersInput
              .filter(
                (o) => !organizersDB.some((org) => org.organizerId === o.id),
              )
              .map((o) => o.id);

            if (addedOrganizersIds.length > 0 && !currentOrganizerGroup) {
              const [newOrganizerGroup] = await tx
                .insert(ticketGroup)
                .values({
                  eventId: eventUpdated.id,
                  status: 'FREE',
                  amountTickets: addedOrganizersIds.length,
                  isOrganizerGroup: true,
                })
                .returning();
              currentOrganizerGroup = newOrganizerGroup;
            }

            // Agregar organizadores según el modo
            if (addedOrganizersIds.length > 0) {
              const addedOrganizers = await tx.query.user.findMany({
                where: inArray(user.id, addedOrganizersIds),
              });

              // Obtener o crear tipo de ticket organizador
              let organizerTicketType = ticketTypesDB.find(
                (tt) => tt.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
              );
              if (!organizerTicketType) {
                const [createdOrganizerTicketType] = await tx
                  .insert(ticketType)
                  .values({
                    name: ORGANIZER_TICKET_TYPE_NAME,
                    description: 'Tickets para los organizadores',
                    price: 0,
                    maxAvailable: organizersInput.length,
                    maxPerPurchase: 1,
                    category: 'FREE',
                    lowStockThreshold: null,
                    maxSellDate: null,
                    scanLimit: null,
                    visibleInWeb: false,
                    slug: generateSlug(ORGANIZER_TICKET_TYPE_NAME),
                    eventId: eventUpdated.id,
                    startingDate: eventUpdated.startingDate ?? null,
                    sortOrder:
                      Math.max(...ticketTypesDB.map((tt) => tt.sortOrder), 0) +
                      1,
                  })
                  .returning();

                organizerTicketType = createdOrganizerTicketType;
              }

              if (event.inviteCondition === 'TRADITIONAL') {
                // Modo TRADITIONAL: crear EventXOrganizer con discountPercentage
                await tx.insert(eventXorganizer).values(
                  addedOrganizersIds.map((id) => ({
                    eventId: eventUpdated.id,
                    organizerId: id,
                    discountPercentage:
                      (
                        organizersInput.find(
                          (o) => 'discountPercentage' in o && o.id === id,
                        ) as { discountPercentage: number }
                      )?.discountPercentage ?? null,
                    ticketAmount: null,
                  })),
                );

                // Actualizar grupo de organizadores
                const [updatedTicketGroup] = await tx
                  .update(ticketGroup)
                  .set({
                    amountTickets:
                      (currentOrganizerGroup?.amountTickets ?? 0) +
                      addedOrganizersIds.length,
                  })
                  .where(eq(ticketGroup.id, currentOrganizerGroup!.id))
                  .returning();

                // Crear entradas de organizador
                const organizerShortIds = await allocateEmittedTicketShortIds(
                  tx,
                  eventUpdated.id,
                  addedOrganizers.length,
                );
                const emittedTickets = await tx
                  .insert(emittedTicket)
                  .values(
                    addedOrganizers.map((org, idx) => ({
                      ticketGroupId: updatedTicketGroup.id,
                      fullName: org.fullName,
                      dni: org.dni,
                      mail: org.email,
                      gender: org.gender,
                      phoneNumber: org.phoneNumber,
                      birthDate: org.birthDate,
                      instagram: org.instagram,
                      slug: generateSlug(
                        `${ORGANIZER_TICKET_TYPE_NAME} ${organizersDB.length + idx}`,
                      ),
                      ticketTypeId: organizerTicketType.id,
                      eventId: eventUpdated.id,
                      shortId: organizerShortIds[idx]!,
                    })),
                  )
                  .returning();

                // Enviar emails con PDFs (solo si sendOrganizerTicketEmail)
                if (sendOrganizerTicketEmail) {
                  const eventLocation = eventUpdated.locationId
                    ? await tx.query.location.findFirst({
                        where: eq(locationSchema.id, eventUpdated.locationId),
                        columns: {
                          name: true,
                          address: true,
                          googleMapsUrl: true,
                        },
                      })
                    : null;
                  for (const org of addedOrganizers) {
                    const emittedTicket = emittedTickets.find(
                      (et) => et.dni === org.dni,
                    );
                    if (!emittedTicket) {
                      throw new Error('Ticket no encontrado');
                    }
                    const pdf = await generatePdf(
                      {
                        id: emittedTicket.id,
                        invitedBy: '-',
                        slug: emittedTicket.slug,
                        eventName: eventUpdated.name,
                        startingDate: organizerTicketType.startingDate,
                        eventStartingDate: eventUpdated.startingDate,
                        fullName: org.fullName,
                        dni: org.dni,
                        createdAt: emittedTicket.createdAt,
                        ticketType: organizerTicketType.name,
                        eventLocation: eventLocation?.address ?? '-',
                        ticketSlugVisibleInPdf:
                          eventUpdated.ticketSlugVisibleInPdf,
                        pdfTemplate: eventUpdated.ticketPdfTemplate,
                      },
                      ctx.instance,
                    );
                    await sendOrganizerTicketMail(ctx.instance, {
                      to: org.email,
                      recipientName: org.fullName,
                      event: {
                        name: eventUpdated.name,
                        startsAt: eventUpdated.startingDate,
                        location: eventLocation ?? null,
                      },
                      ticket: {
                        id: emittedTicket.id,
                        typeName: organizerTicketType.name,
                      },
                      pdf,
                    });
                  }
                }
              } else if (event.inviteCondition === 'INVITATION') {
                // Modo INVITATION: crear EventXOrganizer, TicketsXOrganizer y entrada de organizador
                for (const addedOrganizerId of addedOrganizersIds) {
                  const organizerInput = organizersInput.find(
                    (o) => o.id === addedOrganizerId,
                  );
                  if (!organizerInput) continue;

                  const ticketAmount =
                    'ticketAmount' in organizerInput &&
                    organizerInput.ticketAmount !== null
                      ? organizerInput.ticketAmount
                      : 0;

                  const org = addedOrganizers.find(
                    (o) => o.id === addedOrganizerId,
                  );
                  if (!org) continue;

                  // Crear EventXOrganizer
                  await tx.insert(eventXorganizer).values({
                    eventId: eventUpdated.id,
                    organizerId: addedOrganizerId,
                    discountPercentage: null,
                    ticketAmount: ticketAmount,
                  });

                  // Crear entrada de organizador (emittedTicket)
                  const [updatedTicketGroup] = await tx
                    .update(ticketGroup)
                    .set({
                      amountTickets:
                        (currentOrganizerGroup?.amountTickets ?? 0) + 1,
                    })
                    .where(eq(ticketGroup.id, currentOrganizerGroup!.id))
                    .returning();

                  const [organizerEmittedShortId] =
                    await allocateEmittedTicketShortIds(tx, eventUpdated.id, 1);
                  const [organizerEmittedTicket] = await tx
                    .insert(emittedTicket)
                    .values({
                      fullName: org.fullName,
                      dni: org.dni,
                      mail: org.email,
                      gender: org.gender,
                      phoneNumber: org.phoneNumber,
                      birthDate: org.birthDate,
                      instagram: org.instagram,
                      slug: generateSlug(
                        `${ORGANIZER_TICKET_TYPE_NAME} ${organizersDB.length + addedOrganizersIds.indexOf(addedOrganizerId)}`,
                      ),
                      ticketTypeId: organizerTicketType.id,
                      ticketGroupId: updatedTicketGroup.id,
                      eventId: eventUpdated.id,
                      shortId: organizerEmittedShortId!,
                    })
                    .returning({
                      id: emittedTicket.id,
                    });

                  // Enviar email con PDF
                  const organizerEmittedTicketFull =
                    await tx.query.emittedTicket.findFirst({
                      where: eq(emittedTicket.id, organizerEmittedTicket.id),
                      with: {
                        ticketType: true,
                        event: {
                          columns: {
                            name: true,
                            startingDate: true,
                            ticketSlugVisibleInPdf: true,
                            ticketPdfTemplate: true,
                          },
                          with: {
                            location: true,
                          },
                        },
                      },
                    });

                  if (sendOrganizerTicketEmail && organizerEmittedTicketFull) {
                    const pdf = await generatePdf(
                      {
                        id: organizerEmittedTicketFull.id,
                        invitedBy: '-',
                        slug: organizerEmittedTicketFull.slug,
                        eventName: organizerEmittedTicketFull.event.name,
                        startingDate:
                          organizerEmittedTicketFull.ticketType.startingDate,
                        eventStartingDate:
                          organizerEmittedTicketFull.event.startingDate,
                        eventLocation:
                          organizerEmittedTicketFull.event.location?.address ??
                          '-',
                        fullName: organizerEmittedTicketFull.fullName,
                        dni: organizerEmittedTicketFull.dni,
                        createdAt: organizerEmittedTicketFull.createdAt,
                        ticketType: organizerEmittedTicketFull.ticketType.name,
                        ticketSlugVisibleInPdf:
                          organizerEmittedTicketFull.event
                            .ticketSlugVisibleInPdf,
                        pdfTemplate:
                          organizerEmittedTicketFull.event.ticketPdfTemplate,
                      },
                      ctx.instance,
                    );

                    await sendOrganizerTicketMail(ctx.instance, {
                      to: org.email,
                      recipientName: organizerEmittedTicketFull.fullName,
                      event: {
                        name: organizerEmittedTicketFull.event.name,
                        startsAt: organizerEmittedTicketFull.event.startingDate,
                        location: organizerEmittedTicketFull.event.location,
                      },
                      ticket: {
                        id: organizerEmittedTicketFull.id,
                        typeName: organizerEmittedTicketFull.ticketType.name,
                      },
                      pdf,
                    });
                  }

                  // Crear TicketGroup para este organizador y TicketsXOrganizer
                  if (ticketAmount > 0) {
                    const [thisOrganizerTicketGroup] = await tx
                      .insert(ticketGroup)
                      .values({
                        eventId: eventUpdated.id,
                        status: 'FREE',
                        amountTickets: ticketAmount,
                      })
                      .returning();

                    const shortIds = await allocateTicketXOrganizerShortIds(
                      tx,
                      eventUpdated.id,
                      ticketAmount,
                    );

                    // Crear registros TicketsXOrganizer con ticketId null
                    await insertInvitationCodes(
                      tx,
                      Array.from({ length: ticketAmount }).map((_, i) => ({
                        eventId: eventUpdated.id,
                        organizerId: addedOrganizerId,
                        ticketGroupId: thisOrganizerTicketGroup.id,
                        shortId: shortIds[i]!,
                      })),
                    );
                  }
                }
              }
            }

            // === ACTUALIZAR CANTIDAD DE TICKETS DE ORGANIZADORES EXISTENTES (SOLO INVITATION) ===
            if (event.inviteCondition === 'INVITATION') {
              // Encontrar organizadores que ya existen pero con cantidad de tickets cambiada
              for (const organizerInput of organizersInput) {
                if (!('ticketAmount' in organizerInput)) continue;

                const existingOrganizer = organizersDB.find(
                  (org) => org.organizerId === organizerInput.id,
                );

                if (!existingOrganizer) continue; // Ya se procesó como nuevo

                const newTicketAmount =
                  organizerInput.ticketAmount !== null
                    ? organizerInput.ticketAmount
                    : 0;

                // Obtener la cantidad actual contando los ticketXorganizer reales
                const currentTicketAmount =
                  organizerTicketCounts.get(organizerInput.id) ?? 0;

                if (newTicketAmount !== currentTicketAmount) {
                  // Contar TicketsXOrganizer con ticketId no null (tickets ya usados/emitidos)
                  const [{ usedTicketsCount }] = await tx
                    .select({
                      usedTicketsCount: sql<number>`cast(count(*) as int)`,
                    })
                    .from(ticketXorganizer)
                    .where(
                      and(
                        eq(ticketXorganizer.eventId, eventUpdated.id),
                        eq(ticketXorganizer.organizerId, organizerInput.id),
                        not(isNull(ticketXorganizer.ticketId)),
                      ),
                    );

                  // La nueva cantidad no puede ser menor a la cantidad de tickets ya usados
                  if (newTicketAmount < usedTicketsCount) {
                    const organizerUser = await tx.query.user.findFirst({
                      where: eq(user.id, organizerInput.id),
                      columns: {
                        fullName: true,
                      },
                    });

                    throw new TRPCError({
                      code: 'BAD_REQUEST',
                      message: `No se puede reducir la cantidad de tickets del organizador ${organizerUser?.fullName || organizerInput.id} a ${newTicketAmount} porque ya se han emitido ${usedTicketsCount} tickets. La cantidad mínima permitida es ${usedTicketsCount}.`,
                    });
                  }

                  // Actualizar ticketAmount en EventXOrganizer
                  await tx
                    .update(eventXorganizer)
                    .set({
                      ticketAmount: newTicketAmount,
                    })
                    .where(
                      and(
                        eq(eventXorganizer.eventId, eventUpdated.id),
                        eq(eventXorganizer.organizerId, organizerInput.id),
                      ),
                    );

                  // Contar registros TicketsXOrganizer existentes con ticketId null.
                  // Se eliminan primero los no compartidos y, entre esos, los más
                  // antiguos: borrar un link ya mandado deja a alguien sin entrada.
                  const existingTicketXOrganizers =
                    await tx.query.ticketXorganizer.findMany({
                      where: and(
                        eq(ticketXorganizer.eventId, eventUpdated.id),
                        eq(ticketXorganizer.organizerId, organizerInput.id),
                        isNull(ticketXorganizer.ticketId),
                      ),
                      orderBy: [
                        asc(ticketXorganizer.shared),
                        asc(ticketXorganizer.createdAt),
                      ],
                    });

                  const difference = newTicketAmount - currentTicketAmount;

                  if (difference < 0) {
                    // Baja la cantidad: eliminar los primeros n registros
                    const toDelete = existingTicketXOrganizers.slice(
                      0,
                      Math.abs(difference),
                    );

                    // En tandas: de a uno eran mil idas y vueltas con los tickets bloqueados.
                    await deleteInvitationCodes(
                      tx,
                      eventUpdated.id,
                      toDelete.map((ticketXOrg) => ticketXOrg.code),
                    );
                    await decrementTicketGroupAmounts(
                      tx,
                      countCodesByTicketGroup(toDelete),
                    );
                  } else if (difference > 0) {
                    // Sube la cantidad: crear registros faltantes
                    // Buscar el ticketGroup del organizador a través de ticketXOrganizers existentes
                    const existingTicketXOrg = existingTicketXOrganizers[0];
                    let organizerTicketGroup;

                    if (existingTicketXOrg?.ticketGroupId) {
                      // Si hay ticketXOrganizers existentes, usar su ticketGroup
                      organizerTicketGroup =
                        await tx.query.ticketGroup.findFirst({
                          where: eq(
                            ticketGroup.id,
                            existingTicketXOrg.ticketGroupId,
                          ),
                        });

                      if (organizerTicketGroup) {
                        await tx
                          .update(ticketGroup)
                          .set({
                            amountTickets:
                              organizerTicketGroup.amountTickets + difference,
                          })
                          .where(eq(ticketGroup.id, organizerTicketGroup.id));
                      }
                    }

                    // Si no hay ticketGroup existente, crear uno nuevo
                    if (!organizerTicketGroup) {
                      const [newTicketGroup] = await tx
                        .insert(ticketGroup)
                        .values({
                          eventId: eventUpdated.id,
                          status: 'FREE',
                          amountTickets: difference,
                        })
                        .returning();
                      organizerTicketGroup = newTicketGroup;
                    }

                    const shortIds = await allocateTicketXOrganizerShortIds(
                      tx,
                      eventUpdated.id,
                      difference,
                    );

                    // Crear los registros faltantes
                    await insertInvitationCodes(
                      tx,
                      Array.from({ length: difference }).map((_, i) => ({
                        eventId: eventUpdated.id,
                        organizerId: organizerInput.id,
                        ticketGroupId: organizerTicketGroup.id,
                        shortId: shortIds[i]!,
                      })),
                    );
                  }
                }
              }
            }

            // === ACTUALIZAR discountPercentage DE ORGANIZADORES EXISTENTES (SOLO TRADITIONAL) ===
            if (event.inviteCondition === 'TRADITIONAL') {
              // Encontrar organizadores que ya existen pero con discountPercentage cambiado
              for (const organizerInput of organizersInput) {
                if (!('discountPercentage' in organizerInput)) continue;

                const existingOrganizer = organizersDB.find(
                  (org) => org.organizerId === organizerInput.id,
                );

                if (!existingOrganizer) continue; // Ya se procesó como nuevo

                const newDiscountPercentage =
                  organizerInput.discountPercentage !== null &&
                  organizerInput.discountPercentage !== undefined
                    ? organizerInput.discountPercentage
                    : null;

                // Solo actualizar si el discountPercentage cambió
                if (
                  existingOrganizer.discountPercentage !== newDiscountPercentage
                ) {
                  await tx
                    .update(eventXorganizer)
                    .set({
                      discountPercentage: newDiscountPercentage,
                    })
                    .where(
                      and(
                        eq(eventXorganizer.eventId, eventUpdated.id),
                        eq(eventXorganizer.organizerId, organizerInput.id),
                      ),
                    );
                }
              }
            }

            // === ACTUALIZAR CANTIDAD DE TICKETS DEL TIPO ORGANIZADOR ===
            // Siempre actualizar la cantidad de tickets del tipo ORGANIZER_TICKET_TYPE_NAME
            // con la cantidad total de organizadores
            const organizerTicketType = ticketTypesDB.find(
              (tt) => tt.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
            );

            if (organizerTicketType) {
              await tx
                .update(ticketType)
                .set({
                  maxAvailable: organizersInput.length,
                })
                .where(eq(ticketType.id, organizerTicketType.id));
            }

            const uniqueSlugsById = getUniqueTicketTypeSlugsById(ticketTypes);
            const temporarySortBase =
              (ticketTypes.length + ticketTypesDB.length + 5) * 1000;

            // Avoid transient unique collisions while creating/reordering.
            await tx
              .update(ticketType)
              .set({
                sortOrder: sql`${ticketType.sortOrder} + ${temporarySortBase}`,
              })
              .where(eq(ticketType.eventId, eventUpdated.id));

            const ticketTypesUpdated: TicketType[] = [];

            // El ticket único de una invitación no tiene fecha propia: sigue a la del evento.
            const startingDateForTicketType = (type: {
              name: string;
              startingDate?: Date | null;
            }) => {
              if (
                eventUpdated.inviteCondition === 'INVITATION' &&
                type.name.trim() !== ORGANIZER_TICKET_TYPE_NAME.trim()
              ) {
                return eventUpdated.startingDate;
              }
              return type.startingDate?.toISOString() ?? null;
            };

            for (const [index, type] of ticketTypes.entries()) {
              // eslint-disable-next-line no-unused-vars, @typescript-eslint/no-unused-vars
              const { id, organizers, soldOut, ...rest } = type;
              const ticketTypeSlug = uniqueSlugsById.get(type.id)!;
              const temporarySortOrder = -(temporarySortBase + index + 1);
              const existsInDb = ticketTypesDB.some((t) => t.id === type.id);

              if (existsInDb) {
                const [updated] = await tx
                  .update(ticketType)
                  .set({
                    ...rest,
                    maxSellDate: type.maxSellDate?.toISOString() ?? null,
                    startingDate: startingDateForTicketType(type),
                    scanLimit: type.scanLimit?.toISOString() ?? null,
                    sortOrder: temporarySortOrder,
                    slug: ticketTypeSlug,
                    eventId: eventUpdated.id,
                  })
                  .where(eq(ticketType.id, type.id))
                  .returning();

                // Actualizar organizadores específicos del ticketType
                // Primero eliminar los existentes
                await tx
                  .delete(ticketTypeXOrganizers)
                  .where(eq(ticketTypeXOrganizers.a, type.id));

                // Luego insertar los nuevos
                if (organizers && organizers.length > 0) {
                  await tx.insert(ticketTypeXOrganizers).values(
                    organizers.map((organizerId) => ({
                      a: type.id,
                      b: organizerId,
                    })),
                  );
                }

                if (updated) ticketTypesUpdated.push(updated);
                continue;
              }

              const [created] = await tx
                .insert(ticketType)
                .values({
                  ...rest,
                  maxSellDate: type.maxSellDate?.toISOString() ?? null,
                  startingDate: startingDateForTicketType(type),
                  scanLimit: type.scanLimit?.toISOString() ?? null,
                  sortOrder: temporarySortOrder,
                  slug: ticketTypeSlug,
                  eventId: eventUpdated.id,
                })
                .returning();

              // Insertar organizadores específicos para el nuevo ticketType
              if (organizers && organizers.length > 0 && created) {
                await tx.insert(ticketTypeXOrganizers).values(
                  organizers.map((organizerId) => ({
                    a: created.id,
                    b: organizerId,
                  })),
                );
              }

              if (created) ticketTypesUpdated.push(created);
            }

            // Normalize to 1..N and include edge-cases not present in payload.
            const allEventTicketTypes = await tx.query.ticketType.findMany({
              where: eq(ticketType.eventId, eventUpdated.id),
            });
            const updatedIds = new Set(ticketTypesUpdated.map((tt) => tt.id));
            const remainingIds = allEventTicketTypes
              .filter((tt) => !updatedIds.has(tt.id))
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((tt) => tt.id);
            const finalIdsInOrder = [
              ...ticketTypesUpdated.map((tt) => tt.id),
              ...remainingIds,
            ];

            for (const [index, ticketTypeId] of finalIdsInOrder.entries()) {
              await tx
                .update(ticketType)
                .set({ sortOrder: index + 1 })
                .where(eq(ticketType.id, ticketTypeId));
            }

            await tx
              .delete(eventXUser)
              .where(eq(eventXUser.a, eventUpdated.id));

            if (event.authorizedUsers.length !== 0) {
              await tx.insert(eventXUser).values(
                event.authorizedUsers.map((user) => ({
                  a: eventUpdated.id,
                  b: user.id,
                })),
              );
            }

            // Las preguntas se manejan con soft-delete para no borrar las
            // respuestas ya emitidas (TicketGroupAnswer).
            const questionsDB = await tx.query.eventQuestion.findMany({
              where: eq(eventQuestion.eventId, eventUpdated.id),
            });
            const inputQuestionIds = new Set(
              questions
                .map((question) => question.id)
                .filter((id): id is string => Boolean(id)),
            );

            // Marcar como eliminadas las preguntas activas que ya no están
            const questionsToSoftDelete = questionsDB
              .filter((question) => !question.isDeleted)
              .filter((question) => !inputQuestionIds.has(question.id))
              .map((question) => question.id);
            if (questionsToSoftDelete.length > 0) {
              await tx
                .update(eventQuestion)
                .set({ isDeleted: true })
                .where(inArray(eventQuestion.id, questionsToSoftDelete));
            }

            // Actualizar preguntas existentes y crear las nuevas
            for (const [index, question] of questions.entries()) {
              if (question.id && inputQuestionIds.has(question.id)) {
                await tx
                  .update(eventQuestion)
                  .set({
                    text: question.text,
                    isRequired: question.isRequired,
                    sortOrder: index,
                    isDeleted: false,
                  })
                  .where(eq(eventQuestion.id, question.id));
              } else {
                await tx.insert(eventQuestion).values({
                  text: question.text,
                  isRequired: question.isRequired,
                  sortOrder: index,
                  eventId: eventUpdated.id,
                });
              }
            }

            return { eventUpdated, ticketTypesUpdated };
          } catch (error) {
            // Drizzle hace rollback automáticamente cuando se lanza un error
            // Si el error es un TRPCError, lo propagamos tal cual para mantener el mensaje
            if (error instanceof TRPCError) {
              // Los rechazos esperados (pestaña vieja, tipo con ventas) no son errores del servidor.
              if (error.code === 'INTERNAL_SERVER_ERROR') {
                logger.error('Event update failed', { error });
              }
              throw error;
            }
            logger.error('Event update failed', { error });
            // Si es otro tipo de error, lo convertimos en un TRPCError
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message:
                error instanceof Error
                  ? error.message
                  : 'Error al actualizar el evento',
            });
          }
        },
      );

      revalidatePath(`/admin/event/edit/${event.slug}`);
      revalidatePath('/admin/event');

      return { eventUpdated, ticketTypesUpdated };
    }),
  getDuplicateSlugSuggestion: permissionProcedure('events:duplicate')
    .input(eventSchemaZod.shape.id)
    .query(async ({ ctx, input }) => {
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input),
        columns: { name: true },
      });
      if (!event) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Evento no encontrado',
        });
      }
      return getUniqueEventSlug(ctx.db, event.name);
    }),
  duplicate: permissionProcedure('events:duplicate')
    .input(
      z.object({
        id: eventSchemaZod.shape.id,
        slug: z
          .string()
          .trim()
          .min(1, 'El link no puede estar vacío')
          .max(100, 'El link es demasiado largo')
          .regex(
            /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
            'El link sólo puede tener letras minúsculas, números y guiones',
          ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const slugTaken = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.slug, input.slug),
        columns: { id: true },
      });
      if (slugTaken) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Ya hay un evento con ese link. Elegí otro.',
        });
      }

      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input.id),
        columns: {
          id: false,
        },
        with: {
          ticketTypes: true,
          eventQuestions: {
            where: eq(eventQuestion.isDeleted, false),
            orderBy: [
              asc(eventQuestion.sortOrder),
              asc(eventQuestion.createdAt),
            ],
          },
        },
      });

      if (!event) throw 'Evento no encontrado';

      const eventSlug = input.slug;

      const newEvent = await ctx.db.transaction(async (tx) => {
        try {
          const { eventQuestions, ...eventData } = event;
          const [newEvent] = await tx
            .insert(eventSchema)
            .values({
              ...eventData,
              slug: eventSlug,
              name: `${event.name} (copia)`,
              isActive: false,
              sortOrder: null,
            })
            .returning();

          const uniqueTicketTypeSlugsById = getUniqueTicketTypeSlugsById(
            event.ticketTypes,
          );

          const ticketTypesDuplicated = await Promise.all(
            event.ticketTypes.map(async ({ id, ...type }) => {
              const ticketTypeSlug = uniqueTicketTypeSlugsById.get(id)!;
              return {
                ...type,
                slug: ticketTypeSlug,
                eventId: newEvent.id,
              };
            }),
          );

          await tx.insert(ticketType).values(ticketTypesDuplicated);

          if (eventQuestions.length > 0) {
            await tx.insert(eventQuestion).values(
              eventQuestions.map((question, index) => ({
                text: question.text,
                isRequired: question.isRequired,
                sortOrder: index,
                eventId: newEvent.id,
              })),
            );
          }
        } catch (error) {
          logger.error('Event duplication failed', { error });
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Error al duplicar evento',
          });
        }
      });

      revalidatePath(`/admin/event`);

      return newEvent;
    }),
  generatePresentismoOrderNamePDF: permissionProcedure('events:export')
    .input(
      z.object({
        eventId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { eventId } = input;
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, eventId),
        with: {
          ticketTypes: true,
          location: {
            columns: {
              address: true,
            },
          },
          ticketGroups: {
            with: {
              emittedTickets: {
                with: {
                  ticketType: true,
                },
              },
              user: {
                columns: {
                  fullName: true,
                },
              },
            },
          },
        },
      });

      if (!event) throw 'Evento no encontrado';

      const tickets = event.ticketGroups
        .flatMap((group) =>
          group.emittedTickets.map((ticket) => ({
            ...ticket,
            invitedBy: group.user?.fullName ?? '-',
          })),
        )
        .sort((a, b) => a.fullName.localeCompare(b.fullName));

      const pdfData: PDFDataOrderName = [
        {
          qr: `${ctx.instance.publicUrl}/admin/event/${event.slug}`,
          ubicacion: event.location?.address ?? '-',
          nombre: event.name,
          fecha: event.startingDate
            ? formatInTimeZone(
                event.startingDate,
                'America/Argentina/Buenos_Aires',
                'dd/MM/yyyy',
              )
            : 'Sin fecha',
          datos: tickets.map((ticket) => [
            ticket.fullName,
            ticket.ticketType.name,
            ticket.phoneNumber,
            ticket.dni,
            ticket.invitedBy || '-',
            ticket.scanned ? '☑' : '☐',
          ]),
          entradasVendidas: `${tickets.length} de ${event.ticketTypes.reduce(
            (acc, ticketType) => acc + ticketType.maxAvailable,
            0,
          )}`,
        },
      ];

      const plugins = {
        qrcode: barcodes.qrcode,
        text,
        line,
        table,
      };

      const { fontBold, fontSemiBold, fontLight, fontSymbols } =
        await getDMSansFonts();

      const font: Font = {
        'DMSans-Bold': {
          data: fontBold, // Provide the buffer instead of a string path
        },
        'DMSans-SemiBold': {
          data: fontSemiBold, // Provide the buffer instead of a string path
          fallback: true,
        },
        'DMSans-Light': {
          data: fontLight, // Provide the buffer instead of a string path
        },
        Symbols: {
          data: fontSymbols, // Provide the buffer instead of a string path
        },
      };

      try {
        const pdf = await generate({
          template: presentismoPDFSchema(
            ctx.instance.hue,
            ctx.instance.saturation,
          ),
          inputs: pdfData,
          plugins,
          options: {
            font,
          },
        });
        return pdf;
      } catch (error) {
        throw error;
      }
    }),
  exportXlsxByTicketType: permissionProcedure('events:export')
    .input(z.string())
    .mutation(async ({ ctx, input }) => {
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input),
        with: {
          ticketTypes: true,
        },
      });

      if (!event) {
        throw 'Evento no encontrado';
      }

      const tickets = await ctx.db.query.emittedTicket.findMany({
        where: eq(emittedTicket.eventId, input),
        with: {
          ticketType: true,
          ticketGroup: {
            with: {
              user: {
                columns: {
                  fullName: true,
                },
              },
            },
          },
        },
      });

      const grouped: Record<string, typeof tickets> = {};
      for (const t of tickets) {
        const key = t.ticketType?.name ?? 'Sin tipo';
        if (!grouped[key]) grouped[key] = [] as typeof tickets;
        grouped[key].push(t);
      }

      const wb = XLSX.utils.book_new();

      for (const ticketType of event.ticketTypes) {
        const typeName = ticketType.name;
        const rows = grouped[typeName] || [];

        const headers = [
          'DNI/Pasaporte',
          'Nombre',
          'Mail',
          'Teléfono',
          'Instagram',
          'Género',
          'Fecha de Nacimiento',
          'Fecha de Emisión',
          'Ingresó',
          'Invitado por',
        ];
        const aoa = [
          headers,
          ...rows.map((t) => [
            t.dni,
            t.fullName,
            t.mail,
            t.phoneNumber ?? '',
            t.instagram ?? '',
            t.gender
              ? (genderTranslation[
                  t.gender as keyof typeof genderTranslation
                ] ?? t.gender)
              : '',
            t.birthDate
              ? (tryDateOnlyToLocalDate(t.birthDate) ?? t.birthDate)
              : '',
            t.createdAt ? new Date(t.createdAt) : '',
            t.scanned ? 'Sí' : 'No',
            t.ticketGroup.user?.fullName ?? '-',
          ]),
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        XLSX.utils.book_append_sheet(wb, ws, typeName.slice(0, 31));
      }

      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      return new Uint8Array(out as ArrayBuffer);
    }),
  /** Asistentes del evento en el formato de la importación de organizadores. */
  exportForImport: permissionProcedure('events:export')
    .input(z.string())
    .mutation(async ({ ctx, input }) => {
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input),
        columns: { id: true },
      });

      if (!event) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Evento no encontrado',
        });
      }

      const tickets = await ctx.db.query.emittedTicket.findMany({
        where: eq(emittedTicket.eventId, input),
        columns: {
          fullName: true,
          mail: true,
          dni: true,
          gender: true,
          birthDate: true,
          phoneNumber: true,
          instagram: true,
        },
        orderBy: asc(emittedTicket.createdAt),
      });

      const ws = XLSX.utils.aoa_to_sheet([
        IMPORT_HEADERS,
        ...buildImportRows(tickets),
      ]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Usuarios');

      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      return new Uint8Array(out as ArrayBuffer);
    }),
  generatePresentismoGroupedTicketTypePDF: permissionProcedure('events:export')
    .input(z.object({ eventId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { eventId } = input;
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, eventId),
        with: {
          ticketTypes: true,
          location: {
            columns: {
              address: true,
            },
          },
          ticketGroups: {
            with: {
              emittedTickets: {
                with: {
                  ticketType: true,
                },
              },
              user: {
                columns: {
                  fullName: true,
                },
              },
            },
          },
        },
      });

      if (!event) throw 'Evento no encontrado';

      const tickets = event.ticketTypes.map((ticketType) => {
        return {
          ticketType: ticketType.name,
          tickets: event.ticketGroups
            .flatMap((group) =>
              group.emittedTickets.map((ticket) => ({
                ...ticket,
                invitedBy: group.user?.fullName ?? '-',
              })),
            )
            .filter((ticket) => ticket.ticketType.id === ticketType.id)
            .sort((a, b) => a.fullName.localeCompare(b.fullName)),
        };
      });

      const pdfData: PDFDataGroupedTicketType = [
        {
          qr: `${ctx.instance.publicUrl}/admin/event/${event.slug}`,
          ubicacion: event.location?.address ?? '-',
          nombre: event.name,
          fecha: event.startingDate
            ? formatInTimeZone(
                event.startingDate,
                'America/Argentina/Buenos_Aires',
                'dd/MM/yyyy',
              )
            : 'Sin fecha',
          ...tickets.reduce(
            (acc, ticket) => {
              acc[`datos_${ticket.ticketType}`] = ticket.tickets.map(
                (ticket) => [
                  ticket.fullName,
                  ticket.ticketType.name,
                  ticket.phoneNumber,
                  ticket.dni,
                  ticket.invitedBy || '-',
                  ticket.scanned ? '☑' : '☐',
                ],
              );
              return acc;
            },
            {} as Record<
              `datos_${string}`,
              [string, string, string, string, string, string][]
            >,
          ),
          ...tickets.reduce(
            (acc, ticket) => {
              acc[`tipo_entrada_${ticket.ticketType}`] =
                `Tipo de ticket: ${ticket.ticketType}`;
              return acc;
            },
            {} as Record<`tipo_entrada_${string}`, string>,
          ),
          entradasVendidas: `${tickets.reduce(
            (acc, ticket) => acc + ticket.tickets.length,
            0,
          )} de ${event.ticketTypes.reduce(
            (acc, ticketType) => acc + ticketType.maxAvailable,
            0,
          )}`,
        },
      ];

      const { fontBold, fontSemiBold, fontLight, fontSymbols } =
        await getDMSansFonts();

      const font: Font = {
        'DMSans-Bold': {
          data: fontBold, // Provide the buffer instead of a string path
        },
        'DMSans-SemiBold': {
          data: fontSemiBold, // Provide the buffer instead of a string path
          fallback: true,
        },
        'DMSans-Light': {
          data: fontLight, // Provide the buffer instead of a string path
        },
        Symbols: {
          data: fontSymbols, // Provide the buffer instead of a string path
        },
      };

      const plugins = {
        qrcode: barcodes.qrcode,
        text,
        line,
        table,
      };

      try {
        const pdf = await generate({
          template: presentismoPDFSchemaGroupedTicketType(
            tickets,
            ctx.instance.hue,
            ctx.instance.saturation,
          ),
          inputs: pdfData,
          plugins,
          options: {
            font,
          },
        });

        return pdf;
      } catch (error) {
        throw error;
      }
    }),
  toggleActivate: permissionProcedure('events:publish')
    .input(z.object({ id: z.string(), isActive: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { id, isActive } = input;
      await ctx.db
        .update(eventSchema)
        .set({ isActive })
        .where(eq(eventSchema.id, id));
    }),
  /**
   * Bloquear: nadie del público entra al evento, ni por link ni por
   * invitación. Es independiente de isActive (visible en la ticketera).
   */
  toggleBlocked: permissionProcedure('events:publish')
    .input(z.object({ id: z.string(), isBlocked: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(eventSchema)
        .set({ isBlocked: input.isBlocked })
        .where(eq(eventSchema.id, input.id));
      logger.info('Evento bloqueado/desbloqueado', {
        eventId: input.id,
        isBlocked: input.isBlocked,
      });
    }),
  delete: permissionProcedure('events:delete')
    .input(eventSchemaZod.shape.id)
    .mutation(async ({ ctx, input }) => {
      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input),
      });

      if (!event) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Evento no encontrado',
        });
      }

      if (event.isActive) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No se puede eliminar un evento activo',
        });
      }

      const deletedEvent = await ctx.db
        .update(eventSchema)
        .set({ isDeleted: true })
        .where(and(eq(eventSchema.id, input), eq(eventSchema.isActive, false)))
        .returning();

      if (deletedEvent.length === 0) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Error al eliminar el evento',
        });
      }

      return deletedEvent[0];
    }),
  getOrganizerDeliveredTicketCounts: anyPermissionProcedure([
    'events:create',
    'events:update',
    'organizers:distribute',
  ])
    .input(z.object({ eventId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db
        .select({
          organizerId: ticketXorganizer.organizerId,
          count: sql<number>`cast(count(*) as int)`,
        })
        .from(ticketXorganizer)
        .where(
          and(
            eq(ticketXorganizer.eventId, input.eventId),
            not(isNull(ticketXorganizer.ticketId)),
          ),
        )
        .groupBy(ticketXorganizer.organizerId);

      return Object.fromEntries(
        rows.map((row) => [row.organizerId, row.count]),
      ) as Record<string, number>;
    }),
  updateChiefOrganizerTicketDistribution: permissionProcedure(
    'organizers:distribute',
  )
    .input(
      z.object({
        eventId: z.uuid(),
        organizersInput: organizerInvitationSchema.array(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.can('organizer:team')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Solo los jefes de organizadores pueden usar esta acción.',
        });
      }

      await applyChiefOrganizerInvitationDistribution(ctx.db, {
        chiefOrganizerId: ctx.session.user.id,
        eventId: input.eventId,
        organizersInput: input.organizersInput,
      });

      const event = await ctx.db.query.event.findFirst({
        where: eq(eventSchema.id, input.eventId),
        columns: { slug: true },
      });

      if (event) {
        revalidatePath(`/organization/event/${event.slug}`);
        revalidatePath(`/admin/event/${event.slug}`);
      }

      return { success: true };
    }),
});
