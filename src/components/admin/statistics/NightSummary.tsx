'use client';

import { keepPreviousData } from '@tanstack/react-query';
import Link from 'next/link';
import { parseAsString, useQueryState } from 'nuqs';
import { useMemo, useState } from 'react';

import { capitalize } from '@/editions/words';
import { useWords, Word } from '@/components/instance/Word';
import { DayColumnsChart } from '@/components/admin/statistics/DayColumnsChart';
import { EntryCurveChart } from '@/components/admin/statistics/EntryCurveChart';
import {
  EmptyState,
  LegendKey,
  Meter,
  REFERENCE_COLOR,
  Section,
  ShareList,
  StatTile,
} from '@/components/admin/statistics/parts';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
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
  ANTICIPATION_LABELS,
  formatCount,
  formatDateTime,
  formatDay,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
  formatShare,
  formatTime,
  formatTimeWithSeconds,
  GENDER_LABELS,
  paceOf,
} from '@/lib/night-stats';
import { cn } from '@/lib/utils';
import { withdrawalPaymentMethodLabel } from '@/lib/withdrawal';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type Report = NonNullable<RouterOutputs['statistics']['getNightReport']>;
type Baseline = RouterOutputs['statistics']['getBaseline'];
type Night = RouterOutputs['statistics']['getNights']['nights'][number];

/** Cada cuánto se actualiza: en vivo seguido, después más tranquilo, cerrada nunca. */
function refreshInterval(report: Report | null | undefined) {
  if (!report) return false;
  if (report.status === 'live') return 30_000;
  if (report.status === 'after') return 60_000;
  if (report.status === 'upcoming' && report.startsAt) {
    const untilStart =
      new Date(report.startsAt).getTime() - new Date(report.asOf).getTime();
    return untilStart < 6 * 3_600_000 ? 60_000 : false;
  }
  return false;
}

function nightLabel(night: Night) {
  const [first, ...rest] = night.events;
  const names = rest.length ? `${first.name} y ${rest.length} más` : first.name;
  // El año, sólo si no es el de hoy: en el celular el nombre no entra.
  const year = night.key.slice(0, 4) !== String(new Date().getFullYear());
  return `${formatDay(night.key, { year })} · ${names}`;
}

export function NightSummary() {
  const [nightKey, setNightKey] = useQueryState('noche', parseAsString);
  const [eventId, setEventId] = useQueryState('evento', parseAsString);

  const nightsQuery = trpc.statistics.getNights.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const nights = useMemo(
    () => nightsQuery.data?.nights ?? [],
    [nightsQuery.data],
  );
  const night = useMemo(() => {
    if (!nightsQuery.data) return null;
    if (nightKey) return nights.find((item) => item.key === nightKey) ?? null;
    if (eventId) {
      return (
        nights.find((item) => item.events.some((e) => e.id === eventId)) ?? null
      );
    }
    return (
      nights.find((item) => item.key === nightsQuery.data.defaultKey) ?? null
    );
  }, [nightsQuery.data, nights, nightKey, eventId]);

  const selectedEvent =
    eventId && night?.events.some((item) => item.id === eventId)
      ? eventId
      : null;
  const eventIds = selectedEvent
    ? [selectedEvent]
    : (night?.events.map((item) => item.id).slice(0, 50) ?? []);

  const reportQuery = trpc.statistics.getNightReport.useQuery(
    { eventIds },
    {
      enabled: eventIds.length > 0,
      placeholderData: keepPreviousData,
      refetchInterval: (query) => refreshInterval(query.state.data),
    },
  );
  const baselineQuery = trpc.statistics.getBaseline.useQuery(
    { eventIds },
    { enabled: eventIds.length > 0, staleTime: 10 * 60_000 },
  );

  return (
    <>
      {nightsQuery.isLoading ? (
        <Skeleton className='h-9 w-full max-w-md' />
      ) : nights.length === 0 ? (
        <EmptyState>
          Todavía no hay eventos con fecha. Cuando haya uno, sus números van a
          aparecer acá.
        </EmptyState>
      ) : (
        <div className='flex flex-col gap-3'>
          <Select
            value={night?.key ?? ''}
            onValueChange={(value) => {
              setNightKey(value);
              setEventId(null);
            }}
          >
            <SelectTrigger
              className='w-full max-w-md min-w-0'
              aria-label='Fecha'
            >
              <SelectValue placeholder='Elegí un evento' />
            </SelectTrigger>
            <SelectContent>
              {nights.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  {nightLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {night && night.events.length > 1 && (
            <div
              className='flex flex-wrap gap-2'
              role='group'
              aria-label='Eventos de la fecha'
            >
              <EventChip
                selected={!selectedEvent}
                onClick={() => setEventId(null)}
              >
                Todos los eventos
              </EventChip>
              {night.events.map((item) => (
                <EventChip
                  key={item.id}
                  selected={selectedEvent === item.id}
                  onClick={() => {
                    setNightKey(night.key);
                    setEventId(item.id);
                  }}
                >
                  {item.name}
                </EventChip>
              ))}
            </div>
          )}
        </div>
      )}

      {nights.length > 0 &&
        (reportQuery.isLoading || (eventIds.length > 0 && !reportQuery.data) ? (
          reportQuery.isError ? (
            <EmptyState>
              No se pudieron cargar los números. Probá de nuevo en un rato.
            </EmptyState>
          ) : (
            <ReportSkeleton />
          )
        ) : !night ? (
          <EmptyState>No hay eventos en esa fecha, o se borraron.</EmptyState>
        ) : reportQuery.data ? (
          <div
            className={cn(
              'flex flex-col gap-4 transition-opacity',
              reportQuery.isPlaceholderData && 'opacity-60',
            )}
          >
            <NightReportView
              report={reportQuery.data}
              baseline={baselineQuery.data}
              onSelectEvent={(id) => {
                setNightKey(night.key);
                setEventId(id);
              }}
            />
          </div>
        ) : (
          <EmptyState>Esa fecha no tiene eventos para mostrar.</EmptyState>
        ))}
    </>
  );
}

function EventChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type='button'
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'max-w-full truncate rounded-full border px-3 py-1 text-sm transition-colors',
        selected
          ? 'border-accent bg-accent text-on-accent'
          : 'border-stroke/30 bg-white text-accent hover:bg-accent-ultra-light',
      )}
    >
      {children}
    </button>
  );
}

function ReportSkeleton() {
  return (
    <div className='flex flex-col gap-4' aria-busy aria-label='Cargando'>
      <Skeleton className='h-5 w-56' />
      <div className='grid grid-cols-2 gap-3 md:grid-cols-4'>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className='h-24' />
        ))}
      </div>
      <Skeleton className='h-72' />
      <div className='grid gap-4 lg:grid-cols-2'>
        <Skeleton className='h-64' />
        <Skeleton className='h-64' />
      </div>
    </div>
  );
}

function PhaseLine({ report }: { report: Report }) {
  const updated = `Actualizado ${formatTimeWithSeconds(report.asOf)}`;
  if (report.status === 'live') {
    return (
      <p className='flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600'>
        <span className='inline-flex items-center gap-1.5 font-medium text-green-700'>
          <span
            aria-hidden
            className='size-2 animate-pulse rounded-full bg-green-600'
          />
          En vivo
        </span>
        <span>{updated}. Se actualiza cada 30 segundos.</span>
      </p>
    );
  }
  if (report.status === 'after') {
    return (
      <p className='text-sm text-gray-600'>
        <span className='font-medium text-gray-900'>Terminó.</span> Hasta las{' '}
        {formatTime(report.countsUntil!)} puede sumar escaneos de celulares que
        suben tarde. {updated}.
      </p>
    );
  }
  if (report.status === 'upcoming') {
    return (
      <p className='text-sm text-gray-600'>
        <span className='font-medium text-gray-900'>Todavía no empezó:</span>{' '}
        empieza el {formatDateTime(report.startsAt!)}. {updated}.
      </p>
    );
  }
  return (
    <p className='text-sm text-gray-600'>
      <span className='font-medium text-gray-900'>Cerrada:</span> números
      finales.
    </p>
  );
}

function NightReportView({
  report,
  baseline,
  onSelectEvent,
}: {
  report: Report;
  baseline: Baseline | undefined;
  onSelectEvent: (id: string) => void;
}) {
  const words = useWords();
  const { tickets, organizers, unpaid } = report.totals;
  const open = report.status !== 'closed';
  const pastNights = baseline?.dates.length ?? 0;
  const unpaidTotal =
    unpaid.mercadoPago + unpaid.transfer + unpaid.checkout + unpaid.other;

  let attendanceDetail: React.ReactNode = null;
  if (baseline?.attendance && pastNights > 0) {
    const nightsText = pastNightsText(baseline, { noun: false });
    // En vivo, contra lo que había entrado a esta misma altura (interpolado
    // dentro del tramo de 15 minutos).
    const pace =
      report.status === 'live'
        ? paceOf(baseline, tickets, report.startsAt, report.asOf)
        : null;
    attendanceDetail = pace
      ? `A esta hora, ${nightsText} iban por ${formatShare(pace.expectedShare, 1)}`
      : pastNights === 1
        ? `La fecha anterior: ${formatPercent(baseline.attendance.mean)}`
        : `Promedio por fecha de ${nightsText}: ${formatPercent(baseline.attendance.mean)}`;
  }

  const aside = [
    organizers.valid > 0 &&
      `${formatCount(organizers.valid)} de ${words.organizers} (${formatCount(organizers.entered)} ingresaron)`,
    unpaidTotal > 0 && `${formatCount(unpaidTotal)} de reservas sin pagar`,
    tickets.scannedOutsideWindow > 0 &&
      `${formatCount(tickets.scannedOutsideWindow)} escaneadas fuera del horario del evento (pruebas)`,
  ].filter(Boolean);

  return (
    <>
      <PhaseLine report={report} />

      <div className='grid grid-cols-2 gap-3 md:grid-cols-4'>
        <StatTile
          label='Entradas'
          value={formatCount(tickets.valid)}
          detail={
            tickets.valid === 0
              ? 'Todavía ninguna'
              : tickets.sold === 0
                ? 'Todas sin cargo'
                : tickets.sold === tickets.valid
                  ? 'Todas pagas o a cobrar'
                  : `${formatCount(tickets.sold)} pagas o a cobrar`
          }
        />
        <StatTile
          label='Ingresaron'
          value={formatCount(tickets.entered)}
          detail={
            report.totals.firstEntryAt
              ? `Desde las ${formatTime(report.totals.firstEntryAt)}`
              : 'Todavía nadie'
          }
        />
        <StatTile
          label={open ? 'Faltan llegar' : 'No vinieron'}
          value={formatCount(tickets.pending)}
          detail={`${formatShare(tickets.pending, tickets.valid)} de las entradas`}
        />
        <StatTile
          label='Asistencia'
          value={
            report.status === 'upcoming'
              ? '-'
              : formatShare(tickets.entered, tickets.valid)
          }
          detail={attendanceDetail}
        />
      </div>
      {aside.length > 0 && (
        <p className='text-sm text-gray-600'>
          Aparte, sin contar en los totales: {aside.join(' · ')}.
        </p>
      )}

      <div className='grid items-start gap-4 lg:grid-cols-2'>
        <EntriesSection
          report={report}
          baseline={baseline}
          className='lg:col-span-2'
        />
        {report.events.length > 1 && (
          <EventsSection
            report={report}
            onSelectEvent={onSelectEvent}
            className='lg:col-span-2'
          />
        )}
        {report.hasPaidTickets && (
          <MoneySection report={report} className='lg:col-span-2' />
        )}
        {/* Dos columnas que se apilan solas: sin huecos entre secciones de alto distinto. */}
        <div className='flex min-w-0 flex-col gap-4'>
          <TicketTypesSection report={report} />
          <AnticipationSection report={report} />
        </div>
        <div className='flex min-w-0 flex-col gap-4'>
          <PeopleSection report={report} />
          {report.byOrganizer.length > 0 && (
            <OrganizersSection report={report} />
          )}
        </div>
      </div>
    </>
  );
}

/** "las últimas 6 fechas", "la fecha anterior con invitaciones". */
function pastNightsText(baseline: Baseline, { noun = true } = {}) {
  const count = baseline.dates.length;
  const kind =
    baseline.sameKind && baseline.invitationOnly ? ' con invitaciones' : '';
  return count === 1
    ? `la fecha anterior${kind}`
    : `las últimas ${count}${noun ? ' fechas' : ''}${kind}`;
}

/** Si no hay fechas anteriores del mismo tipo, con cuáles se compara. */
function baselineKindNote(baseline: Baseline) {
  if (baseline.sameKind || baseline.dates.length === 0) return '';
  return baseline.invitationOnly
    ? ' Todavía no hay otra fecha sólo con invitaciones: se compara con las de venta.'
    : ' Todavía no hay otra fecha con venta: se compara con las de invitaciones.';
}

function EntriesSection({
  report,
  baseline,
  className,
}: {
  report: Report;
  baseline: Baseline | undefined;
  className?: string;
}) {
  const { perStep, peak, quartiles } = report.entries;
  const pastNights = baseline?.dates.length ?? 0;
  const showBaseline =
    pastNights > 0 && report.totals.tickets.valid > 0 && !!report.startsAt;
  const hasEntries = perStep.length > 0;

  const facts = [
    report.totals.firstEntryAt && [
      'Primer ingreso',
      formatTime(report.totals.firstEntryAt),
    ],
    peak &&
      peak.entries > 0 && [
        'Pico',
        `${formatTime(peak.at)} (${formatCount(peak.entries)} en 15 min)`,
      ],
    // Con la noche abierta, la mitad de los que entraron hasta ahora confunde.
    report.status === 'closed' &&
      quartiles && ['Entró la mitad', formatTime(quartiles.p50)],
    report.totals.lastEntryAt && [
      report.status === 'closed' ? 'Último ingreso' : 'Último hasta ahora',
      formatTime(report.totals.lastEntryAt),
    ],
  ].filter(Boolean) as [string, string][];

  return (
    <Section
      title='Ingresos cada 15 minutos'
      className={className}
      description={
        showBaseline
          ? `La línea gris es cómo entraron ${pastNightsText(baseline!)} (promedio por fecha), en proporción a estas entradas.${baselineKindNote(baseline!)}`
          : pastNights === 0 && baseline
            ? 'Todavía no hay eventos anteriores para comparar.'
            : undefined
      }
    >
      {!hasEntries && !showBaseline ? (
        <EmptyState>
          Todavía no ingresó nadie. La curva aparece con el primer escaneo.
        </EmptyState>
      ) : (
        <>
          <div className='flex flex-wrap gap-x-4 gap-y-1'>
            <LegendKey kind='bar' color='var(--color-button)'>
              Ingresos
            </LegendKey>
            {showBaseline && (
              <LegendKey kind='line' color={REFERENCE_COLOR}>
                Fechas anteriores
              </LegendKey>
            )}
          </div>
          <EntryCurveChart
            steps={perStep}
            baseline={showBaseline ? baseline!.curve : []}
            valid={report.totals.tickets.valid}
            startsAt={report.startsAt}
            asOf={report.asOf}
            open={report.status !== 'closed'}
          />
          {!hasEntries && (
            <p className='text-sm text-gray-600'>Todavía no ingresó nadie.</p>
          )}
        </>
      )}
      {facts.length > 0 && (
        <dl className='grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4'>
          {facts.map(([label, value]) => (
            <div key={label} className='min-w-0'>
              <dt className='text-gray-600'>{label}</dt>
              <dd className='font-medium break-words text-gray-900 tabular-nums'>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Section>
  );
}

function EventsSection({
  report,
  onSelectEvent,
  className,
}: {
  report: Report;
  onSelectEvent: (id: string) => void;
  className?: string;
}) {
  const rows = [...report.events].sort(
    (a, b) => b.tickets.valid - a.tickets.valid,
  );
  return (
    <Section
      title='Por evento'
      description='Tocá un evento para ver su resumen solo.'
      className={className}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Evento</TableHead>
            <TableHead className='text-right'>Entradas</TableHead>
            <TableHead className='text-right'>Ingresaron</TableHead>
            <TableHead className='text-right'>Asistencia</TableHead>
            {report.hasPaidTickets && (
              <TableHead className='text-right'>Cobrado</TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className='max-w-56 sm:max-w-80'>
                <button
                  type='button'
                  className='max-w-full truncate text-left text-accent underline-offset-2 hover:underline'
                  onClick={() => onSelectEvent(row.id)}
                >
                  {row.name}
                </button>
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatCount(row.tickets.valid)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatCount(row.tickets.entered)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatShare(row.tickets.entered, row.tickets.valid)}
              </TableCell>
              {report.hasPaidTickets && (
                <TableCell className='text-right tabular-nums'>
                  {formatMoney(row.raised)}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

function MoneySection({
  report,
  className,
}: {
  report: Report;
  className?: string;
}) {
  const { money } = report;
  return (
    <Section
      title='Plata'
      className={className}
      description={
        <>
          Cobrado: lo que pagaron las compras, con el cargo por servicio. No
          descuenta la comisión del medio de pago ni devoluciones, que todavía
          no se guardan. Las compras arrepentidas, las de{' '}
          <Word of='organizers' /> y las reservas sin pagar no suman.
        </>
      }
    >
      <div className='grid grid-cols-2 gap-3 md:grid-cols-3'>
        <StatTile
          label='Cobrado'
          value={formatMoney(money.raised)}
          className='col-span-2 md:col-span-1'
        />
        <StatTile
          label='Promedio por entrada'
          value={
            money.paidTickets > 0
              ? formatMoney(money.raised / money.paidTickets)
              : '-'
          }
          detail={`${formatCount(money.paidTickets)} entradas pagas`}
        />
        <StatTile
          label='Compras pagas'
          value={formatCount(money.purchases)}
          detail={
            money.purchases > 0
              ? `${formatMoney(money.raised / money.purchases)} cada una, en promedio`
              : undefined
          }
        />
      </div>
      {money.byMethod.length > 0 && (
        <div className='flex flex-col gap-2'>
          <h3 className='text-sm font-medium text-gray-900'>
            Cobrado por medio de pago
          </h3>
          <ShareList
            rows={money.byMethod.map((row) => ({
              key: row.method ?? 'none',
              label: `${withdrawalPaymentMethodLabel(row.method)} · ${formatCount(row.purchases)} ${row.purchases === 1 ? 'compra' : 'compras'}`,
              value: row.raised,
              muted: row.method === null,
            }))}
            total={money.raised}
            formatValue={formatMoney}
          />
        </div>
      )}
      {money.byDay.length > 0 ? (
        <div className='flex flex-col gap-2'>
          <h3 className='text-sm font-medium text-gray-900'>Cobrado por día</h3>
          <DayColumnsChart
            days={money.byDay.map((row) => ({
              day: row.day,
              value: row.raised,
            }))}
            formatValue={formatMoney}
            formatAxis={formatMoneyCompact}
            valueLabel='Cobrado'
          />
        </div>
      ) : (
        <EmptyState>Todavía no hay compras pagas.</EmptyState>
      )}
      {money.withoutTickets > 0 && (
        <p className='text-sm text-gray-600'>
          {formatMoney(money.withoutTickets)} son de compras pagas cuyas
          entradas se borraron después: suman al cobrado, pero no a un tipo de
          entrada.
        </p>
      )}
    </Section>
  );
}

function TicketTypesSection({ report }: { report: Report }) {
  const rows = report.byTicketType;
  const paid = report.hasPaidTickets;
  // Lo de compras sin entradas va en su fila: así la columna suma el total.
  const unallocated = paid ? report.money.withoutTickets : 0;
  return (
    <Section
      title='Por tipo de entrada'
      description={
        paid
          ? 'Lo cobrado de cada compra se reparte entre sus entradas según el precio actual de cada tipo (el precio al que se compró no se guarda).'
          : undefined
      }
    >
      {rows.length === 0 ? (
        <EmptyState>Todavía no hay entradas.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tipo</TableHead>
              <TableHead className='text-right'>Entradas</TableHead>
              <TableHead className='text-right'>Ingresaron</TableHead>
              <TableHead className='text-right'>%</TableHead>
              {paid && <TableHead className='text-right'>Cobrado</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={`${row.category}-${row.name}`}>
                <TableCell className='max-w-44 truncate sm:max-w-64'>
                  {row.name}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatCount(row.valid)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatCount(row.entered)}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatShare(row.entered, row.valid)}
                </TableCell>
                {paid && (
                  <TableCell className='text-right tabular-nums'>
                    {formatMoney(row.raised)}
                  </TableCell>
                )}
              </TableRow>
            ))}
            {unallocated > 0 && (
              <TableRow>
                <TableCell className='max-w-44 text-gray-600 sm:max-w-64'>
                  <span className='block truncate'>Compras sin entradas</span>
                </TableCell>
                <TableCell className='text-right text-gray-600'>-</TableCell>
                <TableCell className='text-right text-gray-600'>-</TableCell>
                <TableCell className='text-right text-gray-600'>-</TableCell>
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
                  {formatCount(report.totals.tickets.valid)}
                </TableCell>
                <TableCell className='text-right font-medium tabular-nums'>
                  {formatCount(report.totals.tickets.entered)}
                </TableCell>
                <TableCell className='text-right font-medium tabular-nums'>
                  {formatShare(
                    report.totals.tickets.entered,
                    report.totals.tickets.valid,
                  )}
                </TableCell>
                {paid && (
                  <TableCell className='text-right font-medium tabular-nums'>
                    {formatMoney(report.money.raised)}
                  </TableCell>
                )}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      )}
    </Section>
  );
}

function AnticipationSection({ report }: { report: Report }) {
  const { buckets, duringNight } = report.anticipation;
  const total = buckets.reduce((sum, row) => sum + row.valid, 0);
  const lastDay = buckets.find((row) => row.bucket === 'lastDay')!;
  return (
    <Section
      title='Cuándo sacaron la entrada'
      description='Cuántos días antes del evento se compró, se canjeó o se emitió cada entrada, y qué parte de cada grupo ingresó.'
    >
      {total === 0 ? (
        <EmptyState>Todavía no hay entradas.</EmptyState>
      ) : (
        <>
          <ul className='flex flex-col gap-3'>
            {buckets.map((row) => (
              <li key={row.bucket} className='flex flex-col gap-1'>
                <div className='flex items-baseline justify-between gap-3 text-sm'>
                  <span className='min-w-0 text-gray-900'>
                    {ANTICIPATION_LABELS[row.bucket]}
                  </span>
                  <span className='shrink-0 text-gray-600 tabular-nums'>
                    {formatCount(row.valid)} ·{' '}
                    <span className='font-semibold text-gray-900'>
                      {formatShare(row.valid, total)}
                    </span>
                  </span>
                </div>
                <Meter share={row.valid / total} />
                {report.status !== 'upcoming' && row.valid > 0 && (
                  <p className='text-xs text-gray-600 tabular-nums'>
                    Ingresó el {formatShare(row.entered, row.valid)}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {duringNight.valid > 0 && report.status !== 'upcoming' && (
            <p className='text-sm text-gray-600'>
              {formatCount(duringNight.valid)}{' '}
              {duringNight.valid === 1 ? 'se sacó' : 'se sacaron'} con el evento
              ya empezado; ingresó el{' '}
              {formatShare(duringNight.entered, duringNight.valid)}.
            </p>
          )}
          {lastDay.valid === total && (
            <p className='text-sm text-gray-600'>
              Todas se sacaron el último día.
            </p>
          )}
          {report.ticketsByDay.length > 1 && (
            <div className='flex flex-col gap-2'>
              <h3 className='text-sm font-medium text-gray-900'>
                Entradas sacadas por día
              </h3>
              <DayColumnsChart
                days={report.ticketsByDay.map((row) => ({
                  day: row.day,
                  value: row.valid,
                }))}
                formatValue={formatCount}
                valueLabel='Entradas'
              />
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function PeopleSection({ report }: { report: Report }) {
  const { demographics, repeat } = report;
  const entered = report.totals.tickets.entered;
  return (
    <Section
      title='Quiénes entraron'
      description={
        entered > 0
          ? `Género y edad cargados en las ${formatCount(entered)} entradas que ingresaron. La edad es la que tenían el día del evento.`
          : undefined
      }
    >
      {entered === 0 ? (
        <EmptyState>Todavía no ingresó nadie.</EmptyState>
      ) : (
        <>
          <div className='grid gap-6 sm:grid-cols-2'>
            <div className='flex min-w-0 flex-col gap-3'>
              <h3 className='text-sm font-medium text-gray-900'>Género</h3>
              <ShareList
                total={entered}
                formatValue={(value) =>
                  `${formatShare(value, entered)} · ${formatCount(value)}`
                }
                rows={demographics.byGender
                  .filter((row) => row.entered > 0)
                  .map((row) => ({
                    key: row.gender,
                    label: GENDER_LABELS[row.gender] ?? row.gender,
                    value: row.entered,
                    muted: row.gender === 'unknown',
                  }))}
              />
            </div>
            <div className='flex min-w-0 flex-col gap-3'>
              <h3 className='text-sm font-medium text-gray-900'>Edad</h3>
              <ShareList
                total={entered}
                formatValue={(value) =>
                  `${formatShare(value, entered)} · ${formatCount(value)}`
                }
                rows={[
                  ...demographics.ageBands
                    .filter((band) => band.entered > 0)
                    .map((band) => ({
                      key: band.label,
                      label: `${band.label}${/^\d+$/.test(band.label) ? ' años' : ''}`,
                      value: band.entered,
                    })),
                  ...(demographics.unknownAge.entered > 0
                    ? [
                        {
                          key: 'unknown',
                          label: 'Sin dato',
                          value: demographics.unknownAge.entered,
                          muted: true,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>
          {demographics.bulkLoaded.valid > 0 && (
            <p className='text-sm text-gray-600'>
              {formatCount(demographics.bulkLoaded.valid)} entradas repiten la
              misma fecha de nacimiento y género 20 veces o más en un evento:
              parecen cargadas en masa y van como «sin dato».
            </p>
          )}
          {repeat.people > 0 && (
            <div className='flex flex-col gap-1 rounded-md bg-accent-ultra-light p-3'>
              <p className='text-sm text-gray-600'>Ya habían venido antes</p>
              <p className='text-xl font-semibold text-accent'>
                {formatCount(repeat.returning)} de {formatCount(repeat.people)}{' '}
                personas ({formatShare(repeat.returning, repeat.people)})
              </p>
              <p className='text-xs text-gray-600'>
                Por DNI: entraron a un evento de una fecha anterior de la
                productora.
              </p>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

const ORGANIZERS_SHOWN = 10;

function OrganizersSection({ report }: { report: Report }) {
  const words = useWords();
  const [showAll, setShowAll] = useState(false);
  const rows = report.byOrganizer.filter((row) => row.id);
  const direct = report.byOrganizer.find((row) => !row.id);
  const visible = showAll ? rows : rows.slice(0, ORGANIZERS_SHOWN);
  return (
    <Section
      title={capitalize(words.organizers)}
      description='Entradas que vendió o invitó cada uno, y cuántas ingresaron.'
    >
      {rows.length === 0 ? (
        <EmptyState>
          Ninguna de estas entradas tiene {words.organizer}.
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-8'>#</TableHead>
              <TableHead>
                <Word of='organizer' capital />
              </TableHead>
              <TableHead className='text-right'>Entradas</TableHead>
              <TableHead className='text-right'>Ingresaron</TableHead>
              <TableHead className='text-right'>%</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row, index) => (
              <TableRow key={row.id}>
                <TableCell className='text-gray-500 tabular-nums'>
                  {index + 1}
                </TableCell>
                <TableCell className='max-w-44 sm:max-w-64'>
                  <Link
                    href={`/admin/users/${row.id}`}
                    className='block truncate text-accent underline-offset-2 hover:underline'
                  >
                    {row.name}
                  </Link>
                </TableCell>
                <OrganizerCounts row={row} />
              </TableRow>
            ))}
          </TableBody>
          {direct && (
            <TableFooter>
              <TableRow>
                <TableCell />
                <TableCell className='max-w-44 font-normal text-gray-600 sm:max-w-64'>
                  <span className='block truncate'>
                    Sin <Word of='organizer' />
                  </span>
                </TableCell>
                <OrganizerCounts row={direct} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      )}
      {rows.length > ORGANIZERS_SHOWN && (
        <Button
          variant='ghost'
          size='sm'
          className='self-start'
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Ver menos' : `Ver los ${formatCount(rows.length)}`}
        </Button>
      )}
    </Section>
  );
}

function OrganizerCounts({ row }: { row: { valid: number; entered: number } }) {
  return (
    <>
      <TableCell className='text-right tabular-nums'>
        {formatCount(row.valid)}
      </TableCell>
      <TableCell className='text-right tabular-nums'>
        {formatCount(row.entered)}
      </TableCell>
      <TableCell className='text-right tabular-nums'>
        {formatShare(row.entered, row.valid)}
      </TableCell>
    </>
  );
}
