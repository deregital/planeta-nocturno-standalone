import type { NightDetail } from '@/server/control/night-kpis-data';

import { ChevronLeft, MapPin, TriangleAlert } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { calendarHref } from '@/app/control/(protected)/calendar/calendar-params';
import EntryCurveChart from '@/components/control/EntryCurveChart';
import {
  baselineKindNote,
  formatNightDate,
  formatNightSpan,
  fromNow,
  KpiTile,
  PaceLabel,
  pastDatesText,
  StatusBadge,
  TenantName,
} from '@/components/control/kpis';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ENTRY_CURVE_STEP_MINUTES,
  formatCount,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
  formatShare,
  formatTime,
  nightSchedule,
} from '@/lib/night-stats';
import { cn } from '@/lib/utils';
import { getCalendarTenants } from '@/server/control/calendar-tenants';
import { requireAnyPermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  type BoardComparison,
  entryCurvePoints,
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

  const { event, metrics, status, comparison, baseline } = detail;
  const now = new Date(metrics.asOf);
  const paid = isPaidNight(metrics);
  const curve = entryCurvePoints(
    metrics,
    nightSchedule(event).start ?? event.startingDate,
    baseline,
    status === 'live' ? metrics.asOf : null,
  );
  const attendance = formatShare(
    metrics.tickets.entered,
    metrics.tickets.valid,
  );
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
              hint={`${attendance} de asistencia`}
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
            value={formatMoneyCompact(metrics.raised)}
            hint={`${formatMoney(metrics.raised)}, sin las compras arrepentidas`}
          />
        ) : (
          status !== 'upcoming' && (
            <KpiTile
              label='Primer ingreso'
              value={
                metrics.firstEntryAt ? formatTime(metrics.firstEntryAt) : '—'
              }
              hint={
                metrics.lastEntryAt
                  ? `Último a las ${formatTime(metrics.lastEntryAt)}`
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
            {comparisonText(comparison, status, attendance)}
          </p>
          {baselineKindNote(comparison) && (
            <p className='text-xs text-gray-500'>
              {baselineKindNote(comparison)}
            </p>
          )}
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
            stepMinutes={ENTRY_CURVE_STEP_MINUTES}
            referenceLabel={comparison ? pastDatesText(comparison) : null}
          />
        )}
        {paid && metrics.firstEntryAt && metrics.lastEntryAt && (
          <p className='mt-4 text-xs text-gray-500'>
            Primer ingreso a las {formatTime(metrics.firstEntryAt)} · último a
            las {formatTime(metrics.lastEntryAt)}
          </p>
        )}
      </section>

      {metrics.byTicketType.length > 0 && (
        <TicketTypesTable
          metrics={metrics}
          paid={paid}
          showEntries={status !== 'upcoming'}
        />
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
        {metrics.entryWindow.endCapped && (
          <p>
            El fin cargado está a más de 24 horas del inicio: el evento se
            cuenta hasta 24 horas después de empezar.
          </p>
        )}
      </footer>
    </Shell>
  );
}

/** La comparación con las fechas anteriores, con las palabras de admin. */
function comparisonText(
  comparison: BoardComparison,
  status: NightDetail['status'],
  attendance: string,
) {
  const dates = pastDatesText(comparison);
  const one = comparison.dates === 1;
  const mean = formatPercent(comparison.attendanceMean);
  const closedAt = one
    ? `La fecha anterior cerró en ${mean}.`
    : `Cerraron, en promedio por fecha, en ${mean}.`;
  if (status === 'live' && comparison.expected !== null) {
    return `A esta hora, ${dates} ${one ? 'iba' : 'iban'} por ${formatPercent(comparison.expected)}; este va por ${attendance}. ${closedAt}`;
  }
  if (status === 'upcoming') {
    return `${dates.charAt(0).toUpperCase()}${dates.slice(1)} ${one ? 'tuvo' : 'tuvieron'} ${mean} de asistencia${one ? '' : ', en promedio por fecha'}.`;
  }
  return `Este evento ${status === 'closed' ? 'cerró' : 'va'} con ${attendance} de asistencia; ${dates}: ${mean}${one ? '' : ' en promedio por fecha'}.`;
}

/**
 * Entradas, ingresos y lo cobrado por tipo (lo mismo que el panel de la
 * productora): lo de compras sin entradas va en su fila, así la columna suma
 * lo recaudado.
 */
function TicketTypesTable({
  metrics,
  paid,
  showEntries,
}: {
  metrics: NightDetail['metrics'];
  paid: boolean;
  showEntries: boolean;
}) {
  const rows = metrics.byTicketType;
  const unallocated = paid
    ? Math.round(metrics.raisedUnallocated * 100) / 100
    : 0;
  const { valid, entered } = metrics.tickets;
  return (
    <section className='space-y-3'>
      <div>
        <h2 className='text-sm font-semibold text-gray-900'>
          Por tipo de entrada
        </h2>
        {paid && (
          <p className='text-xs text-gray-500'>
            Lo cobrado de cada compra se reparte entre sus entradas según el
            precio actual de cada tipo.
          </p>
        )}
      </div>
      <div className='rounded-xl border border-stroke bg-white shadow-sm'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tipo</TableHead>
              <TableHead className='text-right'>Entradas</TableHead>
              {showEntries && (
                <TableHead className='text-right'>Ingresaron</TableHead>
              )}
              {paid && <TableHead className='text-right'>Cobrado</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((type) => (
              <TableRow key={type.id}>
                <TableCell className='whitespace-normal break-words'>
                  {type.name}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatCount(type.valid)}
                </TableCell>
                {showEntries && (
                  <TableCell className='text-right tabular-nums'>
                    {formatCount(type.entered)}
                    <span className='text-gray-500'>
                      {' · '}
                      {formatShare(type.entered, type.valid)}
                    </span>
                  </TableCell>
                )}
                {paid && (
                  <TableCell className='text-right tabular-nums'>
                    {formatMoney(type.raised)}
                  </TableCell>
                )}
              </TableRow>
            ))}
            {unallocated > 0 && (
              <TableRow>
                <TableCell className='whitespace-normal break-words text-gray-600'>
                  Compras sin entradas
                </TableCell>
                <TableCell className='text-right text-gray-600'>-</TableCell>
                {showEntries && (
                  <TableCell className='text-right text-gray-600'>-</TableCell>
                )}
                <TableCell className='text-right tabular-nums'>
                  {formatMoney(unallocated)}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
          {(rows.length > 1 || unallocated > 0) && (
            <TableFooter>
              <TableRow>
                <TableCell className='font-medium'>Total</TableCell>
                <TableCell className='text-right font-medium tabular-nums'>
                  {formatCount(valid)}
                </TableCell>
                {showEntries && (
                  <TableCell className='text-right font-medium tabular-nums'>
                    {formatCount(entered)}
                    <span className='text-gray-500'>
                      {' · '}
                      {formatShare(entered, valid)}
                    </span>
                  </TableCell>
                )}
                {paid && (
                  <TableCell className='text-right font-medium tabular-nums'>
                    {formatMoney(metrics.raised)}
                  </TableCell>
                )}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
    </section>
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
