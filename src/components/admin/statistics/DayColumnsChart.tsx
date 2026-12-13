'use client';

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';

import { AXIS_TICK, GRID_COLOR } from '@/components/admin/statistics/parts';
import { ChartContainer, ChartTooltip } from '@/components/ui/chart';
import { formatDay } from '@/lib/night-stats';

type Point = { day: string; label: string; value: number };

/** Una columna por día (de venta, de canje, de cobro), sin días vacíos en el medio. */
export function DayColumnsChart({
  days,
  formatValue,
  formatAxis = formatValue,
  valueLabel,
}: {
  days: { day: string; value: number }[];
  formatValue: (value: number) => string;
  formatAxis?: (value: number) => string;
  valueLabel: string;
}) {
  const data = fillDays(days);
  return (
    <ChartContainer
      config={{ value: { label: valueLabel, color: 'var(--color-button)' } }}
      className='aspect-auto h-48 w-full sm:h-56'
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
          allowDecimals={false}
          tickFormatter={formatAxis}
          width={56}
        />
        <ChartTooltip
          cursor={{ fill: 'rgba(0,0,0,0.04)' }}
          content={({ active, payload }) => {
            const point = payload?.[0]?.payload as Point | undefined;
            if (!active || !point) return null;
            return (
              <div className='rounded-md border border-stroke/20 bg-white px-3 py-2 text-xs shadow-md'>
                <p className='font-medium text-gray-900'>
                  {formatDay(point.day, { year: true })}
                </p>
                <p className='text-gray-700'>
                  {valueLabel}: {formatValue(point.value)}
                </p>
              </div>
            );
          }}
        />
        <Bar
          dataKey='value'
          fill='var(--color-button)'
          radius={[4, 4, 0, 0]}
          maxBarSize={24}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  );
}

/** Completa los días sin valores entre el primero y el último. */
function fillDays(days: { day: string; value: number }[]): Point[] {
  if (days.length === 0) return [];
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const byDay = new Map(sorted.map((item) => [item.day, item.value]));
  const toTime = (day: string) => new Date(`${day}T12:00:00Z`).getTime();
  const points: Point[] = [];
  for (
    let time = toTime(sorted[0].day);
    time <= toTime(sorted[sorted.length - 1].day);
    time += 86_400_000
  ) {
    const day = new Date(time).toISOString().slice(0, 10);
    points.push({ day, label: formatDay(day), value: byDay.get(day) ?? 0 });
  }
  return points;
}
