import { NextResponse } from 'next/server';
import { z } from 'zod';

import { resolveRequestContext } from '@/server/instance/resolve-request-context';
import { logger } from '@/server/observability/logger';
import {
  payPalProvider,
  type PayPalOutcome,
  settlePayPalOrder,
} from '@/server/payments/providers/paypal';
import { fulfillTicketGroup } from '@/server/payments/webhook';

/**
 * Vuelta del comprador después de aprobar en PayPal: cobra la orden y lo
 * lleva a sus tickets. Si el cobro o la entrega fallan acá, el aviso de
 * PayPal lo reintenta.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get('token');
  const fallbackGroup = z.uuid().safeParse(url.searchParams.get('compra'));
  const ctx = await resolveRequestContext(request.headers);

  const back = (ticketGroupId: string | null, outcome?: PayPalOutcome) => {
    if (!ticketGroupId) {
      return NextResponse.redirect(new URL('/', ctx.instance.publicUrl), 303);
    }
    const target = new URL(`/tickets/${ticketGroupId}`, ctx.instance.publicUrl);
    if (outcome) target.searchParams.set('paypal', outcome);
    return NextResponse.redirect(target, 303);
  };
  const fallback = fallbackGroup.success ? fallbackGroup.data : null;

  if (!orderId) return back(fallback);

  let settled: Awaited<ReturnType<typeof settlePayPalOrder>>;
  try {
    settled = await settlePayPalOrder(ctx, orderId);
  } catch (error) {
    logger.error('PayPal return capture failed', {
      operation: 'paypal_return',
      orderId,
      error,
    });
    return back(fallback);
  }
  if (!settled) return back(fallback, 'expired');

  if (settled.outcome === 'paid') {
    try {
      await fulfillTicketGroup(ctx, payPalProvider, settled.ticketGroupId);
    } catch (error) {
      logger.error('PayPal return fulfillment failed', {
        operation: 'paypal_return',
        ticketGroupId: settled.ticketGroupId,
        error,
      });
    }
  }
  return back(settled.ticketGroupId, settled.outcome);
}
