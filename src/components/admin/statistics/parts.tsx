import { cn } from '@/lib/utils';

/** Gris de los textos secundarios y de la referencia en los gráficos. */
export const REFERENCE_COLOR = '#9ca3af';
export const AXIS_TICK = { fill: '#6b7280', fontSize: 11 } as const;
export const GRID_COLOR = '#e5e7eb';

export function Section({
  title,
  description,
  className,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-lg border border-stroke/20 bg-white p-4 sm:p-5',
        className,
      )}
    >
      <header className='flex flex-col gap-1'>
        <h2 className='text-lg font-semibold text-accent'>{title}</h2>
        {description && <p className='text-sm text-gray-600'>{description}</p>}
      </header>
      {children}
    </section>
  );
}

export function StatTile({
  label,
  value,
  detail,
  className,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-lg border border-stroke/20 bg-white p-3 sm:p-4',
        className,
      )}
    >
      <p className='text-sm text-gray-600'>{label}</p>
      <p className='text-2xl font-semibold break-words text-accent tabular-nums sm:text-3xl'>
        {value}
      </p>
      {detail && <p className='text-xs text-gray-600 sm:text-sm'>{detail}</p>}
    </div>
  );
}

/** Una fila por categoría con su parte del total en una barra fina. */
export function ShareList({
  rows,
  total,
  formatValue,
}: {
  rows: { key: string; label: string; value: number; muted?: boolean }[];
  total: number;
  formatValue: (value: number) => string;
}) {
  return (
    <ul className='flex flex-col gap-3'>
      {rows.map((row) => {
        const share = total > 0 ? row.value / total : 0;
        return (
          <li key={row.key} className='flex min-w-0 flex-col gap-1'>
            <div className='flex items-baseline justify-between gap-3 text-sm'>
              <span
                className={cn(
                  'min-w-0 truncate',
                  row.muted ? 'text-gray-500' : 'text-gray-900',
                )}
              >
                {row.label}
              </span>
              <span className='shrink-0 tabular-nums text-gray-600'>
                {formatValue(row.value)}
              </span>
            </div>
            <Meter share={share} muted={row.muted} />
          </li>
        );
      })}
    </ul>
  );
}

/** Barra fina de 0 a 1, con la pista del mismo tono más claro. */
export function Meter({ share, muted }: { share: number; muted?: boolean }) {
  return (
    <div
      className='h-2 w-full overflow-hidden rounded-full bg-accent-ultra-light'
      aria-hidden
    >
      <div
        className={cn(
          'h-full rounded-full',
          muted ? 'bg-gray-300' : 'bg-button',
        )}
        style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }}
      />
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div className='flex min-h-24 items-center justify-center rounded-md bg-accent-ultra-light px-4 py-6 text-center text-sm text-gray-600'>
      {children}
    </div>
  );
}

/** Clave de una serie para las leyendas: un trazo o un bloque del color. */
export function LegendKey({
  kind,
  color,
  opacity = 1,
  children,
}: {
  kind: 'bar' | 'line';
  color: string;
  opacity?: number;
  children: React.ReactNode;
}) {
  return (
    <span className='inline-flex items-center gap-1.5 text-xs text-gray-600 sm:text-sm'>
      <span
        aria-hidden
        className={cn(
          'inline-block shrink-0',
          kind === 'bar' ? 'size-2.5 rounded-sm' : 'h-0.5 w-4 rounded-full',
        )}
        style={{ backgroundColor: color, opacity }}
      />
      {children}
    </span>
  );
}
