import 'server-only';

import type { CalendarTenant } from '@/server/control/calendar-tenants';

import type { Db } from '@/drizzle';

import {
  type NightBaseline,
  nightKeyOf,
  nightSchedule,
  type NightStatus,
  nightStatus,
} from '@/lib/night-stats';
import {
  boardAgendaRange,
  type BoardComparison,
  boardNumbers,
  type BoardNightNumbers,
  type BoardTotals,
  boardTotals,
  compareBoardNights,
  compareWithBaseline,
  isOnBoard,
} from '@/server/control/night-kpis';
import { getInstanceDb } from '@/server/instance/get-instance-db';
import { logger } from '@/server/observability/logger';
import {
  createTenantDeadline,
  TenantDeadlineError,
} from '@/server/pluto/tenant-deadline';
import {
  type CalendarEvent,
  getCalendarEventById,
  getCalendarEvents,
} from '@/server/services/calendarEvents';
import {
  getBaseline,
  getNightMetrics,
  getNightsBetween,
  type NightMetrics,
} from '@/server/services/nightMetrics';
import { createTtlCache } from '@/server/utils/ttl-cache';
import { mapWithConcurrency } from '@/server/utils/map-with-concurrency';

/**
 * Plazos de las pantallas de /control que leen todas las productoras (como los
 * de Pluto): una productora lenta va como "sin datos" y no traba la página.
 */
export const controlTimeouts = {
  tenantMs: 5_000,
  responseMs: 14_000,
  statementMs: 4_000,
};

// Cada base de productora abre su propio pool: se consultan de a pocas a la vez.
const TENANT_CONCURRENCY = 5;

/**
 * "Hoy" se actualiza solo cada pocos segundos. La agenda de cada productora
 * (qué eventos tiene) se guarda unos minutos: así cada vuelta sólo consulta
 * las productoras que tienen eventos, no las 40 y pico.
 */
const agendaCache = createTtlCache<CalendarEvent[]>({ ttlMs: 5 * 60_000 });
/**
 * Con qué fechas anteriores se compara: lo mismo que guarda el panel de la
 * productora (10 minutos), porque cambia sólo cuando cierra otra fecha.
 */
const baselineCache = createTtlCache<NightBaseline>({ ttlMs: 10 * 60_000 });

function logTenantFailure(message: string, slug: string, error: unknown) {
  if (error instanceof TenantDeadlineError) {
    logger.warn(`${message} (timed out)`, {
      instance_key: slug,
      after_ms: error.afterMs,
    });
  } else {
    logger.error(message, { instance_key: slug, error });
  }
}

function tenantDb(tenant: CalendarTenant) {
  return getInstanceDb({ name: tenant.databaseName });
}

/**
 * Las fechas anteriores con las que se compara el evento: `getBaseline` con
 * ese evento, la misma consulta del panel de la productora. Depende sólo de
 * la fecha del evento y de si es sólo con invitación (las de esa misma fecha
 * nunca entran), así que se guarda por eso: los eventos de una fecha la
 * comparten. Si falla, el evento se muestra igual, sin comparación.
 */
async function getEventBaseline(
  tenant: CalendarTenant,
  db: Db,
  event: CalendarEvent,
  now: Date,
): Promise<NightBaseline | null> {
  const { start } = nightSchedule(event);
  if (!start) return null;
  const kind = event.inviteCondition === 'INVITATION' ? 'invitation' : 'sale';
  try {
    return await baselineCache.get(
      `${tenant.databaseName}:${nightKeyOf(start)}:${kind}`,
      () =>
        getBaseline(db, [event.id], now, {
          statementTimeoutMs: controlTimeouts.statementMs,
        }),
    );
  } catch (error) {
    logTenantFailure('Unable to load previous dates', tenant.slug, error);
    return null;
  }
}

function comparisonOf(
  event: CalendarEvent,
  metrics: NightMetrics,
  status: NightStatus,
  baseline: NightBaseline | null,
  now: Date,
) {
  return compareWithBaseline(
    metrics.tickets,
    status,
    baseline,
    nightSchedule(event).start,
    now,
  );
}

export type TonightNight = {
  tenantSlug: string;
  event: CalendarEvent;
  status: NightStatus;
  /** `null`: la productora no respondió ("sin datos"). */
  numbers: BoardNightNumbers | null;
  comparison: BoardComparison | null;
};

export type TonightBoard = {
  asOf: string;
  nights: TonightNight[];
  totals: BoardTotals;
  /** Productoras que no respondieron y de las que no sabemos qué eventos tienen. */
  unreachableTenants: CalendarTenant[];
};

type TenantResult =
  | {
      tenant: CalendarTenant;
      failed: false;
      nights: {
        event: CalendarEvent;
        metrics: NightMetrics;
        status: NightStatus;
        comparison: BoardComparison | null;
      }[];
    }
  | { tenant: CalendarTenant; failed: true; known: CalendarEvent[] | null };

/**
 * Los eventos de "Hoy" de todas las productoras (ver isOnBoard: los de la
 * fecha de hoy y los que siguen abiertos), con sus números y cómo vienen
 * contra sus fechas anteriores.
 */
export async function getTonightBoard(
  tenants: CalendarTenant[],
  now = new Date(),
): Promise<TonightBoard> {
  const withDeadline = createTenantDeadline(controlTimeouts);

  const results = await mapWithConcurrency(
    tenants,
    TENANT_CONCURRENCY,
    async (tenant): Promise<TenantResult> => {
      let agenda: CalendarEvent[] | undefined;
      try {
        return await withDeadline(async () => {
          const db = await tenantDb(tenant);
          // Por fecha: a las 06:00 cambia el rango y la agenda se vuelve a pedir.
          agenda = await agendaCache.get(
            `${tenant.databaseName}:${nightKeyOf(now)}`,
            () =>
              getCalendarEvents(db, boardAgendaRange(now), {
                includeUnpublished: true,
              }),
          );
          const onBoard = agenda.filter((event) => isOnBoard(event, now));
          if (onBoard.length === 0) {
            return { tenant, failed: false, nights: [] };
          }

          const metrics = new Map(
            (
              await getNightMetrics(
                db,
                onBoard.map((event) => event.id),
                { kind: 'all' },
                {
                  byOrganizer: false,
                  entriesPerMinute: false,
                  statementTimeoutMs: controlTimeouts.statementMs,
                },
              )
            ).map((item) => [item.event.id, item]),
          );
          // Un evento borrado desde que se guardó la agenda no vuelve.
          const nights = onBoard.flatMap((event) => {
            const item = metrics.get(event.id);
            return item
              ? [{ event, metrics: item, status: nightStatus(event, now) }]
              : [];
          });

          // Los que ya empezaron se comparan con sus fechas anteriores.
          const compared = [];
          for (const night of nights) {
            const baseline =
              night.status === 'upcoming'
                ? null
                : await getEventBaseline(tenant, db, night.event, now);
            compared.push({
              ...night,
              comparison: comparisonOf(
                night.event,
                night.metrics,
                night.status,
                baseline,
                now,
              ),
            });
          }
          return { tenant, failed: false, nights: compared };
        });
      } catch (error) {
        logTenantFailure('Unable to load tonight board', tenant.slug, error);
        // Lo que ya sabíamos de su agenda: esos eventos van "sin datos".
        return {
          tenant,
          failed: true,
          known: agenda?.filter((event) => isOnBoard(event, now)) ?? null,
        };
      }
    },
  );

  const nights: TonightNight[] = results
    .flatMap((result): TonightNight[] =>
      result.failed
        ? (result.known ?? []).map((event) => ({
            tenantSlug: result.tenant.slug,
            event,
            status: nightStatus(event, now),
            numbers: null,
            comparison: null,
          }))
        : result.nights.map((night) => ({
            tenantSlug: result.tenant.slug,
            event: night.event,
            status: night.status,
            numbers: boardNumbers(night.metrics),
            comparison: night.comparison,
          })),
    )
    .sort((a, b) =>
      compareBoardNights(
        { status: a.status, schedule: a.event },
        { status: b.status, schedule: b.event },
      ),
    );

  return {
    asOf: now.toISOString(),
    nights,
    totals: boardTotals(
      results.flatMap((result) =>
        result.failed
          ? []
          : result.nights.map((night) => ({
              tenantSlug: result.tenant.slug,
              status: night.status,
              metrics: night.metrics,
            })),
      ),
    ),
    unreachableTenants: results.flatMap((result) =>
      result.failed && result.known === null ? [result.tenant] : [],
    ),
  };
}

export type CalendarNight = CalendarEvent & {
  tenantSlug: string;
  /** `null`: no se pudieron leer las cifras de su productora. */
  metrics: NightMetrics | null;
};

/**
 * El calendario de /control: los eventos de cada productora que se
 * superponen con la grilla, con sus métricas, y las noches que empiezan en el
 * mes (para los totales). Si una productora no responde, el resto se muestra
 * igual: sin eventos (`failedTenants`) o sin cifras (`tenantsWithoutKpis`).
 */
export async function getCalendarKpis(
  tenants: CalendarTenant[],
  {
    grid,
    month,
  }: {
    grid: { from: string; to: string };
    month: { from: string; to: string };
  },
) {
  const withDeadline = createTenantDeadline(controlTimeouts);

  const results = await mapWithConcurrency(
    tenants,
    TENANT_CONCURRENCY,
    async (tenant) => {
      let events: CalendarEvent[];
      try {
        events = await withDeadline(async () =>
          getCalendarEvents(await tenantDb(tenant), grid, {
            includeUnpublished: true,
          }),
        );
      } catch (error) {
        logTenantFailure(
          'Unable to load tenant calendar events',
          tenant.slug,
          error,
        );
        return { tenant, events: null, metrics: null };
      }

      try {
        const metrics = await withDeadline(async () => {
          const db = await tenantDb(tenant);
          const monthNights = await getNightsBetween(db, {
            from: new Date(month.from),
            to: new Date(month.to),
          });
          const ids = [
            ...new Set([
              ...events.map((event) => event.id),
              ...monthNights.map((night) => night.id),
            ]),
          ];
          return getNightMetrics(
            db,
            ids,
            { kind: 'all' },
            {
              byOrganizer: false,
              entriesPerMinute: false,
              statementTimeoutMs: controlTimeouts.statementMs,
            },
          );
        });
        return { tenant, events, metrics };
      } catch (error) {
        logTenantFailure(
          'Unable to load tenant calendar metrics',
          tenant.slug,
          error,
        );
        return { tenant, events, metrics: null };
      }
    },
  );

  const monthFrom = new Date(month.from);
  const monthTo = new Date(month.to);
  const inMonth = (metrics: NightMetrics) => {
    const start = metrics.event.startingDate
      ? new Date(metrics.event.startingDate)
      : null;
    return start !== null && start >= monthFrom && start <= monthTo;
  };

  const nights: CalendarNight[] = results
    .flatMap(({ tenant, events, metrics }) => {
      const byId = new Map(metrics?.map((item) => [item.event.id, item]));
      return (events ?? []).map((event) => ({
        ...event,
        tenantSlug: tenant.slug,
        metrics: metrics ? (byId.get(event.id) ?? null) : null,
      }));
    })
    .sort((a, b) => a.startingDate.localeCompare(b.startingDate));

  return {
    nights,
    monthNights: results.flatMap(({ tenant, metrics }) =>
      (metrics ?? []).filter(inMonth).map((item) => ({
        tenantSlug: tenant.slug,
        metrics: item,
      })),
    ),
    failedTenants: results
      .filter((result) => result.events === null)
      .map((result) => result.tenant),
    tenantsWithoutKpis: results
      .filter((result) => result.events !== null && result.metrics === null)
      .map((result) => result.tenant),
  };
}

export type NightDetail = {
  event: CalendarEvent;
  metrics: NightMetrics;
  status: NightStatus;
  baseline: NightBaseline | null;
  comparison: BoardComparison | null;
};

/** Un evento, con su curva de ingresos y sus fechas anteriores. */
export async function getNightDetail(
  tenant: CalendarTenant,
  eventId: string,
  now = new Date(),
): Promise<NightDetail | null> {
  const db = await tenantDb(tenant);
  const event = await getCalendarEventById(db, eventId);
  if (!event) return null;

  const [metrics] = await getNightMetrics(
    db,
    [event.id],
    { kind: 'all' },
    { byOrganizer: false },
  );
  if (!metrics) return null;

  const status = nightStatus(event, now);
  const baseline = await getEventBaseline(tenant, db, event, now);
  return {
    event,
    metrics,
    status,
    baseline,
    comparison: comparisonOf(event, metrics, status, baseline, now),
  };
}
