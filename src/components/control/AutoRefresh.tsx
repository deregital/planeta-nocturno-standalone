'use client';

import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';

import { formatNightDate } from '@/components/control/kpis';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Vuelve a pedir la página cada `seconds` mientras la pestaña está a la vista:
 * con la pestaña escondida no consulta las bases de nadie. Al volver, si ya
 * pasó el plazo, se actualiza enseguida.
 */
export default function AutoRefresh({
  asOf,
  seconds,
}: {
  asOf: string;
  seconds: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const refresh = () => startTransition(() => router.refresh());
    const isStale = () =>
      Date.now() - new Date(asOf).getTime() >= seconds * 1000;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, seconds * 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isStale()) refresh();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [asOf, seconds, router]);

  return (
    <div className='flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500'>
      <span>
        Actualizado a las {formatNightDate(asOf, 'HH:mm:ss')} · se actualiza
        solo cada {seconds} s
      </span>
      <Button
        variant='ghost'
        size='sm'
        onClick={() => startTransition(() => router.refresh())}
        disabled={pending}
      >
        <RefreshCw className={cn(pending && 'animate-spin')} />
        Actualizar
      </Button>
    </div>
  );
}
