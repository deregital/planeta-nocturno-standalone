'use client';

import { parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';

import { NightSummary } from '@/components/admin/statistics/NightSummary';
import { SeasonSummary } from '@/components/admin/statistics/SeasonSummary';
import { cn } from '@/lib/utils';

const VIEWS = ['noche', 'temporada'] as const;

/** Estadísticas de la productora: una noche, o un rango de fechas. */
export function StatisticsScreen() {
  const [{ vista: view }, setParams] = useQueryStates({
    vista: parseAsStringLiteral(VIEWS).withDefault('noche'),
    noche: parseAsString,
    evento: parseAsString,
  });
  const setView = (next: (typeof VIEWS)[number]) =>
    setParams({ vista: next === 'noche' ? null : next });

  return (
    <div className='mx-auto flex w-full max-w-6xl flex-col gap-4 p-4'>
      <header className='flex flex-col gap-3'>
        <div className='flex flex-col gap-1'>
          <h1 className='text-3xl font-bold text-accent sm:text-4xl'>
            Estadísticas
          </h1>
          <p className='text-sm text-gray-600'>
            {view === 'noche'
              ? 'Resumen del evento: entradas, ingresos y plata, con las mismas cuentas que el resto de la plataforma.'
              : 'Cómo vienen los eventos en un rango de fechas: cuánta gente, cuánta plata y quién vuelve.'}
          </p>
        </div>
        <div
          role='tablist'
          aria-label='Qué mirar'
          className='inline-flex w-full max-w-xs rounded-lg bg-accent-ultra-light p-1'
        >
          {VIEWS.map((item) => (
            <button
              key={item}
              type='button'
              role='tab'
              aria-selected={view === item}
              onClick={() => setView(item)}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 text-sm font-medium text-accent transition-colors',
                view === item
                  ? 'bg-white shadow-sm'
                  : 'hover:bg-white/60 hover:text-accent',
              )}
            >
              {item === 'noche' ? 'Evento' : 'Temporada'}
            </button>
          ))}
        </div>
      </header>
      {view === 'noche' ? (
        <NightSummary />
      ) : (
        <SeasonSummary
          onSelectNight={(key) =>
            setParams({ vista: null, noche: key, evento: null })
          }
        />
      )}
    </div>
  );
}
