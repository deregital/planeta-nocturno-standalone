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
