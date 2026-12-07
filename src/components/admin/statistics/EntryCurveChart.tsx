'use client';

import { useMemo } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';

import {
  AXIS_TICK,
  GRID_COLOR,
  REFERENCE_COLOR,
} from '@/components/admin/statistics/parts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import { formatCount, formatTime } from '@/lib/night-stats';

const STEP_MINUTES = 15;
const BAR_COLOR = 'var(--color-button)';

type Step = { at: string; offsetMinutes: number; entries: number };
type Point = {
  offset: number;
  label: string;
  at: string;
  entries: number | null;
  expected: number | null;
};

/**
 * Los ingresos de la noche cada 15 minutos (barras) y, si hay noches
 * anteriores, cuántos habrían entrado en cada tramo al ritmo promedio de
 * ellas, a la escala de esta noche (línea gris).
 */
export function EntryCurveChart({
  steps,
  baseline,
  valid,
  startsAt,
  asOf,
  open,
}: {
  steps: Step[];
  baseline: { offsetMinutes: number; share: number }[];
  valid: number;
  startsAt: string | null;
  asOf: string;
  /** La noche todavía puede sumar ingresos: el futuro va vacío, no en cero. */
  open: boolean;
}) {
  const { data, ticks, nowLabel } = useMemo(() => {
    const base = startsAt
      ? new Date(startsAt).getTime()
      : steps[0]
        ? new Date(steps[0].at).getTime() - steps[0].offsetMinutes * 60_000
        : new Date(asOf).getTime();
    const useBaseline = Boolean(startsAt) && valid > 0;
    const offsets = [
      ...steps.map((step) => step.offsetMinutes),
      ...(useBaseline ? baseline.map((step) => step.offsetMinutes) : []),
    ];
    const nowOffset =
      Math.floor((new Date(asOf).getTime() - base) / 60_000 / STEP_MINUTES) *
      STEP_MINUTES;
    if (offsets.length === 0) return { data: [], ticks: [], nowLabel: null };

    const first = Math.min(...offsets);
    const last = Math.max(...offsets);
    const entriesBy = new Map(steps.map((s) => [s.offsetMinutes, s.entries]));
    const expectedBy = new Map(
      useBaseline
        ? baseline.map((s) => [
            s.offsetMinutes,
            Math.round(s.share * valid * 10) / 10,
          ])
        : [],
    );
    const lastStep = steps.length
      ? steps[steps.length - 1].offsetMinutes
      : -Infinity;

    const points: Point[] = [];
    for (let offset = first; offset <= last; offset += STEP_MINUTES) {
      const at = new Date(base + offset * 60_000).toISOString();
      const future = open && offset > Math.max(lastStep, nowOffset);
      points.push({
        offset,
        at,
        label: formatTime(at),
        entries: future ? null : (entriesBy.get(offset) ?? 0),
        expected: useBaseline ? (expectedBy.get(offset) ?? 0) : null,
      });
    }
    const span = last - first;
    const every = span > 6 * 60 ? 120 : span > 2 * 60 ? 60 : 30;
    const ticks = points
      .filter((point) => {
        // La hora en Argentina, como se ve en la etiqueta.
        const [hours, minutes] = point.label.split(':').map(Number);
        return (hours * 60 + minutes) % every === 0;
      })
      .map((point) => point.label);
    const now = points.find((point) => point.offset === nowOffset);
    return { data: points, ticks, nowLabel: open && now ? now.label : null };
  }, [steps, baseline, valid, startsAt, asOf, open]);

  return (
    <ChartContainer
      config={{
        entries: { label: 'Esta noche', color: BAR_COLOR },
        expected: { label: 'Promedio', color: REFERENCE_COLOR },
      }}
      className='aspect-auto h-56 w-full sm:h-72'
    >
      <ComposedChart
        data={data}
        margin={{ top: 8, right: 4, bottom: 0, left: -12 }}
        barCategoryGap={2}
        accessibilityLayer
      >
        <CartesianGrid vertical={false} stroke={GRID_COLOR} />
        <XAxis
          dataKey='label'
          ticks={ticks}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={{ stroke: GRID_COLOR }}
          interval='preserveStartEnd'
          minTickGap={12}
        />
        <YAxis
          allowDecimals={false}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          width={44}
        />
        <ChartTooltip
          cursor={{ fill: 'rgba(0,0,0,0.04)' }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as Point | undefined;
            if (!active || !point) return null;
            const until = formatTime(
              new Date(
                new Date(point.at).getTime() + STEP_MINUTES * 60_000,
              ).toISOString(),
            );
            return (
              <div className='rounded-md border border-stroke/20 bg-white px-3 py-2 text-xs shadow-md'>
                <p className='font-medium text-gray-900'>
                  {point.label} a {until}
                </p>
                <p className='text-gray-700'>
                  Esta noche:{' '}
                  {point.entries === null
                    ? 'todavía no'
                    : `${formatCount(point.entries)} ingresos`}
                </p>
                {point.expected !== null && (
                  <p className='text-gray-700'>
                    Promedio: {formatCount(Math.round(point.expected))}
                  </p>
                )}
              </div>
            );
          }}
        />
        <Bar
          dataKey='entries'
          fill={BAR_COLOR}
          radius={[4, 4, 0, 0]}
          maxBarSize={24}
          isAnimationActive={false}
        />
        <Line
          dataKey='expected'
          stroke={REFERENCE_COLOR}
          strokeWidth={2}
          dot={false}
          type='monotone'
          connectNulls
          isAnimationActive={false}
        />
        {nowLabel && (
          <ReferenceLine
            x={nowLabel}
            stroke='#d1d5db'
            label={{
              value: 'Ahora',
              position: 'insideTopRight',
              fill: '#6b7280',
              fontSize: 11,
            }}
          />
        )}
      </ComposedChart>
    </ChartContainer>
  );
}
