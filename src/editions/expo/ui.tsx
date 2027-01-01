import { Search } from 'lucide-react';
import { type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** Piezas de diseño que repiten las pantallas de Expo. */

export const CARD_CLASS = 'rounded-2xl border border-neutral-900/10 bg-white';

const BUTTON_CLASS =
  'flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-[15px] leading-5 font-medium disabled:cursor-default disabled:opacity-50';
export const PRIMARY_BUTTON_CLASS = `${BUTTON_CLASS} bg-button text-on-accent`;
export const SECONDARY_BUTTON_CLASS = `${BUTTON_CLASS} border border-neutral-900/15 bg-white text-neutral-900`;
export const ICON_BUTTON_CLASS =
  'flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-neutral-900/15 bg-white text-neutral-600 hover:bg-neutral-100 disabled:opacity-50';

export function ExpoPage({
  title,
  subtitle,
  className,
  children,
}: {
  title: string;
  subtitle?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 px-4 py-6',
        className,
      )}
    >
      <div className='flex flex-col gap-1'>
        <h1 className='text-[28px] leading-[34px] font-medium'>{title}</h1>
        {subtitle && (
          <p className='text-[13px] break-words text-neutral-600'>{subtitle}</p>
        )}
      </div>
      {children}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      className={cn(
        CARD_CLASS,
        'px-4 py-6 text-center text-[15px] break-words text-neutral-600',
      )}
    >
      {children}
    </p>
  );
}

/** Botones pegados para elegir una opción: secciones o filtros. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className='grid auto-cols-fr grid-flow-col gap-1 rounded-[10px] bg-neutral-900/5 p-1'
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type='button'
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex min-h-10 min-w-0 cursor-pointer flex-wrap items-center justify-center gap-x-1.5 rounded-lg px-1 py-1 text-[13px] leading-4',
              active
                ? 'bg-white font-medium text-neutral-900 shadow-sm'
                : 'text-neutral-600',
            )}
          >
            {option.label}
            {option.count !== undefined && (
              <span className='tabular-nums'>{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SearchBox({
  value,
  onChange,
  label,
  placeholder = 'Buscar',
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
}) {
  return (
    <label className='flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-neutral-900/15 bg-white px-3 text-neutral-600 focus-within:border-button'>
      <Search className='size-[18px] shrink-0' strokeWidth={1.5} />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className='min-w-0 flex-1 bg-transparent text-[17px] text-neutral-900 outline-none'
      />
    </label>
  );
}
