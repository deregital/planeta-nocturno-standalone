import 'server-only';

import type { CalendarTenant } from '@/server/control/calendar-tenants';

import type { Db } from '@/drizzle';

import {
  boardAgendaRange,
  type BoardComparison,
  boardNumbers,
  type BoardNightNumbers,
  type BoardTotals,
  boardTotals,
  buildReferenceCurve,
  compareBoardNights,
  compareWithReference,
  isOnBoard,
  type NightStatus,
  nightStatus,
  REFERENCE_LOOKBACK_DAYS,
  REFERENCE_MAX_NIGHTS,
  type ReferenceCurve,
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
 * "Esta noche" se actualiza sola cada pocos segundos. La agenda de cada
 * productora (qué noches tiene) se guarda unos minutos: así cada vuelta sólo
 * consulta las productoras que tienen noches, no las 40 y pico.
 */
const agendaCache = createTtlCache<CalendarEvent[]>({ ttlMs: 5 * 60_000 });
/** Las noches anteriores no cambian: la curva esperada se guarda 2 horas. */
const referenceCache = createTtlCache<ReferenceCurve | null>({
  ttlMs: 2 * 3_600_000,
});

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
 * Lo esperado según las noches de la productora que empezaron antes de
 * `before` (las últimas de los REFERENCE_LOOKBACK_DAYS días anteriores).
 */
async function loadReferenceCurve(db: Db, before: Date) {
  const nights = await getNightsBetween(db, {
    from: new Date(before.getTime() - REFERENCE_LOOKBACK_DAYS * 86_400_000),
    to: new Date(before.getTime() - 1),
  });
  // Vienen de la más vieja a la más nueva; algunas no van a servir (pruebas).
  const ids = nights.slice(-REFERENCE_MAX_NIGHTS * 2).map((night) => night.id);
  if (ids.length === 0) return null;
  const metrics = await getNightMetrics(
    db,
    ids,
    { kind: 'all' },
    { byOrganizer: false, statementTimeoutMs: controlTimeouts.statementMs },
  );
  return buildReferenceCurve(metrics);
}

/** Si falla, la noche se muestra igual, sin comparación. */
async function getReferenceCurve(
  tenant: CalendarTenant,
  db: Db,
  before: Date,
): Promise<ReferenceCurve | null> {
  try {
    return await referenceCache.get(
      `${tenant.databaseName}:${before.toISOString()}`,
      () => loadReferenceCurve(db, before),
    );
  } catch (error) {
    logTenantFailure('Unable to load previous nights', tenant.slug, error);
    return null;
  }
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
  /** Productoras que no respondieron y de las que no sabemos qué noches tienen. */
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
 * Las noches en curso, por empezar y recién terminadas de todas las
 * productoras, con sus números y cómo vienen contra sus noches anteriores.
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
          agenda = await agendaCache.get(tenant.databaseName, () =>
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
          // Una noche borrada desde que se guardó la agenda no vuelve.
          const nights = onBoard.flatMap((event) => {
            const item = metrics.get(event.id);
            return item
              ? [
                  {
                    event,
                    metrics: item,
                    status: nightStatus(event, item.tickets.entered, now),
                  },
                ]
              : [];
          });

          const started = nights.filter((night) => night.status !== 'upcoming');
          const reference =
            started.length > 0
              ? await getReferenceCurve(
                  tenant,
                  db,
                  new Date(
                    Math.min(
                      ...started.map((night) =>
                        new Date(night.event.startingDate).getTime(),
                      ),
                    ),
                  ),
                )
              : null;

          return {
            tenant,
            failed: false,
            nights: nights.map((night) => ({
              ...night,
              comparison: compareWithReference(
                night.metrics,
                night.status,
                reference,
                now,
              ),
            })),
          };
        });
      } catch (error) {
        logTenantFailure('Unable to load tonight board', tenant.slug, error);
        // Lo que ya sabíamos de su agenda: esas noches van "sin datos".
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
            status: nightStatus(event, 0, now),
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
  reference: ReferenceCurve | null;
  comparison: BoardComparison | null;
};

/** Una noche, con su curva de ingresos y lo esperado según las anteriores. */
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

  const status = nightStatus(event, metrics.tickets.entered, now);
  const reference = await getReferenceCurve(
    tenant,
    db,
    new Date(event.startingDate),
  );
  return {
    event,
    metrics,
    status,
    reference,
    comparison: compareWithReference(metrics, status, reference, now),
  };
}
