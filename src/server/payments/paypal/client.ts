import { z } from 'zod';

/** Credenciales de la app de PayPal de una plataforma (REST API). */
export type PayPalCredentials = {
  clientId: string;
  clientSecret: string;
  sandbox: boolean;
};

export class PayPalError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** `details[0].issue` de PayPal (p. ej. ORDER_ALREADY_CAPTURED). */
    readonly issue: string | null = null,
  ) {
    super(message);
    this.name = 'PayPalError';
  }
}

/**
 * Credenciales de prueba (sandbox) sólo con PAYPAL_SANDBOX_ENABLED=true
 * (testing y desarrollo). En producción, sin la variable, sólo se aceptan
 * credenciales Live: con unas de sandbox los compradores "pagarían" con plata
 * ficticia y recibirían tickets reales.
 */
export function isPayPalSandboxEnabled() {
  return process.env.PAYPAL_SANDBOX_ENABLED?.trim() === 'true';
}

/**
 * La API según el modo de la cuenta. PAYPAL_API_URL la reemplaza siempre (el
 * entorno de prueba apunta al simulador).
 */
export function payPalApiUrl(sandbox: boolean) {
  const override = process.env.PAYPAL_API_URL?.trim();
  if (override) return override.replace(/\/+$/, '');
  return sandbox
    ? 'https://api-m.sandbox.paypal.com'
    : 'https://api-m.paypal.com';
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

const errorBodySchema = z
  .object({
    message: z.string().optional(),
    error_description: z.string().optional(),
    details: z
      .array(
        z.object({
          issue: z.string().optional(),
          description: z.string().optional(),
        }),
      )
      .optional(),
  })
  .passthrough();

function toError(body: unknown, status: number, fallback: string) {
  const parsed = errorBodySchema.safeParse(body);
  if (!parsed.success) return new PayPalError(fallback, status);
  const detail = parsed.data.details?.[0];
  return new PayPalError(
    detail?.description ??
      parsed.data.error_description ??
      parsed.data.message ??
      fallback,
    status,
    detail?.issue ?? null,
  );
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number(),
});

/** Token por credencial, hasta un minuto antes de que venza. */
const tokens = new Map<string, { token: string; expiresAt: number }>();

const tokenKey = (credentials: PayPalCredentials) =>
  `${credentials.sandbox ? 'sandbox' : 'live'}:${credentials.clientId}:${credentials.clientSecret}`;

async function getAccessToken(credentials: PayPalCredentials) {
  const key = tokenKey(credentials);
  const cached = tokens.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const basic = Buffer.from(
    `${credentials.clientId}:${credentials.clientSecret}`,
  ).toString('base64');
  const response = await fetch(
    `${payPalApiUrl(credentials.sandbox)}/v1/oauth2/token`,
    {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(10_000),
    },
  );
  const body = await readJson(response);
  if (!response.ok) {
    throw toError(
      body,
      response.status,
      `PayPal rechazó las credenciales (${response.status})`,
    );
  }
  const { access_token, expires_in } = tokenSchema.parse(body);
  tokens.set(key, {
    token: access_token,
    expiresAt: Date.now() + Math.max(0, expires_in - 60) * 1000,
  });
  return access_token;
}

async function payPalFetch(
  credentials: PayPalCredentials,
  path: string,
  init: { method: string; body?: unknown; requestId?: string },
) {
  const token = await getAccessToken(credentials);
  const response = await fetch(`${payPalApiUrl(credentials.sandbox)}${path}`, {
    method: init.method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      prefer: 'return=representation',
      // Mismo id, misma respuesta: un reintento no crea ni cobra dos veces.
      ...(init.requestId ? { 'paypal-request-id': init.requestId } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401) tokens.delete(tokenKey(credentials));
  const body = await readJson(response);
  if (!response.ok) {
    throw toError(
      body,
      response.status,
      `PayPal respondió ${response.status} en ${path}`,
    );
  }
  return body;
}

/** Prueba las credenciales pidiendo un token. */
export async function verifyPayPalCredentials(credentials: PayPalCredentials) {
  tokens.delete(tokenKey(credentials));
  await getAccessToken(credentials);
}

const amountSchema = z.object({
  currency_code: z.string(),
  value: z.string(),
});

const captureSchema = z.object({
  id: z.string(),
  /** COMPLETED, PENDING (en revisión), DECLINED, REFUNDED, ... */
  status: z.string(),
  amount: amountSchema.optional(),
});

export const payPalOrderSchema = z.object({
  id: z.string().min(1),
  /** CREATED, SAVED, APPROVED, VOIDED, COMPLETED, PAYER_ACTION_REQUIRED */
  status: z.string(),
  links: z
    .array(z.object({ href: z.string(), rel: z.string() }))
    .optional()
    .default([]),
  purchase_units: z
    .array(
      z.object({
        reference_id: z.string().optional(),
        custom_id: z.string().optional(),
        amount: amountSchema.optional(),
        payments: z
          .object({ captures: z.array(captureSchema).optional() })
          .optional(),
      }),
    )
    .optional()
    .default([]),
});
export type PayPalOrder = z.infer<typeof payPalOrderSchema>;

/** El cobro de la orden, si ya se hizo (el último que hizo PayPal). */
export function payPalCapture(order: PayPalOrder) {
  const captures = order.purchase_units[0]?.payments?.captures ?? [];
  return captures.at(-1) ?? null;
}

/** Link al que va el comprador para aprobar el pago. */
export function payPalApproveUrl(order: PayPalOrder) {
  return (
    order.links.find((link) => link.rel === 'payer-action')?.href ??
    order.links.find((link) => link.rel === 'approve')?.href ??
    null
  );
}

export async function createPayPalOrder(
  credentials: PayPalCredentials,
  input: {
    ticketGroupId: string;
    /** "25.40" */
    usd: string;
    description: string;
    brandName: string;
    returnUrl: string;
    cancelUrl: string;
    requestId: string;
  },
) {
  const body = await payPalFetch(credentials, '/v2/checkout/orders', {
    method: 'POST',
    requestId: input.requestId,
    body: {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.ticketGroupId,
          custom_id: input.ticketGroupId,
          description: input.description.slice(0, 127),
          amount: { currency_code: 'USD', value: input.usd },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: input.brandName.slice(0, 127),
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            return_url: input.returnUrl,
            cancel_url: input.cancelUrl,
          },
        },
      },
    },
  });
  return payPalOrderSchema.parse(body);
}

export async function getPayPalOrder(
  credentials: PayPalCredentials,
  orderId: string,
) {
  const body = await payPalFetch(
    credentials,
    `/v2/checkout/orders/${encodeURIComponent(orderId)}`,
    { method: 'GET' },
  );
  return payPalOrderSchema.parse(body);
}

/**
 * Cobra una orden aprobada. El id del pedido es fijo por orden: la vuelta del
 * comprador y el aviso de PayPal pueden llegar juntos y se cobra una vez.
 */
export async function capturePayPalOrder(
  credentials: PayPalCredentials,
  orderId: string,
) {
  const body = await payPalFetch(
    credentials,
    `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
    { method: 'POST', body: {}, requestId: `capture-${orderId}` },
  );
  return payPalOrderSchema.parse(body);
}

/** Los avisos que escuchamos: la aprobación (para cobrar) y el cobro. */
export const PAYPAL_WEBHOOK_EVENTS = [
  'CHECKOUT.ORDER.APPROVED',
  'PAYMENT.CAPTURE.COMPLETED',
] as const;

const webhookSchema = z.object({ id: z.string(), url: z.string() });

/**
 * Registra (o encuentra, si ya estaba) el aviso de PayPal a `url`. Devuelve
 * su id.
 */
export async function registerPayPalWebhook(
  credentials: PayPalCredentials,
  url: string,
) {
  try {
    const body = await payPalFetch(credentials, '/v1/notifications/webhooks', {
      method: 'POST',
      body: {
        url,
        event_types: PAYPAL_WEBHOOK_EVENTS.map((name) => ({ name })),
      },
    });
    return webhookSchema.parse(body).id;
  } catch (error) {
    if (
      !(error instanceof PayPalError) ||
      error.issue !== 'WEBHOOK_URL_ALREADY_EXISTS'
    ) {
      throw error;
    }
    const body = await payPalFetch(credentials, '/v1/notifications/webhooks', {
      method: 'GET',
    });
    const existing = z
      .object({ webhooks: z.array(webhookSchema) })
      .parse(body)
      .webhooks.find((webhook) => webhook.url === url);
    if (!existing) throw error;
    return existing.id;
  }
}

export async function deletePayPalWebhook(
  credentials: PayPalCredentials,
  webhookId: string,
) {
  await payPalFetch(
    credentials,
    `/v1/notifications/webhooks/${encodeURIComponent(webhookId)}`,
    { method: 'DELETE' },
  );
}
