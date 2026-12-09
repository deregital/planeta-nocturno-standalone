import type { CalendarTenant } from '@/server/control/calendar-tenants';
import type { TonightNight } from '@/server/control/night-kpis-data';

import {
  CalendarDays,
  ChevronRight,
  CalendarClock,
  TriangleAlert,
} from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';

import AutoRefresh from '@/components/control/AutoRefresh';
import {
  AttendanceBar,
  formatNightHours,
  fromNow,
  KpiTile,
  PaceLabel,
  pastDatesText,
  StatusBadge,
  TenantName,
} from '@/components/control/kpis';
import { Button } from '@/components/ui/button';
import {
  formatCount,
  formatMoneyCompact,
  formatPercent,
  formatTime,
  nightSchedule,
} from '@/lib/night-stats';
import { getCalendarTenants } from '@/server/control/calendar-tenants';
import { requireAnyPermissionOrRedirect } from '@/server/control/can-manage-tenants';
import { getTonightBoard } from '@/server/control/night-kpis-data';
import { TENANT_READ_PERMISSIONS } from '@/server/control/tenant-access';

/** Cada cuánto se vuelve a pedir la página (con la pestaña a la vista). */
const REFRESH_SECONDS = 45;

export const dynamic = 'force-dynamic';

export default async function TonightPage() {
  const { session, permissions } = await requireAnyPermissionOrRedirect(
    TENANT_READ_PERMISSIONS,
    '/' as Route,
  );
  const tenants = await getCalendarTenants(session.user.id, permissions);
  const tenantBySlug = new Map(tenants.map((tenant) => [tenant.slug, tenant]));
  const board = await getTonightBoard(tenants);
  const now = new Date(board.asOf);
  const { totals } = board;

  const groups = [
    { statuses: ['live'], title: 'En curso' },
    { statuses: ['upcoming'], title: 'Por empezar' },
    { statuses: ['after', 'closed'], title: 'Terminados' },
  ] as const;
  const plural = (count: number, one: string, many: string) =>
    `${formatCount(count)} ${count === 1 ? one : many}`;

  return (
    <div className='min-w-0 space-y-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'>
        <div className='min-w-0'>
          <p className='text-sm font-medium text-accent'>Panel central</p>
          <h1 className='text-2xl font-bold text-gray-900 sm:text-3xl'>
            Eventos de hoy
          </h1>
          <p className='mt-1 text-sm text-gray-600'>
            Los eventos de la fecha de hoy de {tenants.length}{' '}
            {tenants.length === 1 ? 'plataforma' : 'plataformas'}, y los de ayer
            que siguen abiertos. La fecha cambia a las 06:00: un evento que
            empieza a la 01:00 es del día anterior.
          </p>
        </div>
        <AutoRefresh asOf={board.asOf} seconds={REFRESH_SECONDS} />
      </div>

      <section
        aria-label='Totales de hoy'
        className='grid grid-cols-2 gap-3 lg:grid-cols-4'
      >
        <KpiTile
          label='Adentro ahora'
          value={formatCount(totals.inside)}
          hint={
            totals.live === 0
              ? 'Ningún evento en curso'
              : `En ${plural(totals.live, 'evento en curso', 'eventos en curso')}`
          }
        />
        <KpiTile
          label='Por llegar'
          value={formatCount(totals.pending)}
          hint='Con entrada para los eventos en curso, sin ingresar todavía'
        />
        <KpiTile
          label='Asistencia'
          value={
            totals.attendance === null ? '—' : formatPercent(totals.attendance)
          }
          hint={
            totals.attendance === null
              ? 'Ningún evento en curso'
              : `De los eventos en curso: ${formatCount(totals.inside)} de ${formatCount(totals.liveValid)}`
          }
        />
        <KpiTile
          label='Por empezar'
          value={formatCount(totals.upcomingValid)}
          hint={
            totals.upcoming === 0
              ? 'Ningún evento por empezar hoy'
              : `Entradas en ${plural(totals.upcoming, 'evento que todavía no empezó', 'eventos que todavía no empezaron')}`
          }
        />
      </section>

      {board.unreachableTenants.length > 0 && (
        <p className='flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900'>
          <TriangleAlert className='mt-0.5 size-4 shrink-0' />
          <span>
            Sin datos de{' '}
            {board.unreachableTenants.map((tenant) => tenant.name).join(', ')}:{' '}
            {board.unreachableTenants.length === 1
              ? 'no respondió'
              : 'no respondieron'}{' '}
            a tiempo. Probamos de nuevo en la próxima actualización.
          </span>
        </p>
      )}

      {board.nights.length === 0 ? (
        <div className='flex flex-col items-center gap-3 rounded-xl border border-stroke bg-white p-8 text-center'>
          <CalendarClock className='size-8 text-gray-400' />
          <div>
            <p className='font-medium text-gray-900'>No hay eventos hoy</p>
            <p className='mt-1 text-sm text-gray-600'>
              Acá aparecen los de la fecha de hoy, hasta las 06:00 de mañana.
            </p>
          </div>
          <Button asChild variant='ghost' size='sm'>
            <Link href={'/calendar' as Route}>
              <CalendarDays />
              Ver el calendario
            </Link>
          </Button>
        </div>
      ) : (
        groups.map(({ statuses, title }) => {
          const nights = board.nights.filter((night) =>
            (statuses as readonly string[]).includes(night.status),
          );
          if (nights.length === 0) return null;
          return (
            <section key={title} className='space-y-3'>
              <h2 className='text-sm font-semibold text-gray-900'>
                {title}{' '}
                <span className='font-normal text-gray-500'>
                  ({nights.length})
                </span>
              </h2>
              <div className='grid gap-3 md:grid-cols-2 xl:grid-cols-3'>
                {nights.map((night) => (
                  <NightCard
                    key={`${night.tenantSlug}:${night.event.id}`}
                    night={night}
                    tenant={tenantBySlug.get(night.tenantSlug)}
                    now={now}
                  />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

function NightCard({
  night,
  tenant,
  now,
}: {
  night: TonightNight;
  tenant: CalendarTenant | undefined;
  now: Date;
}) {
  const { event, numbers, comparison, status } = night;
  const href = `/night/${night.tenantSlug}/${event.id}` as Route;
  const { countsUntil } = nightSchedule(event);

  return (
    <article className='flex min-w-0 flex-col gap-3 rounded-xl border border-stroke bg-white p-4 shadow-sm'>
      <div className='flex items-start justify-between gap-2'>
        <TenantName tenant={tenant} fallback={night.tenantSlug} />
        <StatusBadge status={status} />
      </div>
      <div className='min-w-0'>
        <h3 className='line-clamp-2 font-semibold text-gray-900'>
          {event.name}
        </h3>
        <p className='mt-0.5 truncate text-xs text-gray-500'>
          {status === 'upcoming'
            ? `Empieza ${fromNow(event.startingDate, now)} · ${formatNightHours(event.startingDate, event.endingDate)}`
            : formatNightHours(event.startingDate, event.endingDate)}
          {event.locationName && ` · ${event.locationName}`}
        </p>
      </div>

      {numbers === null ? (
        <p className='flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>
          <TriangleAlert className='mt-0.5 size-4 shrink-0' />
          Sin datos: la plataforma no respondió. Probamos de nuevo en la próxima
          actualización.
        </p>
      ) : status === 'upcoming' ? (
        <dl className='grid grid-cols-2 gap-3'>
          <Figure label='Entradas' value={formatCount(numbers.valid)} />
          {numbers.paid && (
            <Figure
              label='Recaudado'
              value={formatMoneyCompact(numbers.raised)}
            />
          )}
        </dl>
      ) : (
        <>
          <dl className='grid grid-cols-2 gap-3'>
            <Figure
              label={status === 'live' ? 'Adentro' : 'Ingresaron'}
              value={formatCount(numbers.entered)}
              hint={`de ${formatCount(numbers.valid)} entradas`}
            />
            <Figure
              label={status === 'closed' ? 'No vinieron' : 'Por llegar'}
              value={formatCount(numbers.pending)}
            />
          </dl>
          <div className='space-y-1.5'>
            <AttendanceBar
              rate={numbers.attendance}
              expected={comparison?.expected}
              label={`Asistencia ${formatPercent(numbers.attendance)}`}
            />
            <p className='text-xs text-gray-600'>
              <span className='font-medium text-gray-900'>
                {formatPercent(numbers.attendance)}
              </span>{' '}
              de asistencia
              {comparison?.expected != null &&
                ` · a esta hora se esperaba ${formatPercent(comparison.expected)}`}
              {status !== 'live' &&
                comparison &&
                ` · ${pastDatesText(comparison)}: ${formatPercent(comparison.attendanceMean)}${comparison.dates > 1 ? ' en promedio' : ''}`}
            </p>
            {status === 'after' && countsUntil && (
              <p className='text-xs text-gray-500'>
                Hasta las {formatTime(countsUntil)} pueden sumar escaneos de
                celulares que suben tarde.
              </p>
            )}
          </div>
          {status === 'live' && (
            <div className='space-y-1'>
              <PaceLabel pace={comparison?.pace ?? null} />
              {comparison && (
                <p className='text-xs text-gray-500'>
                  Contra {pastDatesText(comparison)}, a la misma hora desde que
                  empezó.
                </p>
              )}
            </div>
          )}
        </>
      )}

      <div className='mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-stroke pt-3 text-xs text-gray-500'>
        <span className='min-w-0'>
          {numbers?.lastEntryAt && status !== 'upcoming'
            ? `Último ingreso ${status === 'live' ? fromNow(numbers.lastEntryAt, now) : `a las ${formatTime(numbers.lastEntryAt)}`}`
            : null}
          {numbers?.paid &&
            status !== 'upcoming' &&
            `${numbers.lastEntryAt ? ' · ' : ''}Recaudado ${formatMoneyCompact(numbers.raised)}`}
        </span>
        <Link
          href={href}
          className='inline-flex items-center gap-0.5 font-medium text-accent hover:underline'
        >
          Ver el evento
          <ChevronRight className='size-4' />
        </Link>
      </div>
    </article>
  );
}

function Figure({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className='min-w-0'>
      <dt className='text-xs text-gray-500'>{label}</dt>
      <dd className='text-2xl font-semibold text-gray-900'>{value}</dd>
      {hint && <dd className='text-xs text-gray-500'>{hint}</dd>}
    </div>
  );
}
