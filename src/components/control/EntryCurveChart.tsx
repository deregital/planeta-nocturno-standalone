'use client';

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';

import { formatCount, formatNightDate } from '@/components/control/kpis';
import { hourTicks, niceTicks } from '@/components/control/nice-ticks';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
} from '@/components/ui/chart';

export type EntryCurvePoint = {
  at: string;
  entries: number;
  cumulative: number;
  expected: number | null;
};

const ACCENT = 'var(--color-accent)';
const REFERENCE = '#6b7280';
const GRID = '#e5e7eb';

const config = {
  cumulative: { label: 'Este evento', color: ACCENT },
  expected: { label: 'Lo esperado', color: REFERENCE },
  entries: { label: 'Ingresos', color: ACCENT },
} satisfies ChartConfig;

const hour = (iso: string) => formatNightDate(iso, 'HH:mm');
const axisNumber = (value: number) =>
  new Intl.NumberFormat('es-AR', {
    notation: value >= 10_000 ? 'compact' : 'standard',
  }).format(value);

function Tooltip({
  active,
  payload,
  label,
  stepMinutes,
}: Partial<TooltipContentProps<number, string>> & { stepMinutes: number }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload as EntryCurvePoint;
  return (
    <div className='rounded-lg border border-stroke bg-white px-3 py-2 text-xs shadow-md'>
      <p className='font-medium text-gray-900'>
        {hour(String(label))} a{' '}
        {hour(
          new Date(
            new Date(String(label)).getTime() + stepMinutes * 60_000,
          ).toISOString(),
        )}
      </p>
      <p className='mt-1 text-gray-700'>
        Entraron {formatCount(point.entries)} · adentro{' '}
        {formatCount(point.cumulative)}
      </p>
      {point.expected !== null && (
        <p className='text-gray-500'>
          Esperado a esa hora: {formatCount(point.expected)}
        </p>
      )}
    </div>
  );
}

/**
 * Cómo fue entrando la gente: la cantidad adentro (con lo esperado según las
 * noches anteriores, si hay) y los ingresos de cada tramo. Dos gráficos con
 * su propio eje: no se mezclan escalas.
 */
export default function EntryCurveChart({
  points,
  stepMinutes,
  referenceNights,
}: {
  points: EntryCurvePoint[];
  stepMinutes: number;
  referenceNights: number | null;
}) {
  const hasReference = referenceNights !== null;
  const xAxis = (
    <XAxis
      dataKey='at'
      ticks={hourTicks(points.map((point) => point.at))}
      interval={0}
      tickFormatter={hour}
      tickLine={false}
      axisLine={{ stroke: GRID }}
      minTickGap={28}
      fontSize={11}
    />
  );
  const yAxis = (max: number) => {
    const ticks = niceTicks(max);
    return (
      <YAxis
        ticks={ticks}
        domain={[0, ticks[ticks.length - 1]]}
        allowDecimals={false}
        tickFormatter={axisNumber}
        tickLine={false}
        axisLine={false}
        width={44}
        fontSize={11}
      />
    );
  };
  const insideMax = Math.max(
    ...points.map((point) => Math.max(point.cumulative, point.expected ?? 0)),
  );
  const entriesMax = Math.max(...points.map((point) => point.entries));
  const tooltip = (
    <ChartTooltip
      cursor={{ stroke: GRID }}
      content={<Tooltip stepMinutes={stepMinutes} />}
    />
  );

  return (
    <div className='space-y-6'>
      <figure className='space-y-2'>
        <figcaption className='flex flex-wrap items-center justify-between gap-x-4 gap-y-1'>
          <span className='text-sm font-medium text-gray-900'>
            Gente adentro
          </span>
          <span className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600'>
            <span className='inline-flex items-center gap-1.5'>
              <span
                aria-hidden
                className='h-0.5 w-4 rounded-full'
                style={{ backgroundColor: ACCENT }}
              />
              Este evento
            </span>
            {hasReference && (
              <span className='inline-flex items-center gap-1.5'>
                <span
                  aria-hidden
                  className='w-4 border-t-2 border-dashed'
                  style={{ borderColor: REFERENCE }}
                />
                Lo esperado ({referenceNights}{' '}
                {referenceNights === 1
                  ? 'evento anterior'
                  : 'eventos anteriores'}
                )
              </span>
            )}
          </span>
        </figcaption>
        <ChartContainer config={config} className='aspect-auto h-56 w-full'>
          <ComposedChart data={points} margin={{ top: 8, right: 8, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            {xAxis}
            {yAxis(insideMax)}
            {tooltip}
            <Area
              type='monotone'
              dataKey='cumulative'
              stroke={ACCENT}
              strokeWidth={2}
              fill={ACCENT}
              fillOpacity={0.1}
              isAnimationActive={false}
            />
            {hasReference && (
              <Line
                type='monotone'
                dataKey='expected'
                stroke={REFERENCE}
                strokeWidth={2}
                strokeDasharray='5 4'
                dot={false}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ChartContainer>
      </figure>

      <figure className='space-y-2'>
        <figcaption className='text-sm font-medium text-gray-900'>
          Ingresos cada {stepMinutes} minutos
        </figcaption>
        <ChartContainer config={config} className='aspect-auto h-40 w-full'>
          <BarChart data={points} margin={{ top: 8, right: 8, left: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            {xAxis}
            {yAxis(entriesMax)}
            <ChartTooltip
              cursor={{ fill: '#f3f4f6' }}
              content={<Tooltip stepMinutes={stepMinutes} />}
            />
            <Bar
              dataKey='entries'
              fill={ACCENT}
              maxBarSize={24}
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
            />
          </BarChart>
        </ChartContainer>
      </figure>
    </div>
  );
}
