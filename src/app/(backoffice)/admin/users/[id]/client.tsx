'use client';

import { type StrictColumnDef } from '@tanstack/react-table';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Loader } from 'lucide-react';
import { createParser, useQueryState } from 'nuqs';
import { useMemo } from 'react';

import { useWords } from '@/components/instance/Word';
import { DateRangePicker } from '@/components/admin/DataRangePicker';
import OrganizerLinks from '@/components/admin/organizer/OrganizerLinks';
import { DataTable } from '@/components/common/DataTable';
import { FilledCard } from '@/components/common/FilledCard';
import GoBack from '@/components/common/GoBack';
import BuyerLinks from '@/components/database/BuyerLinks';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import {
  dayKeyOfPicked,
  isDayKey,
  pickedDateOf,
  subMonthsKey,
  todayKey,
} from '@/lib/night-range';
import { formatCount, formatMoney, formatPercent } from '@/lib/night-stats';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type OrganizerInfo = RouterOutputs['organizer']['getInfoById'];
type OrganizerStats = RouterOutputs['organizer']['getStatsById']['own'];

/**
 * Un día del rango en la URL (YYYY-MM-DD), el mismo formato que antes: los
 * enlaces viejos siguen andando.
 */
const parseAsDayKey = createParser({
  parse: (value: string) => (isDayKey(value) ? value : null),
  serialize: (value: string) => value,
});

function StatTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <FilledCard className='min-w-0 flex-col gap-1 bg-white p-3'>
      <p className='text-sm text-muted-foreground'>{label}</p>
      <p className='text-2xl font-bold tabular-nums break-words'>{value}</p>
      {detail && (
        <p className='text-xs text-muted-foreground break-words'>{detail}</p>
      )}
    </FilledCard>
  );
}

/**
 * Las cuentas de Estadísticas (nightMetrics) para un organizador o su equipo:
 * vendidas e invitaciones aparte, asistencia entera (percentOf) y cobrado.
 */
function OrganizerStatsTiles({
  title,
  stats,
}: {
  title?: string;
  stats: OrganizerStats;
}) {
  return (
    <section className='flex flex-col gap-2'>
      {title && <h3 className='text-lg font-semibold'>{title}</h3>}
      <div className='grid grid-cols-2 gap-2'>
        <StatTile
          label='Vendidas'
          value={formatCount(stats.sold)}
          detail='Pagas o a cobrar'
        />
        <StatTile
          label='Invitaciones'
          value={formatCount(stats.invitations)}
          detail='Sin cargo'
        />
        <StatTile
          label='Asistencia'
          value={formatPercent(stats.attendance)}
          detail={`${formatCount(stats.entered)} de ${formatCount(stats.valid)} ingresaron`}
        />
        <StatTile label='Cobrado' value={formatMoney(stats.raised)} />
      </div>
    </section>
  );
}

type RecentEvent = OrganizerInfo['recentEvents'][number];

const eventColumns: StrictColumnDef<RecentEvent>[] = [
  {
    accessorKey: 'name',
    header: 'Evento',
    cell: ({ row }) => <div className='font-medium'>{row.original.name}</div>,
    meta: {
      exportValue: (row) => row.original.name,
      exportHeader: 'Evento',
    },
  },
  {
    accessorKey: 'startingDate',
    header: 'Fecha',
    cell: ({ row }) => (
      <div>
        {row.original.startingDate
          ? format(new Date(row.original.startingDate), 'dd/MM/yyyy HH:mm', {
              locale: es,
            })
          : ''}
      </div>
    ),
    meta: {
      exportValue: (row) =>
        row.original.startingDate
          ? format(new Date(row.original.startingDate), 'dd/MM/yyyy HH:mm', {
              locale: es,
            })
          : '',
      exportHeader: 'Fecha',
    },
  },
  {
    accessorKey: 'location',
    header: 'Ubicación',
    cell: ({ row }) => (
      <div className='text-sm text-muted-foreground'>
        {row.original.location?.name || '-'}
      </div>
    ),
    meta: {
      exportValue: (row) => row.original.location?.name || '-',
      exportHeader: 'Ubicación',
    },
  },
];

export default function Client({ organizerId }: { organizerId: string }) {
  const words = useWords();
  // Las fechas como en Estadísticas: cada día va de las 06:00 a las 06:00
  // del siguiente (ver nightRangeBounds).
  const today = useMemo(() => todayKey(), []);
  const monthAgo = useMemo(() => subMonthsKey(today, 1), [today]);

  const [from, setFrom] = useQueryState(
    'from',
    parseAsDayKey.withDefault(monthAgo),
  );
  const [to, setTo] = useQueryState('to', parseAsDayKey.withDefault(today));

  const {
    data: info,
    isLoading: isLoadingInfo,
    isError: isErrorInfo,
    error: infoError,
  } = trpc.organizer.getInfoById.useQuery(organizerId, {
    // Un 403 no se arregla reintentando: el spinner seguía varios segundos.
    retry: (failureCount, error) =>
      error.data?.code !== 'FORBIDDEN' && failureCount < 3,
  });

  const canSeeStats = useCan('organizers:statistics');
  const {
    data: stats,
    isLoading: isLoadingStats,
    isError: isErrorStats,
  } = trpc.organizer.getStatsById.useQuery(
    {
      organizerId,
      from,
      to,
    },
    { enabled: canSeeStats },
  );

  if (isLoadingInfo) {
    return <Loader className='spin-in' />;
  }

  if (infoError?.data?.code === 'FORBIDDEN') {
    return (
      <div className='flex flex-col gap-4 p-4'>
        <GoBack route='/admin/users' className='size-fit my-2' />
        <p className='text-accent-dark'>
          No tenés acceso a los datos de este usuario.
        </p>
      </div>
    );
  }

  const normalizedInstagram = info?.organizer.instagram
    ? info?.organizer.instagram.startsWith('@')
      ? info?.organizer.instagram.slice(1)
      : info?.organizer.instagram
    : '';

  return (
    <div className='flex flex-col gap-4 p-4'>
      <GoBack route='/admin/users' className='size-fit my-2' />
      <div className='flex gap-2'>
        <h1 className='text-4xl font-bold text-accent'>
          {info?.organizer.fullName}
        </h1>
        <span className='flex items-center text-xl ml-2 text-accent'>
          ({info?.organizer.accessRole.name})
        </span>
        <BuyerLinks
          instagram={normalizedInstagram}
          phoneNumber={info?.organizer.phoneNumber}
          mail={info?.organizer.email}
        />
        <div className='flex items-center justify-center mx-2'>
          <Separator orientation='vertical' className='border-accent border' />
        </div>
        <OrganizerLinks
          mercadopago={info?.organizer.mercadopago}
          links={info?.organizer.links}
          organizerId={organizerId}
        />
      </div>
      <div className='grid grid-cols-1 lg:grid-cols-3 gap-6'>
        <FilledCard
          className={cn(
            'p-4 flex-col text-accent-dark',
            canSeeStats ? 'lg:col-span-2' : 'lg:col-span-3',
          )}
        >
          <p className='text-3xl font-bold'>Últimos eventos asistidos:</p>
          {isLoadingInfo ? (
            <div className='text-center py-8'>
              <Loader className='spin-in' />
            </div>
          ) : (
            <DataTable
              columns={eventColumns}
              data={info?.recentEvents || []}
              fullWidth={false}
              noResultsPlaceholder='No hay eventos registrados'
            />
          )}
        </FilledCard>

        {canSeeStats && (
          <FilledCard className='lg:col-span-1 p-4 flex-col text-accent-dark'>
            <div className='flex flex-col gap-4'>
              <div className='flex items-center justify-between gap-4'>
                <p className='text-3xl font-bold'>Estadísticas</p>
              </div>
              <DateRangePicker
                align='start'
                value={{ from: pickedDateOf(from), to: pickedDateOf(to) }}
                showCompare={false}
                initialDateFrom={pickedDateOf(monthAgo)}
                initialDateTo={pickedDateOf(today)}
                locale='es-AR'
                onUpdate={({ range }) => {
                  setFrom(dayKeyOfPicked(range.from));
                  setTo(dayKeyOfPicked(range.to ?? range.from));
                }}
              />
              <p className='text-sm text-muted-foreground'>
                Los eventos de esas fechas, como en Estadísticas: cada día va de
                las 06:00 a las 06:00 del siguiente.
              </p>
            </div>
            {isLoadingStats ? (
              <div className='space-y-3 py-4'>
                <Skeleton className='h-22 w-full rounded-md bg-white' />
                <Skeleton className='h-22 w-full rounded-md bg-white' />
                <Skeleton className='h-22 w-full rounded-md bg-white' />
              </div>
            ) : stats && !isErrorStats ? (
              <div className='flex flex-col gap-4 py-3'>
                <OrganizerStatsTiles
                  title={stats.team ? 'Propias' : undefined}
                  stats={stats.own}
                />
                {stats.team && (
                  <OrganizerStatsTiles
                    title={`De su equipo (${formatCount(stats.team.members)} ${
                      stats.team.members === 1
                        ? words.organizer
                        : words.organizers
                    })`}
                    stats={stats.team}
                  />
                )}
              </div>
            ) : (
              <div className='text-center py-8'>
                <p className='text-muted-foreground'>
                  No hay estadísticas disponibles
                </p>
              </div>
            )}
          </FilledCard>
        )}
      </div>
    </div>
  );
}
