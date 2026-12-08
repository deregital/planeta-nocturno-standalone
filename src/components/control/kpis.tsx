import type { BoardComparison, PaceKind } from '@/server/control/night-kpis';

import { formatDistanceStrict } from 'date-fns';
import { es } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';
import {
  CircleDot,
  Clock,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

import { CALENDAR_TIME_ZONE } from '@/app/control/(protected)/calendar/calendar-params';
import { cn } from '@/lib/utils';

/**
 * Piezas compartidas de las pantallas de cifras de /control ("Hoy",
 * el calendario y el detalle de un evento): fechas, tarjetas y etiquetas.
 * Los números y porcentajes se formatean con '@/lib/night-stats', como en el
 * panel de cada productora.
 */

export function formatNightDate(iso: string, pattern: string) {
  return formatInTimeZone(iso, CALENDAR_TIME_ZONE, pattern, { locale: es });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "23:30 → 06:00"; con el día de cierre si el evento dura 24 horas o más. */
export function formatNightHours(startingDate: string, endingDate: string) {
  const long =
    new Date(endingDate).getTime() - new Date(startingDate).getTime() >= DAY_MS;
  return `${formatNightDate(startingDate, 'HH:mm')} → ${formatNightDate(endingDate, long ? 'EEE d MMM HH:mm' : 'HH:mm')}`;
}

/** "Sábado 6 de diciembre · 23:30 → 06:00". */
export function formatNightSpan(startingDate: string, endingDate: string) {
  const day = formatNightDate(startingDate, "EEEE d 'de' MMMM");
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${formatNightHours(startingDate, endingDate)}`;
}

/** "hace 5 minutos" / "en 3 horas". */
export function fromNow(iso: string, now: Date) {
  return formatDistanceStrict(new Date(iso), now, {
    locale: es,
    addSuffix: true,
  });
}

export function tenantColor(
  tenant: { hue: number; saturation: number } | undefined,
) {
  return tenant
    ? `hsl(${tenant.hue} ${tenant.saturation}% 40%)`
    : 'hsl(0 0% 40%)';
}

export function TenantName({
  tenant,
  fallback,
  className,
}: {
  tenant: { name: string; hue: number; saturation: number } | undefined;
  fallback: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-gray-600',
        className,
      )}
    >
      <span
        aria-hidden
        className='size-2.5 shrink-0 rounded-full'
        style={{ backgroundColor: tenantColor(tenant) }}
      />
      <span className='truncate'>{tenant?.name ?? fallback}</span>
    </span>
  );
}

export function KpiTile({
  label,
  value,
  hint,
  className,
}: {
  label: string;
  value: string;
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-xl border border-stroke bg-white p-4 shadow-sm',
        className,
      )}
    >
      <p className='text-xs font-medium text-gray-500'>{label}</p>
      <p className='mt-1 text-2xl font-semibold text-gray-900 sm:text-3xl'>
        {value}
      </p>
      {hint && <p className='mt-1 text-xs text-gray-500'>{hint}</p>}
    </div>
  );
}

const STATUS = {
  live: {
    label: 'En curso',
    className: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    dot: 'bg-emerald-500',
  },
  upcoming: {
    label: 'Por empezar',
    className: 'bg-sky-50 text-sky-800 ring-sky-200',
    dot: 'bg-sky-500',
  },
  // Terminó, pero un escaneo que suba tarde todavía puede sumar.
  after: {
    label: 'Terminó',
    className: 'bg-gray-100 text-gray-700 ring-gray-200',
    dot: 'bg-gray-400',
  },
  closed: {
    label: 'Terminó',
    className: 'bg-gray-100 text-gray-700 ring-gray-200',
    dot: 'bg-gray-400',
  },
} as const;

export function StatusBadge({ status }: { status: keyof typeof STATUS }) {
  const { label, className, dot } = STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        className,
      )}
    >
      <span aria-hidden className={cn('size-1.5 rounded-full', dot)} />
      {label}
    </span>
  );
}

const PACE: Record<
  PaceKind,
  { label: string; icon: typeof TrendingUp; className: string }
> = {
  ahead: {
    label: 'Viene mejor que otras fechas',
    icon: TrendingUp,
    className: 'text-emerald-800 bg-emerald-50',
  },
  onTrack: {
    label: 'Viene como otras fechas',
    icon: Minus,
    className: 'text-gray-800 bg-gray-100',
  },
  behind: {
    label: 'Viene más lento que otras fechas',
    icon: TrendingDown,
    className: 'text-amber-900 bg-amber-50',
  },
  tooEarly: {
    label: 'Todavía es temprano para comparar',
    icon: Clock,
    className: 'text-gray-700 bg-gray-100',
  },
};

export function PaceLabel({ pace }: { pace: PaceKind | null }) {
  const {
    label,
    icon: Icon,
    className,
  } = pace
    ? PACE[pace]
    : {
        label: 'Sin fechas anteriores para comparar',
        icon: CircleDot,
        className: 'text-gray-700 bg-gray-100',
      };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium',
        className,
      )}
    >
      <Icon aria-hidden className='size-3.5 shrink-0' />
      {label}
    </span>
  );
}

/**
 * "las últimas 4 fechas", "la fecha anterior con invitaciones": con las
 * mismas palabras que el panel de la productora.
 */
export function pastDatesText(
  comparison: Pick<BoardComparison, 'dates' | 'sameKind' | 'invitationOnly'>,
) {
  const kind =
    comparison.sameKind && comparison.invitationOnly ? ' con invitaciones' : '';
  return comparison.dates === 1
    ? `la fecha anterior${kind}`
    : `las últimas ${comparison.dates} fechas${kind}`;
}

/** Si no hay fechas anteriores del mismo tipo, con cuáles se compara. */
export function baselineKindNote(
  comparison: Pick<BoardComparison, 'sameKind' | 'invitationOnly'>,
) {
  if (comparison.sameKind) return null;
  return comparison.invitationOnly
    ? 'Todavía no hay otra fecha sólo con invitaciones: se compara con las de venta.'
    : 'Todavía no hay otra fecha con venta: se compara con las de invitaciones.';
}

/**
 * La asistencia como barra: lo que ya entró y, si hay, una marca con lo
 * esperado a esta hora.
 */
export function AttendanceBar({
  rate,
  expected,
  label,
}: {
  rate: number;
  expected?: number | null;
  label: string;
}) {
  const clamp = (value: number) => Math.max(0, Math.min(100, value));
  return (
    <div
      role='img'
      aria-label={label}
      className='relative h-2 rounded-full bg-accent-ultra-light'
    >
      <div
        className='h-full rounded-full bg-accent'
        style={{ width: `${clamp(rate)}%` }}
      />
      {expected != null && (
        <div
          aria-hidden
          className='absolute -top-1 h-4 w-0.5 rounded-full bg-gray-900'
          style={{ left: `calc(${clamp(expected)}% - 1px)` }}
        />
      )}
    </div>
  );
}
