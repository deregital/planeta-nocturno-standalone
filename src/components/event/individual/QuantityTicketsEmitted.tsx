import { ScanHeart, ScanQrCode, Ticket } from 'lucide-react';

import { Word } from '@/components/instance/Word';
import { Separator } from '@/components/ui/separator';
import { formatCount, formatShare } from '@/lib/night-stats';
import { type EventTicketSummary } from '@/server/services/eventTicketSummary';

/**
 * Entradas e ingresos del evento con las mismas cuentas que Estadísticas,
 * /control y Pluto (ver getEventTicketSummary). Los porcentajes, enteros
 * (percentOf).
 */
export function QuantityTicketsEmitted({
  summary,
  maxAvailable,
  showOrganizers = false,
  showScanned = true,
}: {
  summary: EventTicketSummary;
  maxAvailable?: number;
  showOrganizers?: boolean;
  /**
   * Con `false` no muestra "Ingresaron" ni las escaneadas fuera de horario:
   * la página del organizador cuenta los ingresos en "Mis invitados", con la
   * misma cuenta.
   */
  showScanned?: boolean;
}) {
  const { valid, entered, scannedOutsideWindow, organizers } = summary;

  return (
    <div className='mx-4 flex flex-col items-center gap-1'>
      <div className='flex flex-col justify-center sm:flex-row sm:flex-wrap sm:gap-4'>
        <div className='flex flex-row items-center gap-x-2'>
          <Ticket className='shrink-0' />
          <p>
            Tickets emitidos: {formatCount(valid)}
            {maxAvailable
              ? ` de ${formatCount(maxAvailable)} (${formatShare(valid, maxAvailable)})`
              : null}
          </p>
        </div>
        {showScanned && (
          <>
            <div className='hidden items-center justify-center sm:flex'>
              <Separator
                orientation='vertical'
                className='border-accent-ultra-light border'
              />
            </div>
            <div className='flex flex-row items-center gap-x-2'>
              <ScanQrCode className='shrink-0' />
              <p>
                Ingresaron: {formatCount(entered)} de {formatCount(valid)} (
                {formatShare(entered, valid)})
              </p>
            </div>
          </>
        )}
        {showOrganizers && (
          <>
            <div className='hidden items-center justify-center sm:flex'>
              <Separator
                orientation='vertical'
                className='border-accent-ultra-light border'
              />
            </div>
            <div className='flex flex-row items-center gap-x-2'>
              <ScanHeart className='shrink-0' />
              <p>
                <Word of='organizers' capital /> que ingresaron:{' '}
                {formatCount(organizers.entered)} de{' '}
                {formatCount(organizers.valid)} (
                {formatShare(organizers.entered, organizers.valid)})
              </p>
            </div>
          </>
        )}
      </div>
      {showScanned && scannedOutsideWindow > 0 && (
        <p className='text-center text-sm text-accent/70'>
          {scannedOutsideWindow === 1
            ? '1 escaneada fuera del horario del evento: no cuenta como ingreso.'
            : `${formatCount(scannedOutsideWindow)} escaneadas fuera del horario del evento: no cuentan como ingreso.`}
        </p>
      )}
    </div>
  );
}
