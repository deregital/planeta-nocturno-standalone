import type { PaymentContext, PaymentProvider } from '@/server/payments/types';

import { randomUUID } from 'node:crypto';

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { ticketGroup } from '@/drizzle/schema';
import { arsToUsd, usdForPayPal } from '@/lib/payments/paypal-usd';
import { logger } from '@/server/observability/logger';
import { CHECKOUT_HOLD_TTL_MS } from '@/server/payments/constants';
import {
  capturePayPalOrder,
  createPayPalOrder,
  getPayPalOrder,
  payPalApproveUrl,
  payPalCapture,
  PayPalError,
  type PayPalOrder,
} from '@/server/payments/paypal/client';
import {
  getPayPalSettings,
  isPayPalReady,
} from '@/server/payments/paypal/settings';
import { assertTicketGroupEventNotBlocked } from '@/server/services/eventBlock';
import {
  calculateAndSaveTotalAmount,
  expiredGroupFitsQuota,
} from '@/server/services/ticketGroup';

/**
 * La reserva retiene el cupo media hora más que el checkout: lo que tarda en
 * entrar a PayPal y aprobar. Una aprobación más tarde se cobra sólo si
 * todavía hay lugar (ver settlePayPalOrder): como el cobro lo hacemos
 * nosotros, a nadie se le cobra una compra que no se puede entregar.
 */
export const PAYPAL_HOLD_TTL_MS = CHECKOUT_HOLD_TTL_MS + 30 * 60 * 1000;
/** Un cobro que PayPal deja en revisión puede acreditarse días después. */
export const PAYPAL_UNPAID_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Adonde vuelve el comprador después de aprobar en PayPal. */
export const PAYPAL_RETURN_PATH = '/api/payments/paypal-return';

const detailsSchema = z.object({
  orderId: z.string().min(1),
  /** Lo que se le cobra en dólares, "25.40". */
  usd: z.string(),
  /** Pesos por dólar con los que se calculó. */
  usdRate: z.number(),
  /** El total en pesos. */
  ars: z.number(),
  /** Id del cobro en PayPal, una vez cobrado (para devolverlo desde PayPal). */
  captureId: z.string().optional(),
});
export type PayPalPaymentDetails = z.infer<typeof detailsSchema>;

export function readPayPalDetails(value: unknown): PayPalPaymentDetails | null {
  const parsed = detailsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Crea la orden de una reserva vigente y devuelve el link para aprobarla. */
async function createOrder(ctx: PaymentContext, ticketGroupId: string) {
  const { db, instance } = ctx;
  const group = await db.query.ticketGroup.findFirst({
    where: eq(ticketGroup.id, ticketGroupId),
    columns: { id: true, status: true },
    with: {
      ticketTypePerGroups: { columns: { amount: true }, limit: 1 },
      event: { columns: { name: true } },
    },
  });

  await assertTicketGroupEventNotBlocked(db, ticketGroupId);

  if (
    !group ||
    group.status !== 'BOOKED' ||
    group.ticketTypePerGroups.length === 0
  ) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'ticketGroup no encontrado',
    });
  }

  const settings = await getPayPalSettings(db);
  if (!settings.credentials || !settings.usdRate) {
    throw new Error('PayPal no está configurado');
  }

  const ars = await calculateAndSaveTotalAmount(db, ticketGroupId);
  const usd = usdForPayPal(arsToUsd(ars, settings.usdRate));
  const pageUrl = `${instance.publicUrl}/tickets/${group.id}`;

  const order = await createPayPalOrder(settings.credentials, {
    ticketGroupId: group.id,
    usd,
    description: `Tickets para ${group.event.name}`,
    brandName: instance.name,
    // PayPal le suma ?token=<orden>; `compra` es para volver aunque falle.
    returnUrl: `${instance.publicUrl}${PAYPAL_RETURN_PATH}?compra=${group.id}`,
    cancelUrl: pageUrl,
    requestId: randomUUID(),
  });
  const approveUrl = payPalApproveUrl(order);
  if (!approveUrl) throw new Error('PayPal no devolvió el link de pago');

  const details: PayPalPaymentDetails = {
    orderId: order.id,
    usd,
    usdRate: settings.usdRate,
    ars,
  };
  // La orden anterior (si se reintenta) deja de valer: su aprobación ya no
  // encuentra la compra y no se cobra.
  await db
    .update(ticketGroup)
    .set({
      paymentMethod: 'PAYPAL',
      paymentReference: order.id,
      paymentDetails: details,
    })
    .where(eq(ticketGroup.id, ticketGroupId));

  return approveUrl;
}

/**
 * - `paid`: cobrado; hay que entregar.
 * - `pending`: PayPal dejó el cobro en revisión; avisa cuando se acredite.
 * - `expired`: la reserva venció y ya no hay lugar, o el evento se bloqueó.
 *   No se cobra.
 * - `declined`: PayPal rechazó el medio del comprador; puede volver a probar.
 * - `not_approved`: el comprador todavía no aprobó (volvió o canceló).
 * - `already_paid`: la compra ya estaba paga (con esta orden o con otro medio).
 */
export type PayPalOutcome =
  | 'paid'
  | 'pending'
  | 'expired'
  | 'declined'
  | 'not_approved'
  | 'already_paid';

/**
 * Lleva una orden de PayPal hasta donde se pueda: si está aprobada y la
 * compra todavía se puede entregar, la cobra. Lo usan la vuelta del
 * comprador y el aviso de PayPal (que pueden llegar a la vez: el cobro tiene
 * un id fijo y PayPal lo hace una sola vez). null: la orden no es de ninguna
 * compra vigente (se reintentó con otra orden, o se borró la compra).
 */
export async function settlePayPalOrder(
  ctx: PaymentContext,
  orderId: string,
): Promise<{ ticketGroupId: string; outcome: PayPalOutcome } | null> {
  const { db } = ctx;
  const group = await db.query.ticketGroup.findFirst({
    where: eq(ticketGroup.paymentReference, orderId),
    columns: { id: true, status: true, paymentMethod: true },
    with: { ticketTypePerGroups: { columns: { amount: true }, limit: 1 } },
  });
  if (!group || group.paymentMethod !== 'PAYPAL') return null;
  const ticketGroupId = group.id;
  const log = { operation: 'paypal_settle', ticketGroupId, orderId };

  const settings = await getPayPalSettings(db);
  if (!settings.credentials) throw new Error('PayPal no está configurado');
  const credentials = settings.credentials;

  let order = await getPayPalOrder(credentials, orderId);

  if (order.status === 'APPROVED') {
    if (group.status !== 'BOOKED') {
      // Se pagó por otro lado mientras tanto: no se cobra dos veces.
      return { ticketGroupId, outcome: 'already_paid' };
    }
    const holdsQuota = group.ticketTypePerGroups.length > 0;
    if (!holdsQuota && !(await expiredGroupFitsQuota(db, ticketGroupId))) {
      logger.warn('PayPal approval after the hold, without room', log);
      return { ticketGroupId, outcome: 'expired' };
    }
    try {
      await assertTicketGroupEventNotBlocked(db, ticketGroupId);
    } catch {
      logger.warn('PayPal approval for a blocked event', log);
      return { ticketGroupId, outcome: 'expired' };
    }

    try {
      order = await capturePayPalOrder(credentials, orderId);
    } catch (error) {
      if (!(error instanceof PayPalError)) throw error;
      if (error.issue === 'ORDER_ALREADY_CAPTURED') {
        order = await getPayPalOrder(credentials, orderId);
      } else if (
        error.issue === 'INSTRUMENT_DECLINED' ||
        error.issue === 'PAYER_ACTION_REQUIRED'
      ) {
        logger.info('PayPal capture declined', { ...log, issue: error.issue });
        return { ticketGroupId, outcome: 'declined' };
      } else {
        throw error;
      }
    }
  }

  return { ticketGroupId, outcome: await outcomeOf(ctx, group, order) };
}

async function outcomeOf(
  ctx: PaymentContext,
  group: { id: string; status: string },
  order: PayPalOrder,
): Promise<PayPalOutcome> {
  const capture = payPalCapture(order);
  if (order.status !== 'COMPLETED' || !capture) {
    return order.status === 'VOIDED' ? 'expired' : 'not_approved';
  }
  if (capture.status === 'PENDING') return 'pending';
  if (capture.status !== 'COMPLETED') {
    return capture.status === 'DECLINED' || capture.status === 'FAILED'
      ? 'declined'
      : 'not_approved';
  }
  if (group.status !== 'BOOKED') return 'already_paid';

  const row = await ctx.db.query.ticketGroup.findFirst({
    where: eq(ticketGroup.id, group.id),
    columns: { paymentDetails: true },
  });
  const details = readPayPalDetails(row?.paymentDetails);
  // La orden la armamos nosotros: un monto distinto no debería pasar nunca.
  if (
    !details ||
    capture.amount?.currency_code !== 'USD' ||
    capture.amount.value !== details.usd
  ) {
    logger.error('PayPal capture amount does not match the purchase', {
      operation: 'paypal_settle',
      ticketGroupId: group.id,
      orderId: order.id,
      expected: details?.usd,
      captured: capture.amount,
    });
    return 'not_approved';
  }
  if (!details.captureId) {
    await ctx.db
      .update(ticketGroup)
      .set({ paymentDetails: { ...details, captureId: capture.id } })
      .where(eq(ticketGroup.id, group.id));
  }
  return 'paid';
}

const webhookSchema = z.object({
  event_type: z.string(),
  resource: z
    .object({
      id: z.string().optional(),
      supplementary_data: z
        .object({
          related_ids: z.object({ order_id: z.string().optional() }).optional(),
        })
        .optional(),
    })
    .passthrough(),
});

/**
 * La orden de la que habla un aviso. El aviso no se toma como prueba: con el
 * id se consulta la orden en PayPal con las credenciales de la plataforma.
 */
function orderIdOf(event: z.infer<typeof webhookSchema>) {
  if (event.event_type.startsWith('CHECKOUT.ORDER.')) {
    return event.resource.id ?? null;
  }
  if (event.event_type.startsWith('PAYMENT.CAPTURE.')) {
    return event.resource.supplementary_data?.related_ids?.order_id ?? null;
  }
  return null;
}

export const payPalProvider: PaymentProvider = {
  method: 'PAYPAL',
  label: 'PayPal',
  buyerDescription:
    'Para pagar desde el exterior, en dólares. Los tickets te llegan apenas se acredita el pago.',
  analyticsName: 'paypal',
  confirmation: 'webhook',
  hold: {
    releaseAfterMs: PAYPAL_HOLD_TTL_MS,
    deleteAfterMs: PAYPAL_UNPAID_RETENTION_MS,
  },
  isConfigured: async ({ db }) => isPayPalReady(db),
  start: async (ctx, ticketGroupId) => ({
    type: 'redirect',
    url: await createOrder(ctx, ticketGroupId),
  }),
  parseNotification: async (request, ctx) => {
    let orderId: string | null;
    try {
      orderId = orderIdOf(webhookSchema.parse(await request.json()));
    } catch {
      return NextResponse.json(
        { success: false, error: 'BAD_REQUEST', message: 'Body inválido.' },
        { status: 400 },
      );
    }
    if (!orderId) return new NextResponse(null, { status: 200 });

    if (!(await getPayPalSettings(ctx.db)).credentials) {
      return NextResponse.json({ error: 'NOT_CONFIGURED' }, { status: 404 });
    }

    let settled: Awaited<ReturnType<typeof settlePayPalOrder>>;
    try {
      settled = await settlePayPalOrder(ctx, orderId);
    } catch (error) {
      // Una orden que PayPal no conoce para esta cuenta: nada que verificar.
      if (error instanceof PayPalError && error.status === 404) {
        logger.warn('PayPal webhook for an order PayPal does not know', {
          operation: 'payment_webhook',
          orderId,
        });
        return new NextResponse(null, { status: 200 });
      }
      throw error;
    }
    if (!settled) {
      logger.warn('PayPal webhook for an order without a purchase', {
        operation: 'payment_webhook',
        orderId,
      });
      return new NextResponse(null, { status: 200 });
    }
    return {
      ticketGroupId: settled.ticketGroupId,
      status: settled.outcome === 'paid' ? 'PAID' : 'IGNORE',
    };
  },
};
