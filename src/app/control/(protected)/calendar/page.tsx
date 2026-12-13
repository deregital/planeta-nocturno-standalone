import type { CalendarTenant } from '@/server/control/calendar-tenants';
import type { CalendarNight } from '@/server/control/night-kpis-data';

import { es } from 'date-fns/locale';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import { ChevronLeft, ChevronRight, Eye, TriangleAlert } from 'lucide-react';
import { type Route } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { Suspense } from 'react';

import {
  CALENDAR_TIME_ZONE,
  calendarHref,
  monthGrid,
  monthRange,
  parseCalendarParams,
  shiftMonth,
} from '@/app/control/(protected)/calendar/calendar-params';
import EventDetail, {
  EventDetailSkeleton,
  formatEventDate,
} from '@/app/control/(protected)/calendar/event-detail';
import EventDetailSheet from '@/app/control/(protected)/calendar/event-detail-sheet';
import { tenantColor } from '@/components/control/kpis';
import { Button } from '@/components/ui/button';
import {
  formatCount,
  formatMoneyCompact,
  formatPercent,
  formatShare,
  nightKeyOf,
  nightStatus,
} from '@/lib/night-stats';
import { cn } from '@/lib/utils';
import {
  eventPagePath,
  getEventVisitorsByPage,
} from '@/server/analytics/event-analytics';
import { getCalendarTenants } from '@/server/control/calendar-tenants';
import { requireAnyPermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  isPaidNight,
  type MonthSummary,
  monthSummary,
} from '@/server/control/night-kpis';
import { getCalendarKpis } from '@/server/control/night-kpis-data';
import { TENANT_READ_PERMISSIONS } from '@/server/control/tenant-access';
import { getTenantPublicUrl } from '@/server/control/tenant-public-url';

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
/** Cuántas productoras muestra el ranking antes de "ver todas". */
const RANKING_TOP = 5;

export default async function ControlCalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { session, permissions } = await requireAnyPermissionOrRedirect(
    TENANT_READ_PERMISSIONS,
    '/' as Route,
  );
  const now = new Date();
  const today = toZonedTime(now, CALENDAR_TIME_ZONE);
  const params = parseCalendarParams(await searchParams, today);
  const { days, range } = monthGrid(params.month);

  const tenants = await getCalendarTenants(session.user.id, permissions);
  const tenantBySlug = new Map(tenants.map((tenant) => [tenant.slug, tenant]));
  const filteredTenants = params.tenant
    ? tenants.filter((tenant) => tenant.slug === params.tenant)
    : tenants;

  const [calendar, visitorsByPage] = await Promise.all([
    getCalendarKpis(filteredTenants, {
      grid: range,
      month: monthRange(params.month),
    }),
    getEventVisitorsByPage(range),
  ]);
  const { nights, failedTenants, tenantsWithoutKpis } = calendar;
  const summary = monthSummary(calendar.monthNights, now);

  // Cada evento va en el día de su fecha (ver nightKeyOf: la de las 06:00);
  // uno que empezó antes de la grilla, en su primer día visible.
  const eventsByDay = new Map<string, CalendarNight[]>();
  for (const event of nights) {
    const key = nightKeyOf(event.startingDate);
    const day = key < days[0] ? days[0] : key;
    eventsByDay.set(day, [...(eventsByDay.get(day) ?? []), event]);
  }

  const visitorsOf = (event: CalendarNight) =>
    visitorsByPage?.get(`${event.tenantSlug}:${eventPagePath(event.slug)}`);

  const selectedTenant = params.event
    ? tenantBySlug.get(params.event.tenantSlug)
    : undefined;
  const selectedEvent = params.event
    ? nights.find(
        (event) =>
          event.id === params.event!.eventId &&
          event.tenantSlug === params.event!.tenantSlug,
      )
    : undefined;

  const monthLabel = formatInTimeZone(
    `${params.month}-15T12:00:00Z`,
    CALENDAR_TIME_ZONE,
    'MMMM yyyy',
    { locale: es },
  );
  const monthName = formatInTimeZone(
    `${params.month}-15T12:00:00Z`,
    CALENDAR_TIME_ZONE,
    'MMMM',
    { locale: es },
  );
  // Hoy es la fecha de "Hoy": hasta las 06:00, la del día anterior.
  const todayKey = nightKeyOf(now);
  const daysWithEvents = days.filter((day) => eventsByDay.has(day));

  return (
    <div className='min-w-0 space-y-6'>
      <div className='flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between'>
        <div className='min-w-0'>
          <p className='text-sm font-medium text-accent'>Panel central</p>
          <h1 className='text-2xl font-bold text-gray-900 sm:text-3xl'>
            Calendario
          </h1>
          <p className='mt-1 text-sm text-gray-600'>
            {nights.length} eventos · {filteredTenants.length}{' '}
            {filteredTenants.length === 1 ? 'plataforma' : 'plataformas'}
          </p>
        </div>
        <div className='flex items-center gap-2'>
          <Button asChild variant='ghost' size='icon' aria-label='Mes anterior'>
            <Link
              href={calendarHref(params, {
                month: shiftMonth(params.month, -1),
                event: null,
              })}
            >
              <ChevronLeft />
            </Link>
          </Button>
          <p className='min-w-36 text-center font-semibold capitalize text-gray-900'>
            {monthLabel}
          </p>
          <Button
            asChild
            variant='ghost'
            size='icon'
            aria-label='Mes siguiente'
          >
            <Link
              href={calendarHref(params, {
                month: shiftMonth(params.month, 1),
                event: null,
              })}
            >
              <ChevronRight />
            </Link>
          </Button>
          <Button asChild variant='ghost' size='sm'>
            <Link
              href={calendarHref(params, {
                month: todayKey.slice(0, 7),
                event: null,
              })}
            >
              Hoy
            </Link>
          </Button>
        </div>
      </div>

      {tenants.length > 1 && (
        <nav
          aria-label='Filtrar por plataforma'
          className='flex flex-wrap gap-2'
        >
          <TenantChip
            href={calendarHref(params, { tenant: null, event: null })}
            active={!params.tenant}
            label='Todas'
          />
          {tenants.map((tenant) => (
            <TenantChip
              key={tenant.slug}
              href={calendarHref(params, { tenant: tenant.slug, event: null })}
              active={params.tenant === tenant.slug}
              label={tenant.name}
              color={tenantColor(tenant)}
            />
          ))}
        </nav>
      )}

      {failedTenants.length > 0 && (
        <Notice>
          Sin datos de {failedTenants.map((tenant) => tenant.name).join(', ')}:{' '}
          {failedTenants.length === 1
            ? 'no respondió a tiempo y sus eventos no aparecen.'
            : 'no respondieron a tiempo y sus eventos no aparecen.'}
        </Notice>
      )}
      {tenantsWithoutKpis.length > 0 && (
        <Notice>
          Sin cifras de{' '}
          {tenantsWithoutKpis.map((tenant) => tenant.name).join(', ')}: sus
          eventos aparecen, pero no suman en el resumen del mes.
        </Notice>
      )}

      <MonthSummarySection
        summary={summary}
        monthName={monthName}
        tenantBySlug={tenantBySlug}
        showRanking={filteredTenants.length > 1}
      />

      {/* Desktop: grilla mensual */}
      <div className='hidden space-y-2 md:block'>
        <p className='text-xs text-gray-500'>
          En cada evento: entradas · asistencia · recaudado (si cobra entradas).
        </p>
        <div className='overflow-hidden rounded-xl border border-stroke bg-white shadow-sm'>
          <div className='grid border-b border-stroke bg-gray-50 md:grid-cols-7'>
            {WEEKDAYS.map((weekday) => (
              <p
                key={weekday}
                className='px-2 py-2 text-xs font-medium text-gray-500'
              >
                {weekday}
              </p>
            ))}
          </div>
          <div className='grid md:grid-cols-7'>
            {days.map((day) => {
              const inMonth = day.startsWith(params.month);
              return (
                <div
                  key={day}
                  className={cn(
                    'min-h-28 min-w-0 border-b border-r border-stroke p-1.5 [&:nth-child(7n)]:border-r-0',
                    !inMonth && 'bg-gray-50',
                  )}
                >
                  <p
                    className={cn(
                      'mb-1 flex size-6 items-center justify-center rounded-full text-xs',
                      inMonth ? 'text-gray-700' : 'text-gray-400',
                      day === todayKey &&
                        'bg-accent-dark font-semibold text-white',
                    )}
                  >
                    {Number(day.slice(8))}
                  </p>
                  <div className='space-y-1'>
                    {(eventsByDay.get(day) ?? []).map((event) => (
                      <EventChip
                        key={`${event.tenantSlug}:${event.id}`}
                        event={event}
                        tenant={tenantBySlug.get(event.tenantSlug)}
                        visitors={visitorsOf(event)}
                        now={now}
                        href={calendarHref(params, {
                          event: {
                            tenantSlug: event.tenantSlug,
                            eventId: event.id,
                          },
                        })}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mobile: agenda por día */}
      <div className='space-y-4 md:hidden'>
        {daysWithEvents.length === 0 ? (
          <p className='rounded-xl border border-stroke bg-white p-8 text-center text-sm text-gray-500'>
            No hay eventos este mes.
          </p>
        ) : (
          daysWithEvents.map((day) => (
            <section key={day} className='space-y-2'>
              <h2 className='text-sm font-semibold text-gray-900 first-letter:uppercase'>
                {formatEventDate(`${day}T12:00:00Z`, "EEEE d 'de' MMMM")}
              </h2>
              {eventsByDay.get(day)!.map((event) => (
                <EventChip
                  key={`${event.tenantSlug}:${event.id}`}
                  event={event}
                  tenant={tenantBySlug.get(event.tenantSlug)}
                  visitors={visitorsOf(event)}
                  now={now}
                  href={calendarHref(params, {
                    event: { tenantSlug: event.tenantSlug, eventId: event.id },
                  })}
                  large
                />
              ))}
            </section>
          ))
        )}
      </div>

      {params.event && selectedTenant && (
        <EventDetailSheet
          title={selectedEvent?.name ?? 'Evento'}
          description={selectedTenant.name}
          closeHref={calendarHref(params, { event: null })}
        >
          <Suspense
            key={`${params.event.tenantSlug}:${params.event.eventId}`}
            fallback={<EventDetailSkeleton />}
          >
            <EventDetail
              tenant={selectedTenant}
              eventId={params.event.eventId}
              tenantUrl={getTenantPublicUrl(
                selectedTenant.slug,
                new Headers(await headers()),
              )}
            />
          </Suspense>
        </EventDetailSheet>
      )}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className='flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900'>
      <TriangleAlert className='mt-0.5 size-4 shrink-0' />
      <span>{children}</span>
    </p>
  );
}

function plural(count: number, one: string, many: string) {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/**
 * Lo que pasó y lo que viene en el mes (los eventos que empiezan en él,
 * agrupados en fechas), y las productoras ordenadas por entradas. La
 * asistencia es la de las fechas cerradas (ver rangeAttendance): las que
 * siguen abiertas se cuentan aparte.
 */
function MonthSummarySection({
  summary,
  monthName,
  tenantBySlug,
  showRanking,
}: {
  summary: MonthSummary;
  monthName: string;
  tenantBySlug: Map<string, CalendarTenant>;
  showRanking: boolean;
}) {
  const { attendance, closed, open, upcoming, ranking } = summary;
  if (closed.dates + open.dates + upcoming.dates === 0) return null;
  const top = ranking.slice(0, RANKING_TOP);
  const rest = ranking.slice(RANKING_TOP);
  const maxValid = Math.max(1, ...ranking.map((item) => item.valid));

  const row = (item: MonthSummary['ranking'][number], index: number) => {
    const tenant = tenantBySlug.get(item.tenantSlug);
    const details = [
      plural(item.events, 'evento', 'eventos'),
      item.attendance !== null &&
        `${formatPercent(item.attendance)} de asistencia`,
      item.raised > 0 && `${formatMoneyCompact(item.raised)} recaudado`,
    ].filter(Boolean);
    return (
      <li key={item.tenantSlug} className='flex min-w-0 gap-3 py-2.5'>
        <span className='w-5 shrink-0 text-right text-sm font-medium text-gray-400 tabular-nums'>
          {index + 1}
        </span>
        <div className='min-w-0 flex-1 space-y-1'>
          <div className='flex min-w-0 items-baseline justify-between gap-2'>
            <span className='flex min-w-0 items-center gap-1.5 text-sm font-medium text-gray-900'>
              <span
                aria-hidden
                className='size-2.5 shrink-0 rounded-full'
                style={{ backgroundColor: tenantColor(tenant) }}
              />
              <span className='truncate'>
                {tenant?.name ?? item.tenantSlug}
              </span>
            </span>
            <span className='shrink-0 text-sm text-gray-900 tabular-nums'>
              {formatCount(item.valid)}{' '}
              <span className='text-xs text-gray-500'>entradas</span>
            </span>
          </div>
          <div className='h-1.5 rounded-full bg-gray-100'>
            <div
              className='h-full rounded-full bg-accent'
              style={{ width: `${(item.valid / maxValid) * 100}%` }}
            />
          </div>
          <p className='text-xs text-gray-500'>{details.join(' · ')}</p>
        </div>
      </li>
    );
  };

  const openNote =
    open.dates > 0
      ? `Sin contar ${plural(open.dates, 'fecha que sigue abierta', 'fechas que siguen abiertas')}: ${formatCount(attendance.open.entered)} de ${formatCount(attendance.open.valid)} ingresaron hasta ahora.`
      : null;

  return (
    <section
      aria-label={`Resumen de ${monthName}`}
      className={cn(
        'grid gap-4',
        showRanking && ranking.length > 1 && 'lg:grid-cols-5',
      )}
    >
      <div className='min-w-0 space-y-3 lg:col-span-3'>
        {closed.dates > 0 ? (
          <SummaryCard
            title={`Lo que pasó en ${monthName}`}
            subtitle={`${plural(closed.dates, 'fecha terminada', 'fechas terminadas')} · ${plural(closed.events, 'evento', 'eventos')}`}
            figures={[
              {
                label: 'Entradas',
                value: formatCount(attendance.closed.valid),
              },
              {
                label: 'Asistencia',
                value: formatShare(
                  attendance.closed.entered,
                  attendance.closed.valid,
                ),
                hint: `Ingresaron ${formatCount(attendance.closed.entered)}`,
              },
              closed.raised > 0 && {
                label: 'Recaudado',
                value: formatMoneyCompact(closed.raised),
              },
            ]}
            note={openNote}
          />
        ) : (
          openNote && (
            <p className='rounded-xl border border-stroke bg-white p-4 text-sm text-gray-600 shadow-sm'>
              Todavía no terminó ninguna fecha de {monthName}. {openNote}
            </p>
          )
        )}
        {upcoming.dates > 0 && (
          <SummaryCard
            title='Lo que viene'
            subtitle={`${plural(upcoming.dates, 'fecha', 'fechas')} · ${plural(upcoming.events, 'evento', 'eventos')} hasta fin de ${monthName}`}
            figures={[
              {
                label: 'Entradas hasta ahora',
                value: formatCount(attendance.upcoming.valid),
              },
              upcoming.raised > 0 && {
                label: 'Recaudado hasta ahora',
                value: formatMoneyCompact(upcoming.raised),
              },
            ]}
          />
        )}
      </div>

      {showRanking && ranking.length > 1 && (
        <div className='min-w-0 rounded-xl border border-stroke bg-white p-4 shadow-sm lg:col-span-2'>
          <h2 className='text-sm font-semibold text-gray-900'>
            Plataformas del mes
          </h2>
          <p className='text-xs text-gray-500'>
            Por entradas de sus eventos. La asistencia, de sus fechas
            terminadas.
          </p>
          <ol className='mt-2 divide-y divide-stroke'>{top.map(row)}</ol>
          {rest.length > 0 && (
            <details className='group'>
              <summary className='cursor-pointer py-2 text-sm font-medium text-accent'>
                <span className='group-open:hidden'>
                  Ver las {ranking.length}
                </span>
                <span className='hidden group-open:inline'>Ver menos</span>
              </summary>
              <ol className='divide-y divide-stroke'>
                {rest.map((item, index) => row(item, index + RANKING_TOP))}
              </ol>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

type Figure = { label: string; value: string; hint?: string };

/** Un período del mes: un título y hasta tres cifras en una fila. */
function SummaryCard({
  title,
  subtitle,
  figures,
  note,
}: {
  title: string;
  subtitle: string;
  figures: (Figure | false)[];
  note?: string | null;
}) {
  return (
    <div className='min-w-0 rounded-xl border border-stroke bg-white p-4 shadow-sm'>
      <h2 className='text-sm font-semibold text-gray-900'>{title}</h2>
      <p className='text-xs text-gray-500'>{subtitle}</p>
      <dl className='mt-3 grid grid-cols-3 gap-3'>
        {figures
          .filter((figure): figure is Figure => Boolean(figure))
          .map((figure) => (
            <div key={figure.label} className='min-w-0'>
              <dt className='text-xs text-gray-500'>{figure.label}</dt>
              <dd className='text-xl font-semibold break-words text-gray-900 sm:text-2xl'>
                {figure.value}
              </dd>
              {figure.hint && (
                <dd className='text-xs text-gray-500'>{figure.hint}</dd>
              )}
            </div>
          ))}
      </dl>
      {note && <p className='mt-3 text-xs text-gray-500'>{note}</p>}
    </div>
  );
}

function TenantChip({
  href,
  active,
  label,
  color,
}: {
  href: Route;
  active: boolean;
  label: string;
  color?: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors',
        active
          ? 'border-accent-dark bg-accent-dark text-white'
          : 'border-stroke bg-white text-gray-700 hover:border-accent',
      )}
    >
      {color && (
        <span
          className='size-2.5 rounded-full'
          style={{ backgroundColor: color }}
        />
      )}
      {label}
    </Link>
  );
}

/** Los que no están publicados en la ticketera llevan una marca. */
function eventStatusLabel(event: CalendarNight) {
  if (event.inviteCondition === 'INVITATION') return 'Invitación';
  if (!event.isActive) return 'Oculto';
  return null;
}

/** Entradas, asistencia (si ya empezó) y recaudado (si cobra), del módulo. */
function nightKpis(event: CalendarNight, now: Date) {
  const { metrics } = event;
  if (!metrics) return null;
  const status = nightStatus(event, now);
  return {
    status,
    valid: metrics.tickets.valid,
    attendance:
      status === 'upcoming'
        ? null
        : formatShare(metrics.tickets.entered, metrics.tickets.valid),
    raised: isPaidNight(metrics) ? metrics.raised : null,
  };
}

function EventChip({
  event,
  tenant,
  visitors,
  now,
  href,
  large = false,
}: {
  event: CalendarNight;
  tenant: CalendarTenant | undefined;
  visitors: number | undefined;
  now: Date;
  href: Route;
  large?: boolean;
}) {
  const label = eventStatusLabel(event);
  const kpis = nightKpis(event, now);
  const kpiText = kpis
    ? [
        `${formatCount(kpis.valid)} ${large ? 'entradas' : 'ent.'}`,
        kpis.attendance !== null &&
          `${kpis.attendance}${large ? ' asistencia' : ''}`,
        kpis.raised !== null && formatMoneyCompact(kpis.raised),
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  return (
    <Link
      href={href}
      scroll={false}
      title={[event.name, tenant?.name ?? event.tenantSlug, kpiText]
        .filter(Boolean)
        .join(' · ')}
      className={cn(
        'block min-w-0 rounded-md border-l-4 bg-gray-50 transition-colors hover:bg-gray-100',
        large ? 'border border-stroke bg-white p-3 shadow-sm' : 'px-1.5 py-1',
      )}
      style={{ borderLeftColor: tenantColor(tenant) }}
    >
      <p
        className={cn(
          'truncate font-medium text-gray-900',
          large ? 'text-sm' : 'text-xs',
        )}
      >
        {event.name}
      </p>
      <p
        className={cn(
          'flex items-center gap-1.5 truncate text-gray-500',
          large ? 'text-xs' : 'text-[11px]',
        )}
      >
        <span>{formatEventDate(event.startingDate, 'HH:mm')}</span>
        {kpis?.status === 'live' && (
          <span className='inline-flex shrink-0 items-center gap-1 font-medium text-emerald-700'>
            <span className='size-1.5 rounded-full bg-emerald-500' />
            En curso
          </span>
        )}
        {label && (
          <span className='shrink-0 rounded bg-gray-200 px-1 font-medium text-gray-700'>
            {label}
          </span>
        )}
        {large && <span className='truncate'>· {tenant?.name}</span>}
        {visitors !== undefined && (
          <span className='inline-flex items-center gap-0.5'>
            <Eye className='size-3' />
            {visitors}
          </span>
        )}
      </p>
      {kpiText && (
        <p
          className={cn(
            'truncate font-medium text-gray-700 tabular-nums',
            large ? 'mt-1 text-xs' : 'text-[11px]',
          )}
        >
          {kpiText}
        </p>
      )}
    </Link>
  );
}
