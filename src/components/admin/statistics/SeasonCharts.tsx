'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';

import {
  AXIS_TICK,
  GRID_COLOR,
  LegendKey,
  REFERENCE_COLOR,
} from '@/components/admin/statistics/parts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import {
  ANTICIPATION_LABELS,
  formatCount,
  formatDay,
  formatMoney,
  formatMoneyCompact,
  formatShare,
} from '@/lib/night-stats';
import { type RouterOutputs } from '@/server/routers/app';

type SeasonNight = RouterOutputs['statistics']['getSeason']['nights'][number];

export type SeasonMetric = 'entered' | 'attendance' | 'raised';

const BAR_COLOR = 'var(--color-button)';
/** Las noches que todavía no cerraron, más claras: sus números pueden cambiar. */
const OPEN_OPACITY = 0.35;

function valueOf(night: SeasonNight, metric: SeasonMetric) {
  if (metric === 'attendance') {
    return night.tickets.valid > 0
      ? night.tickets.entered / night.tickets.valid
      : 0;
  }
  if (metric === 'raised') return night.raised;
  return night.tickets.entered;
}

function formatAxis(value: number, metric: SeasonMetric) {
  if (metric === 'attendance') return formatShare(value, 1);
  if (metric === 'raised') return formatMoneyCompact(value);
  return formatCount(value);
}

function nightName(night: SeasonNight) {
  const [first, ...rest] = night.events;
  if (!first) return '';
  return rest.length ? `${first.name} y ${rest.length} más` : first.name;
}

/** Una barra por noche con lo elegido (ingresos, asistencia o plata). */
export function SeasonNightsChart({
  nights,
  metric,
  reference,
}: {
  nights: SeasonNight[];
  metric: SeasonMetric;
  reference: number | null;
}) {
  const sameYear = nights.every(
    (night) => night.key.slice(0, 4) === nights[0]?.key.slice(0, 4),
  );
  const data = nights.map((night) => ({
    night,
    label: formatDay(night.key, { year: !sameYear }),
    value: valueOf(night, metric),
  }));
  return (
    <ChartContainer
      config={{ value: { label: 'Valor', color: BAR_COLOR } }}
      className='aspect-auto h-56 w-full sm:h-72'
    >
      <BarChart
        data={data}
        margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
        barCategoryGap={2}
        accessibilityLayer
      >
        <CartesianGrid vertical={false} stroke={GRID_COLOR} />
        <XAxis
          dataKey='label'
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: GRID_COLOR }}
          interval='preserveStartEnd'
          minTickGap={16}
        />
        <YAxis
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          allowDecimals={metric === 'attendance'}
          domain={metric === 'attendance' ? [0, 1] : [0, 'auto']}
          tickFormatter={(value: number) => formatAxis(value, metric)}
          width={metric === 'raised' ? 64 : 44}
        />
        <ChartTooltip
          cursor={{ fill: 'rgba(0,0,0,0.04)' }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as
              | (typeof data)[number]
              | undefined;
            if (!active || !point) return null;
            const { night } = point;
            return (
              <div className='max-w-64 rounded-md border border-stroke/20 bg-white px-3 py-2 text-xs shadow-md'>
                <p className='font-medium text-gray-900'>
                  {formatDay(night.key, { year: true })}
                  {night.status === 'upcoming'
                    ? ' · próxima'
                    : night.status === 'live'
                      ? ' · en vivo'
                      : night.status === 'after'
                        ? ' · abierta'
                        : ''}
                </p>
                <p className='mb-1 truncate text-gray-600'>
                  {nightName(night)}
                </p>
                <p className='text-gray-700'>
                  Entradas: {formatCount(night.tickets.valid)}
                </p>
                <p className='text-gray-700'>
                  Ingresaron: {formatCount(night.tickets.entered)} (
                  {formatShare(night.tickets.entered, night.tickets.valid)})
                </p>
                {(night.tickets.sold > 0 || night.raised > 0) && (
                  <p className='text-gray-700'>
                    Cobrado: {formatMoney(night.raised)}
                  </p>
                )}
                {night.people.entered > 0 && (
                  <p className='text-gray-700'>
                    Volvieron:{' '}
                    {formatShare(night.people.returning, night.people.entered)}
                  </p>
                )}
              </div>
            );
          }}
        />
        <Bar
          dataKey='value'
          fill={BAR_COLOR}
          radius={[4, 4, 0, 0]}
          maxBarSize={24}
          isAnimationActive={false}
        >
          {data.map((point) => (
            <Cell
              key={point.night.key}
              fillOpacity={point.night.status === 'closed' ? 1 : OPEN_OPACITY}
            />
          ))}
        </Bar>
        {reference !== null && (
          <ReferenceLine
            y={reference}
            stroke={REFERENCE_COLOR}
            strokeWidth={2}
            strokeDasharray='4 4'
            ifOverflow='extendDomain'
          />
        )}
      </BarChart>
    </ChartContainer>
  );
}

/** De más oscuro (último día) a más claro (más de una semana): es un orden. */
const BUCKETS = [
  { key: 'lastDay', opacity: 1 },
  { key: 'days1to2', opacity: 0.65 },
  { key: 'days3to7', opacity: 0.4 },
  { key: 'moreThan7', opacity: 0.2 },
] as const;

/** Por noche, qué parte de sus entradas se sacó en cada momento (suma 100 %). */
export function SeasonAnticipationChart({ nights }: { nights: SeasonNight[] }) {
  const sameYear = nights.every(
    (night) => night.key.slice(0, 4) === nights[0]?.key.slice(0, 4),
  );
  const data = nights
    .map((night) => {
      const total = BUCKETS.reduce(
        (sum, bucket) => sum + night.anticipation[bucket.key],
        0,
      );
      return {
        night,
        total,
        label: formatDay(night.key, { year: !sameYear }),
        ...Object.fromEntries(
          BUCKETS.map((bucket) => [
            bucket.key,
            total > 0 ? night.anticipation[bucket.key] / total : 0,
          ]),
        ),
      };
    })
    .filter((point) => point.total > 0);

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex flex-wrap gap-x-4 gap-y-1'>
        {BUCKETS.map((bucket) => (
          <LegendKey
            key={bucket.key}
            kind='bar'
            color={BAR_COLOR}
            opacity={bucket.opacity}
          >
            {ANTICIPATION_LABELS[bucket.key]}
          </LegendKey>
        ))}
      </div>
      <ChartContainer
        config={Object.fromEntries(
          BUCKETS.map((bucket) => [
            bucket.key,
            { label: ANTICIPATION_LABELS[bucket.key], color: BAR_COLOR },
          ]),
        )}
        className='aspect-auto h-52 w-full sm:h-60'
      >
        <BarChart
          data={data}
          margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
          barCategoryGap={2}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke={GRID_COLOR} />
          <XAxis
            dataKey='label'
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: GRID_COLOR }}
            interval='preserveStartEnd'
            minTickGap={16}
          />
          <YAxis
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            domain={[0, 1]}
            ticks={[0, 0.25, 0.5, 0.75, 1]}
            tickFormatter={(value: number) => formatShare(value, 1)}
            width={44}
          />
          <ChartTooltip
            cursor={{ fill: 'rgba(0,0,0,0.04)' }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as
                | (typeof data)[number]
                | undefined;
              if (!active || !point) return null;
              return (
                <div className='rounded-md border border-stroke/20 bg-white px-3 py-2 text-xs shadow-md'>
                  <p className='font-medium text-gray-900'>
                    {formatDay(point.night.key, { year: true })}
                  </p>
                  <p className='mb-1 text-gray-600'>
                    {formatCount(point.total)} entradas
                  </p>
                  {BUCKETS.map((bucket) => (
                    <p key={bucket.key} className='text-gray-700'>
                      {ANTICIPATION_LABELS[bucket.key]}:{' '}
                      {formatShare(
                        point.night.anticipation[bucket.key],
                        point.total,
                      )}
                    </p>
                  ))}
                </div>
              );
            }}
          />
          {BUCKETS.map((bucket, index) => (
            <Bar
              key={bucket.key}
              dataKey={bucket.key}
              stackId='anticipation'
              fill={BAR_COLOR}
              fillOpacity={bucket.opacity}
              stroke='#fff'
              strokeWidth={1}
              maxBarSize={24}
              radius={index === BUCKETS.length - 1 ? [4, 4, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
}
