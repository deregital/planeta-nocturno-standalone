import type { TenantPermission } from '@/lib/rbac/permissions';

import { format } from 'date-fns';
import { and, eq, inArray, sql } from 'drizzle-orm';
import z from 'zod';

import type { Db } from '@/drizzle';

import {
  emittedTicket,
  event,
  location,
  ticketGroup,
  user,
} from '@/drizzle/schema';
import { dayRangeInput, nightRangeBounds } from '@/lib/night-range';
import {
  attendanceRate,
  defaultNightKey,
  getBaseline,
  getNightList,
  getNightMetrics,
  getNightReport,
  getNightsBetween,
  getSeasonReport,
  isNightTicketGroup,
  type NightMetrics,
  SEASON_MAX_DAYS,
  sumNightMetrics,
} from '@/server/services/nightMetrics';
import { permissionProcedure, router } from '@/server/trpc';

const statisticsProcedure = permissionProcedure('statistics:read');

/** La hora de cada compra en el gráfico, como la ve quien vende. */
const SALES_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/**
 * Un rango de fechas, de 06:00 a 06:00 como en Estadísticas y /control (ver
 * nightRangeBounds): un evento del 31/12 a las 23:00 es de diciembre.
 */
const rangeInput = dayRangeInput;
/** Los eventos de una noche (o uno solo); 50 alcanza para la noche más grande. */
const nightInput = z.object({ eventIds: z.array(z.uuid()).min(1).max(50) });

/** Lo que hace falta del contexto para filtrar organizadores. */
type StatisticsContext = {
  db: Db;
  can: (permission: TenantPermission) => boolean;
  session: { user: { id: string } };
};

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Un rango de fechas de noche (YYYY-MM-DD), las dos incluidas. */
const seasonInput = z
  .object({ from: day, to: day })
  .refine(({ from, to }) => from <= to, 'El rango empieza después de terminar')
  .refine(
    ({ from, to }) =>
      (Date.parse(to) - Date.parse(from)) / 86_400_000 < SEASON_MAX_DAYS,
    `El rango no puede pasar de ${SEASON_MAX_DAYS} días`,
  );

/**
 * El ranking de organizadores que puede ver quien mira: con "Ver todos los
 * organizadores", entero; si no, sólo él y su equipo (sin la venta directa).
 */
async function visibleOrganizers<T extends { id: string | null }>(
  ctx: StatisticsContext,
  rows: T[],
): Promise<T[]> {
  if (ctx.can('organizers:read_all')) return rows;
  const team = await ctx.db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.chiefOrganizerId, ctx.session.user.id));
  const visible = new Set([
    ctx.session.user.id,
    ...team.map((member) => member.id),
  ]);
  return rows.filter((row) => row.id !== null && visible.has(row.id));
}

/** Los totales de la tabla comparativa, para una noche o varias sumadas. */
function comparativeTotals(metrics: NightMetrics[]) {
  const totals = sumNightMetrics(metrics);
  return {
    attendance: totals.tickets.entered,
    totalRaised: totals.raised,
    totalSold: totals.tickets.sold,
    totalEmitted: totals.tickets.valid,
  };
}

// Todas las cuentas salen de las métricas de la noche (nightMetrics): las
// mismas entradas, ingresos y recaudado que ven el organizador, /control y
// Pluto. Un rango de fechas son los eventos que empiezan en esas fechas.
export const statisticsRouter = router({
  getStatistics: statisticsProcedure
    .input(rangeInput.extend({ eventId: z.uuid().optional() }))
    .query(async ({ input, ctx }) => {
      const eventIds = input.eventId
        ? [input.eventId]
        : (await getNightsBetween(ctx.db, nightRangeBounds(input))).map(
            (night) => night.id,
          );
      const totals = sumNightMetrics(
        await getNightMetrics(
          ctx.db,
          eventIds,
          { kind: 'all' },
          { byOrganizer: false, entriesPerMinute: false },
        ),
      );

      return {
        totalRaised: totals.raised,
        totalSold: totals.tickets.sold,
        totalTickets: totals.tickets.valid,
        totalScanned: totals.tickets.entered,
        scannedPercentage: attendanceRate(totals.tickets),
        // "Asistencia por género": las que ingresaron.
        genderCounts: Object.fromEntries(
          totals.byGender
            .filter((row) => row.entered > 0)
            .map((row) => [row.gender, row.entered]),
        ),
      };
    }),
  getEventsStats: statisticsProcedure
    .input(rangeInput)
    .query(async ({ ctx, input }) => {
      const nights = await getNightsBetween(ctx.db, nightRangeBounds(input));
      const metrics = await getNightMetrics(
        ctx.db,
        nights.map((night) => night.id),
        { kind: 'all' },
        { byOrganizer: false, entriesPerMinute: false },
      );

      return metrics.map((night) => ({
        id: night.event.id,
        name: night.event.name,
        ...comparativeTotals([night]),
      }));
    }),
  getLocationsStats: statisticsProcedure
    .input(rangeInput)
    .query(async ({ ctx, input }) => {
      const [locations, nights] = await Promise.all([
        ctx.db.select({ id: location.id, name: location.name }).from(location),
        getNightsBetween(ctx.db, nightRangeBounds(input)),
      ]);
      const metrics = await getNightMetrics(
        ctx.db,
        nights.map((night) => night.id),
        { kind: 'all' },
        { byOrganizer: false, entriesPerMinute: false },
      );
      const metricsById = new Map(
        metrics.map((night) => [night.event.id, night]),
      );

      return locations.map((place) => ({
        id: place.id,
        name: place.name,
        ...comparativeTotals(
          nights
            .filter((night) => night.locationId === place.id)
            .flatMap((night) => metricsById.get(night.id) ?? []),
        ),
      }));
    }),
  /** Las noches de la productora para elegir, y cuál mostrar primero. */
  getNights: statisticsProcedure.query(async ({ ctx }) => {
    const nights = await getNightList(ctx.db);
    return { nights, defaultKey: defaultNightKey(nights) };
  }),
  /**
   * El resumen de una noche. El ranking de organizadores pide "Ver
   * estadísticas de organizadores"; sin "Ver todos los organizadores" trae
   * sólo a quien mira y a su equipo.
   */
  getNightReport: statisticsProcedure
    .input(nightInput)
    .query(async ({ ctx, input }) => {
      const withOrganizers = ctx.can('organizers:statistics');
      const report = await getNightReport(
        ctx.db,
        input.eventIds,
        { kind: 'all' },
        { byOrganizer: withOrganizers },
      );
      if (!report) return null;

      const byOrganizer = withOrganizers
        ? await visibleOrganizers(ctx, report.byOrganizer)
        : [];

      // Cada evento, sin sus listas: lo que hace falta para la tabla por evento.
      const events = report.events.map((night) => ({
        id: night.event.id,
        slug: night.event.slug,
        name: night.event.name,
        inviteCondition: night.event.inviteCondition,
        startingDate: night.event.startingDate,
        nightKey: night.nightKey,
        status: night.status,
        entryWindow: night.entryWindow,
        tickets: night.tickets,
        organizers: night.organizers,
        raised: night.raised,
        raisedUnallocated: night.raisedUnallocated,
      }));
      return { ...report, events, byOrganizer };
    }),
  /**
   * Con qué fechas anteriores se comparan estos eventos (ver getBaseline):
   * la curva de ingresos, la asistencia y el ritmo.
   */
  getBaseline: statisticsProcedure
    .input(nightInput)
    .query(({ ctx, input }) => getBaseline(ctx.db, input.eventIds)),
  /** Las noches de un rango de fechas, con los mismos permisos del resumen. */
  getSeason: statisticsProcedure
    .input(seasonInput)
    .query(async ({ ctx, input }) => {
      const withOrganizers = ctx.can('organizers:statistics');
      const report = await getSeasonReport(ctx.db, input, {
        byOrganizer: withOrganizers,
      });
      return {
        ...report,
        byOrganizer: withOrganizers
          ? await visibleOrganizers(ctx, report.byOrganizer)
          : [],
      };
    }),
  getEmittedTicketsPerHour: statisticsProcedure
    .input(rangeInput.extend({ eventId: z.uuid().optional() }))
    .query(async ({ ctx, input }) => {
      const nights = input.eventId
        ? [{ id: input.eventId }]
        : await getNightsBetween(ctx.db, nightRangeBounds(input));
      if (nights.length === 0) return { chartData: [], events: [] };

      // Las mismas entradas que cuentan como de la noche, por la hora (en
      // Argentina) en que se emitieron. La zona va literal: como parámetro,
      // el GROUP BY no la reconoce como la misma expresión del SELECT.
      const hour = sql<number>`extract(hour from ${emittedTicket.createdAt} at time zone ${sql.raw(`'${SALES_TIME_ZONE}'`)})::int`;
      const rows = await ctx.db
        .select({
          eventId: event.id,
          name: event.name,
          hour,
          tickets: sql<number>`count(*)::int`,
        })
        .from(emittedTicket)
        .innerJoin(ticketGroup, eq(ticketGroup.id, emittedTicket.ticketGroupId))
        .innerJoin(event, eq(event.id, emittedTicket.eventId))
        .where(
          and(
            inArray(
              emittedTicket.eventId,
              nights.map((night) => night.id),
            ),
            eq(event.isDeleted, false),
            isNightTicketGroup,
          ),
        )
        .groupBy(event.id, event.name, hour);
      if (rows.length === 0) return { chartData: [], events: [] };

      const events = [
        ...new Map(rows.map((row) => [row.eventId, row.name])),
      ].map(([id, name]) => ({ id, name }));
      const hours = rows.map((row) => row.hour);
      const minHour = Math.min(...hours);
      const maxHour = Math.max(...hours);
      const chartData = Array.from(
        { length: maxHour - minHour + 1 },
        (_, index) => {
          const hourData: Record<string, string | number> = {
            hour: format(new Date(0, 0, 0, minHour + index), 'HH:mm'),
          };
          for (const { name } of events) hourData[name] = 0;
          return hourData;
        },
      );
      for (const row of rows) {
        (chartData[row.hour - minHour][row.name] as number) += row.tickets;
      }

      return { chartData, events };
    }),
});
