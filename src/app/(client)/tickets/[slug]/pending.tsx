'use client';

import { Loader2 } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
  useTransition,
} from 'react';

import { startPaymentFor } from '@/app/(client)/tickets/[slug]/actions';
import { OtherPaymentMethods } from '@/app/(client)/tickets/[slug]/other-payment-methods';
import { HoldCountdown } from '@/components/checkout/HoldCountdown';
import GoBack from '@/components/common/GoBack';
import DotsLoader from '@/components/icons/DotsLoader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { trpc } from '@/server/trpc/client';

const POLL_INTERVAL_MS = 3000;

function deleteCookie(name: string) {
  document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
}

function isNotFound(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    (error as { data?: { code?: string } }).data?.code === 'NOT_FOUND'
  );
}

/**
 * Cómo volvió el comprador del proveedor (collection_status de Mercado Pago,
 * o lo que resolvió la vuelta de PayPal); vacío si se volvió con Atrás.
 * `expired`: la reserva venció antes del cobro y no se cobró.
 */
export type ReturnedPaymentStatus =
  | 'approved'
  | 'pending'
  | 'in_process'
  | 'rejected'
  | 'null'
  | 'expired'
  | undefined;

export default function TicketsPendingClient({
  ticketGroupId,
  paymentUrl,
  paymentStatus,
  eventSlug,
  holdExpiresAt,
  canRetryPayment,
  provider = { method: 'MERCADO_PAGO', label: 'Mercado Pago' },
  otherPaymentMethods = [],
  serverNow,
}: {
  ticketGroupId: string;
  paymentUrl?: string;
  paymentStatus?: ReturnedPaymentStatus;
  eventSlug?: string;
  holdExpiresAt?: string | null;
  canRetryPayment?: boolean;
  /** El medio con el que se está pagando (el que se reintenta). */
  provider?: { method: 'MERCADO_PAGO' | 'PAYPAL'; label: string };
  otherPaymentMethods?: ComponentProps<typeof OtherPaymentMethods>['methods'];
  serverNow: number;
}) {
  const router = useRouter();
  const [holdExpired, setHoldExpired] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [isRetrying, startRetry] = useTransition();

  const { data, error } = trpc.ticketGroup.findById.useQuery(ticketGroupId, {
    // Si la reserva ya no existe, dejar de consultar (antes pedía cada 3 s para siempre).
    refetchInterval: (query) =>
      paymentUrl || isNotFound(query.state.error) ? false : POLL_INTERVAL_MS,
    refetchIntervalInBackground: true,
    retry: (failureCount, retryError) =>
      !isNotFound(retryError) && failureCount < 3,
  });

  useEffect(() => {
    if (paymentUrl) {
      deleteCookie('pendingPaymentUrl');
      window.location.href = paymentUrl;
    }
  }, [paymentUrl]);

  useEffect(() => {
    if (data && data.status !== 'BOOKED') {
      router.refresh();
    }
  }, [data, router]);

  if (paymentUrl) {
    return (
      <div className='flex justify-center items-center h-full'>
        <Card className='w-full max-w-md mx-auto text-center shadow-lg m-4'>
          <CardHeader>
            <CardTitle className='text-2xl font-bold'>
              Redirigiendo a pasarela de pago
            </CardTitle>
          </CardHeader>
          <CardContent className='flex flex-col items-center gap-4'>
            <Loader2 className='h-8 w-8 animate-spin text-accent' />
            <p className='text-sm text-muted-foreground'>
              No cierres esta página.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const eventRoute = (eventSlug ? `/event/${eventSlug}` : '/') as Route;

  const retry = () =>
    startRetry(async () => {
      setRetryError(null);
      const result = await startPaymentFor(ticketGroupId, provider.method);
      if ('url' in result) {
        window.location.href = result.url;
      } else if ('error' in result) {
        setRetryError(result.error);
      } else {
        router.refresh();
      }
    });

  let title: string;
  let body: ReactNode;
  let waiting = true;

  if (isNotFound(error)) {
    waiting = false;
    title = 'Tu reserva venció';
    body = (
      <p className='text-muted-foreground'>
        No recibimos el pago a tiempo y los tickets se liberaron. Si{' '}
        {provider.label} te cobró, escribinos y lo resolvemos.
      </p>
    );
  } else if (paymentStatus === 'expired') {
    waiting = false;
    title = 'Tu reserva venció';
    body = (
      <p className='text-muted-foreground'>
        La reserva venció antes de que se confirmara el pago y los tickets ya no
        están disponibles. No te cobramos nada.
      </p>
    );
  } else if (paymentStatus === 'approved') {
    title = 'Procesando tu pago...';
    body = (
      <p className='text-muted-foreground'>
        {provider.label} aprobó el pago. En unos segundos aparecen tus tickets
        acá y te llegan por mail.
      </p>
    );
  } else if (paymentStatus === 'pending' || paymentStatus === 'in_process') {
    title = 'Tu pago está pendiente';
    body = (
      <p className='text-muted-foreground'>
        {provider.label} todavía no lo acreditó (
        {provider.method === 'MERCADO_PAGO'
          ? 'pago en efectivo o en revisión'
          : 'está en revisión'}
        ). Cuando se apruebe te mandamos los tickets por mail; no hace falta que
        dejes esta página abierta.
      </p>
    );
  } else {
    waiting = false;
    title =
      paymentStatus === 'rejected'
        ? `${provider.label} rechazó el pago`
        : 'Todavía no recibimos tu pago';
    body = (
      <>
        {holdExpiresAt && canRetryPayment ? (
          <HoldCountdown
            expiresAt={holdExpiresAt}
            serverNow={serverNow}
            task='completar el pago'
            backHref={eventRoute}
            onExpire={() => setHoldExpired(true)}
            className='text-left'
          />
        ) : (
          <p className='text-muted-foreground'>
            Si ya pagaste, en unos segundos aparecen tus tickets acá.
          </p>
        )}
        {canRetryPayment && !holdExpired && (
          <Button
            variant='accent'
            className='w-full'
            onClick={retry}
            loading={isRetrying}
          >
            Pagar con {provider.label}
          </Button>
        )}
        {retryError && (
          <p role='alert' className='text-sm font-medium text-red-500'>
            {retryError}
          </p>
        )}
        <OtherPaymentMethods
          ticketGroupId={ticketGroupId}
          methods={otherPaymentMethods}
        />
      </>
    );
  }

  return (
    <div className='flex h-full flex-col items-center justify-center px-4'>
      {/* En el celular va arriba de la tarjeta: encima, tapaba el título. */}
      <GoBack
        route='/'
        title='Volver al inicio'
        className='mt-4 self-start md:absolute md:top-24 md:left-26 md:mt-0'
      />
      <Card className='w-full max-w-md mx-auto text-center shadow-lg m-4'>
        <CardHeader>
          <CardTitle className='text-2xl font-bold'>{title}</CardTitle>
        </CardHeader>
        <CardContent className='flex flex-col items-center gap-4'>
          {waiting && <DotsLoader className='h-6 w-6 text-accent' />}
          {body}
          {eventSlug && (
            <Link
              href={eventRoute}
              className='text-sm font-medium text-accent underline'
            >
              Volver al evento
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
