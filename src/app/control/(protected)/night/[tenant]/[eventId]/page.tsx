import type { NightDetail } from '@/server/control/night-kpis-data';

import { ChevronLeft, MapPin, TriangleAlert } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { calendarHref } from '@/app/control/(protected)/calendar/calendar-params';
import EntryCurveChart from '@/components/control/EntryCurveChart';
import {
  formatCount,
  formatMoney,
  formatMoneyShort,
  formatNightDate,
  formatNightSpan,
  formatRate,
  fromNow,
  KpiTile,
  PaceLabel,
  previousNightsLabel,
  StatusBadge,
  TenantName,
} from '@/components/control/kpis';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { getCalendarTenants } from '@/server/control/calendar-tenants';
import { requireAnyPermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  entryCurve,
  isOnBoard,
  isPaidNight,
} from '@/server/control/night-kpis';
import {
  controlTimeouts,
  getNightDetail,
} from '@/server/control/night-kpis-data';
import { TENANT_READ_PERMISSIONS } from '@/server/control/tenant-access';
import { logger } from '@/server/observability/logger';
import { createTenantDeadline } from '@/server/pluto/tenant-deadline';
import { attendanceRate } from '@/server/services/nightMetrics';

const CURVE_STEP_MINUTES = 10;

export const dynamic = 'force-dynamic';

export default async function NightPage({
  params,
}: {
  params: Promise<{ tenant: string; eventId: string }>;
}) {
  const { session, permissions } = await requireAnyPermissionOrRedirect(
    TENANT_READ_PERMISSIONS,
    '/' as Route,
  );
  const { tenant: tenantSlug, eventId } = await params;
  const tenants = await getCalendarTenants(session.user.id, permissions);
  const tenant = tenants.find((item) => item.slug === tenantSlug);
  if (!tenant) notFound();

  let detail: NightDetail | null;
  try {
    detail = await createTenantDeadline(controlTimeouts)(() =>
      getNightDetail(tenant, eventId),
    );
  } catch (error) {
    logger.error('Unable to load night detail', {
      instance_key: tenant.slug,
      error,
    });
    return (
      <Shell back={backLinks(null)}>
        <p className='flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900'>
          <TriangleAlert className='mt-0.5 size-4 shrink-0' />
          Sin datos: {tenant.name} no respondió a tiempo. Probá de nuevo en un
          rato.
        </p>
      </Shell>
    );
  }
  if (!detail) notFound();

  const { event, metrics, status, comparison, reference } = detail;
  const now = new Date(metrics.asOf);
  const paid = isPaidNight(metrics);
  const curve = entryCurve(metrics, reference, CURVE_STEP_MINUTES);
  const attendance = attendanceRate(metrics.tickets);
  const unpaid = Object.values(metrics.unpaid).reduce((a, b) => a + b, 0);
  const free = metrics.tickets.valid - metrics.tickets.sold;

  return (
    <Shell back={backLinks(event, now)}>
      <header className='space-y-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <TenantName tenant={tenant} fallback={tenant.slug} />
          <StatusBadge status={status} />
        </div>
        <h1 className='text-2xl font-bold break-words text-gray-900 sm:text-3xl'>
          {event.name}
        </h1>
        <p className='text-sm text-gray-700'>
          {formatNightSpan(event.startingDate, event.endingDate)}
        </p>
        {event.locationName && (
          <p className='flex items-start gap-1.5 text-sm text-gray-600'>
            <MapPin className='mt-0.5 size-4 shrink-0' />
            <span className='min-w-0 break-words'>
              {event.locationName}
              {event.locationAddress && ` · ${event.locationAddress}`}
            </span>
          </p>
        )}
      </header>

      <section
        aria-label='Números del evento'
        className={cn(
          'grid grid-cols-2 gap-3',
          status === 'upcoming' ? 'lg:grid-cols-3' : 'lg:grid-cols-4',
        )}
      >
        <KpiTile
          label='Entradas'
          value={formatCount(metrics.tickets.valid)}
          hint={
            paid
              ? [
                  `${formatCount(metrics.tickets.sold)} vendidas`,
                  free > 0 && `${formatCount(free)} sin cargo`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Sin cargo o por invitación'
          }
        />
        {status === 'upcoming' ? (
          <KpiTile
            label='Empieza'
            value={formatNightDate(event.startingDate, 'HH:mm')}
            hint={fromNow(event.startingDate, now)}
          />
        ) : (
          <>
            <KpiTile
              label={status === 'live' ? 'Adentro' : 'Ingresaron'}
              value={formatCount(metrics.tickets.entered)}
              hint={`${formatRate(attendance)} de asistencia`}
            />
            <KpiTile
              label={status === 'closed' ? 'No vinieron' : 'Por llegar'}
              value={formatCount(metrics.tickets.pending)}
              hint={
                metrics.tickets.scannedOutsideWindow > 0
                  ? `Sin contar ${formatCount(metrics.tickets.scannedOutsideWindow)} escaneadas fuera de horario`
                  : 'Con entrada y sin ingresar'
              }
            />
          </>
        )}
        {paid ? (
          <KpiTile
            label='Recaudado'
            value={formatMoneyShort(metrics.raised)}
            hint={`${formatMoney(metrics.raised)}, sin las compras arrepentidas`}
          />
        ) : (
          status !== 'upcoming' && (
            <KpiTile
              label='Primer ingreso'
              value={
                metrics.firstEntryAt
                  ? formatNightDate(metrics.firstEntryAt, 'HH:mm')
                  : '—'
              }
              hint={
                metrics.lastEntryAt
                  ? `Último a las ${formatNightDate(metrics.lastEntryAt, 'HH:mm')}`
                  : 'Todavía no entró nadie'
              }
            />
          )
        )}
      </section>

      {comparison && (
        <section className='space-y-1 rounded-xl border border-stroke bg-white p-4 shadow-sm'>
          {status === 'live' && <PaceLabel pace={comparison.pace} />}
          <p className='text-sm text-gray-700'>
            {status === 'live' && comparison.expected !== null
              ? `A esta hora, ${previousNightsLabel(comparison.nights)} ${comparison.nights === 1 ? 'iba' : 'iban'} por el ${formatRate(comparison.expected)}; este va por el ${formatRate(attendance)}. ${comparison.nights === 1 ? 'Aquel cerró' : 'Aquellos cerraron, en promedio,'} en el ${formatRate(comparison.finalRate)}.`
              : `Este evento cerró con ${formatRate(attendance)} de asistencia; ${previousNightsLabel(comparison.nights)} ${comparison.nights === 1 ? 'cerró' : 'cerraron, en promedio,'} en el ${formatRate(comparison.finalRate)}.`}
          </p>
        </section>
      )}

      <section className='rounded-xl border border-stroke bg-white p-4 shadow-sm'>
        <h2 className='mb-4 text-sm font-semibold text-gray-900'>
          Cómo fue entrando la gente
        </h2>
        {curve.length === 0 ? (
          <p className='py-8 text-center text-sm text-gray-500'>
            {status === 'upcoming'
              ? 'Cuando empiece a entrar gente, acá vas a ver la curva.'
              : 'No hubo ingresos en el horario del evento.'}
          </p>
        ) : (
          <EntryCurveChart
            points={curve}
            stepMinutes={CURVE_STEP_MINUTES}
            referenceNights={reference?.nights ?? null}
          />
        )}
        {paid && metrics.firstEntryAt && metrics.lastEntryAt && (
          <p className='mt-4 text-xs text-gray-500'>
            Primer ingreso a las{' '}
            {formatNightDate(metrics.firstEntryAt, 'HH:mm')} · último a las{' '}
            {formatNightDate(metrics.lastEntryAt, 'HH:mm')}
          </p>
        )}
      </section>

      {metrics.byTicketType.length > 0 && (
        <section className='space-y-3'>
          <h2 className='text-sm font-semibold text-gray-900'>
            Por tipo de entrada
          </h2>
          <div className='rounded-xl border border-stroke bg-white shadow-sm'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tipo</TableHead>
                  <TableHead className='text-right'>Entradas</TableHead>
                  {status !== 'upcoming' && (
                    <TableHead className='text-right'>Ingresaron</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.byTicketType.map((type) => (
                  <TableRow key={type.id}>
                    <TableCell className='whitespace-normal break-words'>
                      {type.name}
                    </TableCell>
                    <TableCell className='text-right tabular-nums'>
                      {formatCount(type.valid)}
                    </TableCell>
                    {status !== 'upcoming' && (
                      <TableCell className='text-right tabular-nums'>
                        {formatCount(type.entered)}
                        <span className='text-gray-500'>
                          {' · '}
                          {formatRate(attendanceRate(type))}
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <footer className='space-y-1 text-xs text-gray-500'>
        {metrics.organizers.valid > 0 && (
          <p>
            Aparte, {formatCount(metrics.organizers.valid)} entradas de
            organizadores ({formatCount(metrics.organizers.entered)}{' '}
            ingresaron): no suman en los números de arriba.
          </p>
        )}
        {unpaid > 0 && (
          <p>
            {formatCount(unpaid)}{' '}
            {unpaid === 1
              ? 'entrada reservada sin pagar'
              : 'entradas reservadas sin pagar'}{' '}
            tampoco suman.
          </p>
        )}
        {metrics.entryWindow.fallback && (
          <p>
            Las fechas del evento están mal cargadas: para contar ingresos se
            usó un horario de 12 horas.
          </p>
        )}
      </footer>
    </Shell>
  );
}

function backLinks(
  event: { startingDate: string; endingDate: string } | null,
  now = new Date(),
) {
  const month = formatNightDate(
    event?.startingDate ?? now.toISOString(),
    'yyyy-MM',
  );
  const links: { href: Route; label: string }[] = [];
  if (event && isOnBoard(event, now)) {
    links.push({ href: '/tonight' as Route, label: 'Hoy' });
  }
  links.push({
    href: calendarHref({ month, tenant: null, event: null }),
    label: `Calendario de ${formatNightDate(`${month}-15T12:00:00Z`, 'MMMM')}`,
  });
  return links;
}

function Shell({
  back,
  children,
}: {
  back: { href: Route; label: string }[];
  children: React.ReactNode;
}) {
  return (
    <div className='mx-auto min-w-0 max-w-4xl space-y-6'>
      <nav aria-label='Volver' className='flex flex-wrap gap-x-4 gap-y-1'>
        {back.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className='inline-flex items-center gap-0.5 text-sm font-medium text-accent hover:underline'
          >
            <ChevronLeft className='size-4' />
            {link.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
