'use client';

import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';

import { isNetworkError } from '@/components/contacts/useContactOutbox';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatHoldRemaining } from '@/lib/hold-countdown';
import { trpc } from '@/server/trpc/client';

export type ShareRequest = {
  contactIds: string[];
  /** "Juan Pérez" o "12 contactos". */
  label: string;
};

type ShareState =
  | { status: 'loading' }
  | { status: 'ready'; qr: string; expiresAt: number; count: number }
  | { status: 'error'; message: string };

/**
 * QR para que otro organizador del mismo evento agende estos contactos con
 * su escáner. Vence a los 10 minutos; mientras tanto lo pueden escanear
 * varios. No lleva el QR del ticket ni la nota.
 */
export function ShareContactsDialog({
  request,
  onClose,
}: {
  request: ShareRequest | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-sm'>
        {request && (
          <ShareContent key={request.contactIds.join(',')} request={request} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShareContent({ request }: { request: ShareRequest }) {
  const utils = trpc.useUtils();
  const [state, setState] = useState<ShareState>({ status: 'loading' });
  const [now, setNow] = useState(() => Date.now());

  const generate = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const share = await utils.client.contacts.createShare.mutate({
        contactIds: request.contactIds,
      });
      const qr = await QRCode.toDataURL(share.code, {
        width: 320,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      setNow(Date.now());
      setState({
        status: 'ready',
        qr,
        expiresAt: Date.parse(share.expiresAt),
        count: share.count,
      });
    } catch (error) {
      setState({
        status: 'error',
        message: isNetworkError(error)
          ? 'Necesitás señal para generar el QR.'
          : error instanceof Error
            ? error.message
            : 'No se pudo generar el QR.',
      });
    }
  }, [request.contactIds, utils]);

  useEffect(() => {
    void generate();
  }, [generate]);

  const ready = state.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ready]);

  const remaining = ready ? state.expiresAt - now : 0;
  const expired = ready && remaining <= 0;

  return (
    <div className='flex min-w-0 flex-col items-center gap-4'>
      <DialogHeader className='w-full'>
        <DialogTitle className='break-words'>
          Compartir {request.label}
        </DialogTitle>
        <DialogDescription>
          Que otro organizador del mismo evento lo escanee desde &quot;Escanear
          contacto&quot;. No incluye tus notas.
        </DialogDescription>
      </DialogHeader>

      {state.status === 'loading' && (
        <div className='flex aspect-square w-full max-w-72 items-center justify-center rounded-md bg-accent-ultra-light text-sm text-accent-dark'>
          Generando QR…
        </div>
      )}

      {state.status === 'error' && (
        <div className='flex w-full flex-col items-start gap-2'>
          <p className='text-sm text-red-600'>{state.message}</p>
          <Button variant='accent' onClick={() => void generate()}>
            Reintentar
          </Button>
        </div>
      )}

      {ready && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador */}
          <img
            src={state.qr}
            alt='QR para compartir contactos'
            className={`aspect-square w-full max-w-72 rounded-md border-2 border-stroke ${expired ? 'opacity-20' : ''}`}
          />
          {expired ? (
            <div className='flex flex-col items-center gap-2'>
              <p className='text-sm font-bold text-red-600'>Este QR venció</p>
              <Button variant='accent' onClick={() => void generate()}>
                Generar otro
              </Button>
            </div>
          ) : (
            <p className='text-center text-sm text-accent-dark'>
              {state.count === 1 ? '1 contacto' : `${state.count} contactos`} ·
              vence en {formatHoldRemaining(remaining)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
