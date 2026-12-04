import type { PaymentContext } from '@/server/payments/types';

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import { paypalSettings } from '@/drizzle/schema';
import { logger } from '@/server/observability/logger';
import {
  deletePayPalWebhook,
  isPayPalSandboxEnabled,
  type PayPalCredentials,
  PayPalError,
  registerPayPalWebhook,
  verifyPayPalCredentials,
} from '@/server/payments/paypal/client';
import { decryptString, encryptString } from '@/server/utils/utils';

const ROW_ID = 1;

export type PayPalSettingsState = {
  credentials: PayPalCredentials | null;
  /** Pesos por dólar; null si todavía no se cargó. */
  usdRate: number | null;
  usdRateUpdatedAt: string | null;
  webhookId: string | null;
};

/** La URL a la que PayPal manda sus avisos para esta plataforma. */
export function payPalWebhookUrl(ctx: PaymentContext) {
  return `${ctx.instance.publicUrl}/api/payments/paypal`;
}

export async function getPayPalSettings(db: Db): Promise<PayPalSettingsState> {
  const row = await db.query.paypalSettings.findFirst({
    where: eq(paypalSettings.id, ROW_ID),
  });
  const rate = row?.usdRate ? Number(row.usdRate) : null;
  // Unas de sandbox guardadas antes no cobran donde el sandbox está apagado.
  const usable =
    row?.clientId &&
    row.clientSecret &&
    (!row.sandbox || isPayPalSandboxEnabled());
  return {
    credentials:
      row && usable
        ? {
            clientId: row.clientId!,
            clientSecret: decryptString(row.clientSecret!),
            sandbox: row.sandbox,
          }
        : null,
    usdRate: rate && rate > 0 ? rate : null,
    usdRateUpdatedAt: row?.usdRateUpdatedAt ?? null,
    webhookId: row?.webhookId ?? null,
  };
}

/** Tiene credenciales y cotización: puede cobrar. */
export async function isPayPalReady(db: Db) {
  const settings = await getPayPalSettings(db);
  return settings.credentials !== null && settings.usdRate !== null;
}

/**
 * Guarda las credenciales después de probarlas con PayPal y registra el
 * aviso. Sin el aviso igual cobra (al volver el comprador), así que si no se
 * pudo registrar se guarda igual y se devuelve `webhook: false`.
 */
export async function savePayPalCredentials(
  ctx: PaymentContext,
  input: { clientId: string; clientSecret: string | null; sandbox: boolean },
) {
  if (input.sandbox && !isPayPalSandboxEnabled()) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'Acá sólo se aceptan credenciales de producción (pestaña Live en PayPal)',
    });
  }
  const current = await getPayPalSettings(ctx.db);
  // El secreto no vuelve al navegador: vacío es "dejar el que estaba", si es
  // de la misma app.
  const clientSecret =
    input.clientSecret ??
    (current.credentials?.clientId === input.clientId &&
    current.credentials.sandbox === input.sandbox
      ? current.credentials.clientSecret
      : null);
  if (!clientSecret) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Falta el secret de la app de PayPal',
    });
  }
  const credentials: PayPalCredentials = {
    clientId: input.clientId,
    clientSecret,
    sandbox: input.sandbox,
  };

  try {
    await verifyPayPalCredentials(credentials);
  } catch (error) {
    if (error instanceof PayPalError && error.status < 500) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: input.sandbox
          ? 'PayPal no aceptó las credenciales. Revisá que sean de sandbox.'
          : 'PayPal no aceptó las credenciales. Revisá que sean de producción (Live).',
      });
    }
    throw error;
  }

  let webhookId: string | null = null;
  try {
    webhookId = await registerPayPalWebhook(credentials, payPalWebhookUrl(ctx));
  } catch (error) {
    // En desarrollo (localhost) PayPal no acepta la URL.
    logger.warn('PayPal webhook registration failed', {
      operation: 'paypal_settings',
      error,
    });
  }

  const now = new Date().toISOString();
  const values = {
    clientId: credentials.clientId,
    clientSecret: encryptString(credentials.clientSecret),
    sandbox: credentials.sandbox,
    webhookId,
    updatedAt: now,
  };
  await ctx.db
    .insert(paypalSettings)
    .values({ id: ROW_ID, ...values })
    .onConflictDoUpdate({ target: paypalSettings.id, set: values });

  return { webhook: webhookId !== null };
}

export async function setPayPalUsdRate(db: Db, usdRate: number) {
  const now = new Date().toISOString();
  const values = {
    usdRate: usdRate.toFixed(2),
    usdRateUpdatedAt: now,
    updatedAt: now,
  };
  await db
    .insert(paypalSettings)
    .values({ id: ROW_ID, ...values })
    .onConflictDoUpdate({ target: paypalSettings.id, set: values });
}

/** Borra las credenciales (la cotización queda, por si se vuelve a conectar). */
export async function clearPayPalCredentials(ctx: PaymentContext) {
  const current = await getPayPalSettings(ctx.db);
  if (current.credentials && current.webhookId) {
    await deletePayPalWebhook(current.credentials, current.webhookId).catch(
      (error) =>
        logger.warn('PayPal webhook removal failed', {
          operation: 'paypal_settings',
          error,
        }),
    );
  }
  await ctx.db
    .update(paypalSettings)
    .set({
      clientId: null,
      clientSecret: null,
      webhookId: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(paypalSettings.id, ROW_ID));
}
