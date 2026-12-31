'use client';

import { keepPreviousData } from '@tanstack/react-query';
import Link from 'next/link';
import { parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';
import { useMemo, useState } from 'react';

import { capitalize } from '@/editions/words';
import { useWords, Word } from '@/components/instance/Word';
import {
  EmptyState,
  LegendKey,
  Section,
  ShareList,
  StatTile,
} from '@/components/admin/statistics/parts';
import {
  SeasonAnticipationChart,
  SeasonNightsChart,
  type SeasonMetric,
} from '@/components/admin/statistics/SeasonCharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  addDays,
  formatCount,
  formatDay,
  formatMoney,
  formatPercent,
  formatShare,
  rangeFooter,
  todayNightKey,
} from '@/lib/night-stats';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type Season = RouterOutputs['statistics']['getSeason'];
type SeasonNight = Season['nights'][number];

const RANGES = [
  'ultimos-30-dias',
  'ultimos-90-dias',
  'este-anio',
  'ultimos-12-meses',
  'personalizado',
] as const;
type RangeId = (typeof RANGES)[number];

const RANGE_LABELS: Record<RangeId, string> = {
  'ultimos-30-dias': 'Últimos 30 días',
  'ultimos-90-dias': 'Últimos 90 días',
  'este-anio': 'Este año',
  'ultimos-12-meses': 'Últimos 12 meses',
  personalizado: 'Elegir fechas',
};

/** El servidor no acepta rangos más largos (ver SEASON_MAX_DAYS). */
const MAX_DAYS = 400;

function rangeFor(id: RangeId, today: string) {
  switch (id) {
    case 'ultimos-30-dias':
      return { from: addDays(today, -29), to: today };
    case 'este-anio':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'ultimos-12-meses':
      return { from: addDays(today, -364), to: today };
    default:
      return { from: addDays(today, -89), to: today };
  }
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

function nightName(night: SeasonNight) {
  const [first, ...rest] = night.events;
  if (!first) return '';
  return rest.length ? `${first.name} y ${rest.length} más` : first.name;
}

export function SeasonSummary({
  onSelectNight,
}: {
  onSelectNight: (key: string) => void;
}) {
  const today = useMemo(() => todayNightKey(), []);
  const [params, setParams] = useQueryStates({
    rango: parseAsStringLiteral(RANGES).withDefault('ultimos-90-dias'),
    desde: parseAsString,
    hasta: parseAsString,
  });
  const preset = rangeFor(params.rango, today);
  const custom = params.rango === 'personalizado';
  const from = custom ? (params.desde ?? preset.from) : preset.from;
  const to = custom ? (params.hasta ?? preset.to) : preset.to;
  const rangeError =
    from > to
      ? 'La fecha de inicio es posterior a la de fin.'
      : daysBetween(from, to) >= MAX_DAYS
        ? `Elegí un rango de hasta ${MAX_DAYS} días.`
        : null;

  const seasonQuery = trpc.statistics.getSeason.useQuery(
    { from, to },
    {
      enabled: !rangeError,
      placeholderData: keepPreviousData,
      staleTime: 5 * 60_000,
    },
  );

  return (
    <>
      <div className='flex flex-wrap items-end gap-3'>
        <div className='flex w-full max-w-56 flex-col gap-1'>
          <Label htmlFor='season-range' className='text-gray-700'>
            Fechas
          </Label>
          <Select
            value={params.rango}
            onValueChange={(value) => {
              const id = value as RangeId;
              setParams(
                id === 'personalizado'
                  ? { rango: id, desde: from, hasta: to }
                  : {
                      rango: id === 'ultimos-90-dias' ? null : id,
                      desde: null,
                      hasta: null,
                    },
              );
            }}
          >
            <SelectTrigger id='season-range' className='w-full bg-white'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGES.map((id) => (
                <SelectItem key={id} value={id}>
                  {RANGE_LABELS[id]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {custom && (
          <>
            <DateField
              id='season-from'
              label='Desde'
              value={from}
              onChange={(value) => setParams({ desde: value })}
            />
            <DateField
              id='season-to'
              label='Hasta'
              value={to}
              onChange={(value) => setParams({ hasta: value })}
            />
          </>
        )}
      </div>

      {rangeError ? (
        <EmptyState>{rangeError}</EmptyState>
      ) : seasonQuery.data ? (
        <div
          className={cn(
            'flex flex-col gap-4 transition-opacity',
            seasonQuery.isPlaceholderData && 'opacity-60',
          )}
        >
          <SeasonView season={seasonQuery.data} onSelectNight={onSelectNight} />
        </div>
      ) : seasonQuery.isError ? (
        <EmptyState>
          No se pudieron cargar los números. Probá de nuevo en un rato.
        </EmptyState>
      ) : (
        <SeasonSkeleton />
      )}
    </>
  );
}

function DateField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className='flex w-full max-w-40 flex-col gap-1'>
      <Label htmlFor={id} className='text-gray-700'>
        {label}
      </Label>
      <Input
        id={id}
        type='date'
        value={value}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value);
        }}
        className='bg-white'
      />
    </div>
  );
}

function SeasonSkeleton() {
  return (
    <div className='flex flex-col gap-4' aria-busy aria-label='Cargando'>
      <Skeleton className='h-4 w-64' />
      <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className='h-24' />
        ))}
      </div>
      <Skeleton className='h-80' />
    </div>
  );
}

function SeasonView({
  season,
  onSelectNight,
}: {
  season: Season;
  onSelectNight: (key: string) => void;
}) {
  const { nights, totals, people } = season;
  if (nights.length === 0) {
    return (
      <EmptyState>
        No hay eventos entre el {formatDay(season.from, { year: true })} y el{' '}
        {formatDay(season.to, { year: true })}. Probá con otras fechas.
      </EmptyState>
    );
  }

  const { closed, averages, attendance } = season.summary;
  const notClosed = nights.length - closed;
  const invitationNights = nights.filter((night) => night.invitationOnly);
  const eventCount = nights.reduce(
    (sum, night) => sum + night.events.length,
    0,
  );

  return (
    <>
      <p className='text-sm text-gray-600'>
        {nights.length === 1
          ? `Una fecha: el ${formatDay(nights[0].key)}.`
          : `${formatCount(nights.length)} fechas entre el ${formatDay(nights[0].key)} y el ${formatDay(nights[nights.length - 1].key)}.`}
        {nights.length > 1 &&
          notClosed > 0 &&
          ` ${notClosed === 1 ? 'Una todavía no cerró' : `${formatCount(notClosed)} todavía no cerraron`}: suma en los totales, no en la asistencia ni en los promedios por fecha.`}
      </p>

      <div
        className={cn(
          'grid grid-cols-2 gap-3',
          season.hasPaidTickets
            ? 'lg:grid-cols-3 xl:grid-cols-6'
            : 'lg:grid-cols-4',
        )}
      >
        <StatTile
          label='Eventos'
          value={formatCount(eventCount)}
          detail={`${nights.length === 1 ? 'En una fecha' : `En ${formatCount(nights.length)} fechas`}${
            invitationNights.length === 0
              ? ''
              : invitationNights.length === nights.length
                ? nights.length === 1
                  ? ', sólo con invitaciones'
                  : ', todas sólo con invitaciones'
                : `, ${formatCount(invitationNights.length)} sólo con invitaciones`
          }`}
        />
        <StatTile
          label='Entradas'
          value={formatCount(totals.tickets.valid)}
          detail={
            closed > 1
              ? `Promedio por fecha: ${formatCount(Math.round(averages.valid))}`
              : undefined
          }
        />
        <StatTile
          label='Ingresaron'
          value={formatCount(totals.tickets.entered)}
          detail={attendanceText(attendance, nights.length)}
        />
        <StatTile
          label='Personas'
          value={formatCount(people.total)}
          detail={`${formatCount(people.twice + people.threeOrMore)} vinieron a más de una fecha`}
        />
        {season.hasPaidTickets && (
          <StatTile
            label='Cobrado'
            value={formatMoney(totals.raised)}
            detail={
              closed > 1 && averages.raised !== null
                ? `Promedio por fecha con venta: ${formatMoney(averages.raised)}`
                : undefined
            }
            className='col-span-2'
          />
        )}
      </div>

      <NightsSection season={season} />
      <BestNightsSection season={season} onSelectNight={onSelectNight} />

      <NightsTableSection season={season} onSelectNight={onSelectNight} />

      {season.byOrganizer.length > 0 ? (
        <div className='grid items-start gap-4 lg:grid-cols-2'>
          <div className='flex min-w-0 flex-col gap-4'>
            <AnticipationSection season={season} />
            <PeopleSection season={season} />
          </div>
          <div className='min-w-0'>
            <OrganizersSection season={season} />
          </div>
        </div>
      ) : (
        <div className='grid items-start gap-4 lg:grid-cols-2'>
          <div className='min-w-0'>
            <AnticipationSection season={season} />
          </div>
          <div className='min-w-0'>
            <PeopleSection season={season} />
          </div>
        </div>
      )}
    </>
  );
}

/**
 * La asistencia del rango: todos los que ingresaron sobre todas las entradas
 * de las fechas cerradas (ver rangeAttendance), la misma que la fila
 * "Fechas cerradas" de la tabla.
 */
function attendanceText(
  attendance: Season['summary']['attendance'],
  dates: number,
) {
  const { closed } = attendance;
  if (closed.dates === 0) {
    const open = attendance.open;
    return open.valid > 0
      ? `${formatShare(open.entered, open.valid)} de las entradas, hasta ahora`
      : undefined;
  }
  if (closed.dates === dates) {
    return `Asistencia: ${formatPercent(closed.percent)}`;
  }
  return `Asistencia de ${closed.dates === 1 ? 'la cerrada' : `las ${formatCount(closed.dates)} cerradas`}: ${formatPercent(closed.percent)}`;
}

function NightsSection({ season }: { season: Season }) {
  const [metric, setMetric] = useState<SeasonMetric>('entered');
  const metrics: { id: SeasonMetric; label: string }[] = [
    { id: 'entered', label: 'Ingresaron' },
    { id: 'attendance', label: 'Asistencia' },
    ...(season.hasPaidTickets
      ? [{ id: 'raised' as const, label: 'Cobrado' }]
      : []),
  ];
  const { closed, averages, attendance } = season.summary;
  // El gráfico de asistencia va de 0 a 1: la línea es la asistencia de las
  // cerradas juntas (la del recuadro), no un promedio de porcentajes.
  const reference =
    closed < 2
      ? null
      : metric === 'attendance'
        ? attendance.closed.percent / 100
        : metric === 'raised'
          ? averages.raised
          : averages.entered;
  const referenceLabel =
    metric === 'attendance'
      ? 'Asistencia de las cerradas'
      : 'Promedio por fecha';

  return (
    <Section
      title='Evento por evento'
      description={`Cada barra es una fecha, con todos sus eventos.${
        reference === null
          ? ''
          : metric === 'attendance'
            ? ' La línea gris es la asistencia de las fechas cerradas: todos los que ingresaron sobre todas sus entradas.'
            : metric === 'raised'
              ? ' La línea gris es el promedio por fecha cerrada con venta.'
              : ' La línea gris es el promedio por fecha cerrada.'
      }`}
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div
          role='radiogroup'
          aria-label='Qué mostrar'
          className='inline-flex rounded-lg bg-accent-ultra-light p-1'
        >
          {metrics.map((item) => (
            <button
              key={item.id}
              type='button'
              role='radio'
              aria-checked={metric === item.id}
              onClick={() => setMetric(item.id)}
              className={cn(
                'rounded-md px-3 py-1 text-sm font-medium text-accent transition-colors',
                metric === item.id ? 'bg-white shadow-sm' : 'hover:bg-white/60',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className='flex flex-wrap gap-x-4 gap-y-1'>
          <LegendKey kind='bar' color='var(--color-button)'>
            Cerrada
          </LegendKey>
          {season.nights.some((night) => night.status !== 'closed') && (
            <LegendKey kind='bar' color='var(--color-button)' opacity={0.35}>
              Todavía abierta
            </LegendKey>
          )}
          {reference !== null && (
            <LegendKey kind='line' color='#9ca3af'>
              {referenceLabel}
            </LegendKey>
          )}
        </div>
      </div>
      <SeasonNightsChart
        nights={season.nights}
        metric={metric}
        reference={reference}
      />
    </Section>
  );
}

function BestNightsSection({
  season,
  onSelectNight,
}: {
  season: Season;
  onSelectNight: (key: string) => void;
}) {
  const { closed, best } = season.summary;
  if (closed < 2) return null;
  const byKey = new Map(season.nights.map((night) => [night.key, night]));
  const nightsOf = (keys: string[]) =>
    keys.flatMap((key) => byKey.get(key) ?? []);

  const lists = [
    {
      title: 'Más gente adentro',
      rows: nightsOf(best.entered),
      format: (night: SeasonNight) =>
        `${formatCount(night.tickets.entered)} ingresos`,
    },
    {
      title: 'Mejor asistencia',
      rows: nightsOf(best.attendance),
      format: (night: SeasonNight) =>
        `${formatShare(night.tickets.entered, night.tickets.valid)} de ${formatCount(night.tickets.valid)}`,
    },
    ...(season.hasPaidTickets
      ? [
          {
            title: 'Más cobrado',
            rows: nightsOf(best.raised),
            format: (night: SeasonNight) => formatMoney(night.raised),
          },
        ]
      : []),
  ];

  return (
    <Section
      title='Mejores eventos'
      description='Entre las fechas cerradas del rango.'
    >
      <div
        className={cn(
          'grid gap-4',
          lists.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2',
        )}
      >
        {lists.map((list) => (
          <div key={list.title} className='flex min-w-0 flex-col gap-2'>
            <h3 className='text-sm font-medium text-gray-900'>{list.title}</h3>
            {list.rows.length === 0 ? (
              <p className='text-sm text-gray-500'>Ninguna todavía.</p>
            ) : (
              <ol className='flex flex-col gap-2'>
                {list.rows.map((night, index) => (
                  <li key={night.key} className='flex min-w-0 gap-2 text-sm'>
                    <span className='w-4 shrink-0 text-gray-500 tabular-nums'>
                      {index + 1}
                    </span>
                    <button
                      type='button'
                      onClick={() => onSelectNight(night.key)}
                      className='flex min-w-0 flex-1 flex-col text-left'
                    >
                      <span className='truncate text-accent underline-offset-2 hover:underline'>
                        {formatDay(night.key)} · {nightName(night)}
                      </span>
                      <span className='text-gray-600 tabular-nums'>
                        {list.format(night)}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
    </Section>
  );
}

/** Cómo se marca una fecha que todavía no cerró (ver nightStatus). */
const STATUS_LABELS = {
  upcoming: 'próxima',
  live: 'en vivo',
  after: 'abierta',
} as const;

/** Las fechas cerradas sumadas: la asistencia del rango (ver rangeAttendance). */
function ClosedDatesRow({ season }: { season: Season }) {
  const { closed } = season.summary.attendance;
  const raised = season.nights
    .filter((night) => night.status === 'closed')
    .reduce((sum, night) => sum + night.raised, 0);
  return (
    <TableRow>
      <TableCell className='font-normal text-gray-600'>
        Fechas cerradas
      </TableCell>
      <TableCell className='text-right tabular-nums'>
        {formatCount(closed.valid)}
      </TableCell>
      <TableCell className='text-right tabular-nums'>
        {formatCount(closed.entered)}
      </TableCell>
      <TableCell className='text-right tabular-nums'>
        {formatPercent(closed.percent)}
      </TableCell>
      {season.hasPaidTickets && (
        <TableCell className='text-right tabular-nums'>
          {formatMoney(Math.round(raised * 100) / 100)}
        </TableCell>
      )}
      <TableCell />
    </TableRow>
  );
}

function NightsTableSection({
  season,
  onSelectNight,
}: {
  season: Season;
  onSelectNight: (key: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const paid = season.hasPaidTickets;
  const rows = [...season.nights].reverse();
  const visible = showAll ? rows : rows.slice(0, NIGHTS_SHOWN);
  const footer = rangeFooter(season.summary.attendance);
  return (
    <Section
      title='Todos los eventos'
      description='Una fila por fecha, de la más nueva a la más vieja. Tocá una para ver su resumen.'
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Fecha</TableHead>
            <TableHead className='text-right'>Entradas</TableHead>
            <TableHead className='text-right'>Ingresaron</TableHead>
            <TableHead className='text-right'>%</TableHead>
            {paid && <TableHead className='text-right'>Cobrado</TableHead>}
            <TableHead className='text-right'>Volvieron</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((night) => (
            <TableRow key={night.key}>
              <TableCell className='max-w-44 sm:max-w-56'>
                <button
                  type='button'
                  onClick={() => onSelectNight(night.key)}
                  className='flex w-full min-w-0 flex-col text-left'
                >
                  <span className='font-medium text-gray-900'>
                    {formatDay(night.key, {
                      year: night.key.slice(0, 4) !== season.to.slice(0, 4),
                    })}
                    {night.status !== 'closed' && (
                      <span className='ml-1.5 text-xs font-normal text-gray-500'>
                        {STATUS_LABELS[night.status]}
                      </span>
                    )}
                  </span>
                  <span className='truncate text-accent underline-offset-2 hover:underline'>
                    {nightName(night)}
                  </span>
                </button>
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatCount(night.tickets.valid)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatCount(night.tickets.entered)}
              </TableCell>
              <TableCell className='text-right tabular-nums'>
                {formatShare(night.tickets.entered, night.tickets.valid)}
              </TableCell>
              {paid && (
                <TableCell className='text-right tabular-nums'>
                  {night.tickets.sold > 0 || night.raised > 0
                    ? formatMoney(night.raised)
                    : '-'}
                </TableCell>
              )}
              <TableCell className='text-right tabular-nums'>
                {night.people.entered > 0
                  ? formatShare(night.people.returning, night.people.entered)
                  : '-'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          {footer.closedRow && <ClosedDatesRow season={season} />}
          <TableRow>
            <TableCell className='font-medium'>Total</TableCell>
            <TableCell className='text-right font-medium tabular-nums'>
              {formatCount(season.totals.tickets.valid)}
            </TableCell>
            <TableCell className='text-right font-medium tabular-nums'>
              {formatCount(season.totals.tickets.entered)}
            </TableCell>
            {footer.totalPercent === null ? (
              <TableCell
                // relative: el texto para lectores de pantalla (sr-only, absoluto)
                // queda dentro de la tabla que scrollea y no estira la sección.
                className='relative text-right font-medium text-gray-500'
                title='Sin asistencia: incluye fechas que todavía no cerraron'
              >
                <span aria-hidden>—</span>
                <span className='sr-only'>
                  Sin asistencia: incluye fechas que todavía no cerraron
                </span>
              </TableCell>
            ) : (
              <TableCell className='text-right font-medium tabular-nums'>
                {formatPercent(footer.totalPercent)}
              </TableCell>
            )}
            {paid && (
              <TableCell className='text-right font-medium tabular-nums'>
                {formatMoney(season.totals.raised)}
              </TableCell>
            )}
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
      <p className='text-xs text-gray-600'>
        Volvieron: de las personas que ingresaron en esa fecha (por DNI),
        cuántas ya habían ingresado a un evento de una fecha anterior.
        {footer.closedRow
          ? ' La asistencia del rango es la de «Fechas cerradas», las que ya no cambian: «Total» suma también las que todavía no cerraron, así que no lleva %.'
          : footer.totalPercent === null &&
            ' «Total» suma fechas que todavía no cerraron, así que no lleva %.'}
      </p>
      {rows.length > NIGHTS_SHOWN && (
        <Button
          variant='ghost'
          size='sm'
          className='self-start'
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Ver menos' : `Ver las ${formatCount(rows.length)}`}
        </Button>
      )}
    </Section>
  );
}

const NIGHTS_SHOWN = 12;

function AnticipationSection({ season }: { season: Season }) {
  const totals = { lastDay: 0, days1to2: 0, days3to7: 0, moreThan7: 0 };
  for (const night of season.nights) {
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
      totals[key] += night.anticipation[key];
    }
  }
  const total = Object.values(totals).reduce((a, b) => a + b, 0);
  return (
    <Section
      title='Cuándo sacaron la entrada'
      description='Qué parte de las entradas de cada fecha se sacó el último día, 1 a 2 días antes, 3 a 7 o más de 7.'
    >
      {total === 0 ? (
        <EmptyState>Todavía no hay entradas.</EmptyState>
      ) : (
        <>
          <SeasonAnticipationChart nights={season.nights} />
          <p className='text-sm text-gray-600'>
            En todo el rango, el{' '}
            <span className='font-semibold text-gray-900'>
              {formatShare(totals.lastDay, total)}
            </span>{' '}
            de las entradas se sacó el último día y el{' '}
            {formatShare(totals.moreThan7, total)} con más de una semana.
          </p>
        </>
      )}
    </Section>
  );
}

function PeopleSection({ season }: { season: Season }) {
  const { people } = season;
  return (
    <Section
      title='Quiénes vuelven'
      description='Personas distintas que ingresaron en el rango, por DNI, y a cuántas fechas vinieron.'
    >
      {people.total === 0 ? (
        <EmptyState>Todavía no ingresó nadie con DNI cargado.</EmptyState>
      ) : (
        <>
          <ShareList
            total={people.total}
            formatValue={(value) =>
              `${formatShare(value, people.total)} · ${formatCount(value)}`
            }
            rows={[
              { key: 'once', label: 'Una fecha', value: people.once },
              { key: 'twice', label: 'Dos fechas', value: people.twice },
              {
                key: 'more',
                label: 'Tres o más',
                value: people.threeOrMore,
              },
            ]}
          />
          <div className='flex min-w-0 flex-col gap-1 rounded-md bg-accent-ultra-light p-3'>
            <p className='text-sm text-gray-600'>Ya venían de antes</p>
            <p className='text-xl font-semibold text-accent tabular-nums'>
              {formatCount(people.cameBefore)} de {formatCount(people.total)}{' '}
              personas ({formatShare(people.cameBefore, people.total)})
            </p>
            <p className='text-xs text-gray-600'>
              Por DNI: habían ingresado a un evento de la productora antes del{' '}
              {formatDay(season.from, { year: true })}.
            </p>
          </div>
        </>
      )}
    </Section>
  );
}

const ORGANIZERS_SHOWN = 10;

function OrganizersSection({ season }: { season: Season }) {
  const words = useWords();
  const [showAll, setShowAll] = useState(false);
  const rows = season.byOrganizer.filter((row) => row.id);
  const direct = season.byOrganizer.find((row) => !row.id);
  const visible = showAll ? rows : rows.slice(0, ORGANIZERS_SHOWN);
  return (
    <Section
      title={capitalize(words.organizers)}
      description='Entradas que vendió o invitó cada uno en el rango, cuántas ingresaron y en cuántas fechas vendió.'
    >
      {rows.length === 0 ? (
        <EmptyState>
          Ninguna entrada del rango tiene {words.organizer}.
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
              <TableHead className='text-right'>Fechas</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row, index) => (
              <TableRow key={row.id}>
                <TableCell className='text-gray-500 tabular-nums'>
                  {index + 1}
                </TableCell>
                <TableCell className='max-w-44 sm:max-w-56'>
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
                <TableCell className='max-w-44 font-normal text-gray-600 sm:max-w-56'>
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

function OrganizerCounts({
  row,
}: {
  row: { valid: number; entered: number; nights: number };
}) {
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
      <TableCell className='text-right tabular-nums'>
        {formatCount(row.nights)}
      </TableCell>
    </>
  );
}
