'use server';
import { TRPCError } from '@trpc/server';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import TicketsClient from '@/app/(client)/tickets/[slug]/client';
import TicketsPendingClient, {
  type ReturnedPaymentStatus,
} from '@/app/(client)/tickets/[slug]/pending';
import TicketsTaloPending from '@/app/(client)/tickets/[slug]/talo-pending';
import TicketsTransferPending from '@/app/(client)/tickets/[slug]/transfer-pending';
import { TicketAccessVerify } from '@/app/(client)/tickets/[slug]/verify';
import { trpc } from '@/server/trpc/server';

interface PaymentPageProps {
  params: Promise<{
    slug: string;
  }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const RETURNED_PAYMENT_STATUSES = [
  'approved',
  'pending',
  'in_process',
  'rejected',
  'null',
] as const;

/** Lo que resolvió la vuelta de PayPal (ver /api/payments/paypal-return). */
function payPalReturnStatus(
  value: string | string[] | undefined,
): ReturnedPaymentStatus {
  switch (value) {
    case 'paid':
    case 'already_paid':
      return 'approved';
    case 'pending':
      return 'pending';
    case 'declined':
      return 'rejected';
    case 'expired':
      return 'expired';
    default:
      return undefined;
  }
}

export default async function TicketsPage({
  params,
  searchParams,
}: PaymentPageProps) {
  const { slug } = await params;
  const { collection_status: collectionStatus, paypal } = await searchParams;

  const data = await trpc.ticketGroup
    .getTicketsForDownloadPage(slug)
    .catch((e) => {
      if (e instanceof TRPCError) {
        if (e.code === 'NOT_FOUND' || e.code === 'BAD_REQUEST') {
          notFound();
        }
        if (e.code === 'CONFLICT') {
          return null;
        }
        // Pago y emitido, pero este navegador todavía no probó el DNI.
        if (e.code === 'UNAUTHORIZED') {
          return 'needs_dni' as const;
        }
      }
      redirect('/tickets/error');
    });

  if (data === 'needs_dni') {
    return <TicketAccessVerify ticketGroupId={slug} />;
  }

  if (!data) {
    const pending = await trpc.ticketGroup.getPendingPaymentInfo(slug);
    if (pending?.transferAccount) {
      return (
        <TicketsTaloPending
          ticketGroupId={slug}
          eventName={pending.eventName}
          eventSlug={pending.eventSlug}
          contactEmail={pending.contactEmail}
          account={pending.transferAccount}
          otherPaymentMethods={pending.otherPaymentMethods}
        />
      );
    }
    const transfer = await trpc.ticketGroup.getTransferInstructions(slug);
    if (transfer?.transferAlias) {
      return (
        <TicketsTransferPending
          ticketGroupId={slug}
          otherPaymentMethods={pending?.otherPaymentMethods}
          eventName={transfer.eventName}
          buyerName={transfer.buyerName}
          totalAmount={transfer.totalAmount}
          transferAlias={transfer.transferAlias}
          contactEmail={transfer.contactEmail}
        />
      );
    }

    const cookieStore = await cookies();
    const paymentUrl = cookieStore.get('pendingPaymentUrl')?.value;
    const isPayPal = pending?.paymentMethod === 'PAYPAL';
    const paymentStatus = isPayPal
      ? payPalReturnStatus(paypal)
      : (RETURNED_PAYMENT_STATUSES.find(
          (status) => status === collectionStatus,
        ) as ReturnedPaymentStatus);
    return (
      <TicketsPendingClient
        ticketGroupId={slug}
        paymentUrl={paymentUrl}
        paymentStatus={paymentStatus}
        eventSlug={pending?.eventSlug}
        holdExpiresAt={pending?.holdExpiresAt}
        // Esta pantalla reintenta Mercado Pago y PayPal; Talo tiene la suya.
        canRetryPayment={
          pending?.canRetryPayment &&
          (pending.paymentMethod === 'MERCADO_PAGO' || isPayPal)
        }
        provider={
          isPayPal
            ? { method: 'PAYPAL', label: 'PayPal' }
            : { method: 'MERCADO_PAGO', label: 'Mercado Pago' }
        }
        otherPaymentMethods={pending?.otherPaymentMethods}
        // La cuenta regresiva de la reserva descuenta desde la hora del servidor.
        serverNow={Date.now()}
      />
    );
  }

  return <TicketsClient data={data} />;
}
