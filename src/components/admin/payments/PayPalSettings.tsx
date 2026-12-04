'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { PAYMENT_BRANDS } from '@/components/payments/payment-brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { arsToUsd, formatUsd } from '@/lib/payments/paypal-usd';
import { cn, formatCurrency } from '@/lib/utils';
import {
  paypalCredentialsSchema,
  paypalUsdRateSchema,
} from '@/server/schemas/payment-settings';
import { trpc } from '@/server/trpc/client';

/** Precio de ejemplo para mostrar cómo queda la cotización. */
const SAMPLE_ARS = 10_000;

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-AR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

/** Credenciales de la app de PayPal y cotización del dólar, en Medios de pago. */
export function PayPalSettings() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.payments.paypalSettings.useQuery();

  const refresh = async () => {
    await Promise.all([
      utils.payments.paypalSettings.invalidate(),
      utils.payments.methods.invalidate(),
    ]);
    router.refresh();
  };

  if (isLoading || !data) return null;

  return (
    <div className='flex min-w-0 flex-col gap-6'>
      <CredentialsForm saved={data} onSaved={refresh} />
      <RateForm saved={data} onSaved={refresh} />
    </div>
  );
}

type Saved = {
  clientId: string | null;
  sandbox: boolean;
  sandboxEnabled: boolean;
  webhook: boolean;
  usdRate: number | null;
  usdRateUpdatedAt: string | null;
};

function CredentialsForm({
  saved,
  onSaved,
}: {
  saved: Saved;
  onSaved: () => Promise<void>;
}) {
  const [clientId, setClientId] = useState(saved.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [sandboxChoice, setSandbox] = useState(saved.sandbox);
  // Sin sandbox habilitado (producción) siempre son credenciales Live.
  const sandbox = saved.sandboxEnabled && sandboxChoice;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setClientId(saved.clientId ?? '');
    setSandbox(saved.sandbox);
  }, [saved.clientId, saved.sandbox]);

  const connected = saved.clientId !== null;
  // El secret no vuelve del servidor: vacío deja el guardado, si es la misma app.
  const keepsSecret =
    connected &&
    clientId.trim() === saved.clientId &&
    sandbox === saved.sandbox;

  const save = trpc.payments.savePayPalCredentials.useMutation({
    onSuccess: async ({ webhook }) => {
      setClientSecret('');
      if (webhook) {
        toast.success('PayPal conectado');
      } else {
        toast.warning(
          'PayPal conectado, pero no pudimos registrar el aviso de pagos. Los pagos se confirman cuando el comprador vuelve de PayPal.',
        );
      }
      await onSaved();
    },
    onError: (mutationError) => setError(mutationError.message),
  });

  return (
    <form
      className='flex min-w-0 flex-col gap-3'
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = paypalCredentialsSchema.safeParse({
          clientId,
          clientSecret: clientSecret.trim() || (keepsSecret ? null : ''),
          sandbox,
        });
        if (!parsed.success) {
          setError(parsed.error.issues[0].message);
          return;
        }
        setError(null);
        save.mutate(parsed.data);
      }}
    >
      <div className='space-y-1'>
        <h3 className='font-semibold'>Cuenta de PayPal</h3>
        <p className='text-sm text-muted-foreground'>
          En{' '}
          <a
            href={`https://developer.paypal.com/dashboard/applications/${sandbox ? 'sandbox' : 'live'}`}
            target='_blank'
            rel='noopener noreferrer'
            className='font-medium text-accent underline'
          >
            developer.paypal.com
          </a>
          , entrá a <b>Apps &amp; Credentials</b>, tocá la pestaña{' '}
          <b>{sandbox ? 'Sandbox' : 'Live'}</b> y creá la app con{' '}
          <b>Create App</b>. Después copiá acá el Client ID y el Secret.
        </p>
      </div>

      {/* Sólo en testing y desarrollo: en producción, credenciales Live. */}
      {saved.sandboxEnabled && (
        <div className='flex items-center gap-2'>
          <Switch
            id='paypal-sandbox'
            checked={sandbox}
            onCheckedChange={setSandbox}
          />
          <Label htmlFor='paypal-sandbox' className='text-sm'>
            Credenciales de prueba (sandbox)
          </Label>
        </div>
      )}

      <div className='flex flex-col gap-1.5'>
        <Label htmlFor='paypal-client-id'>Client ID</Label>
        <Input
          id='paypal-client-id'
          value={clientId}
          autoComplete='off'
          spellCheck={false}
          onChange={(event) => {
            setClientId(event.target.value);
            setError(null);
          }}
        />
      </div>
      <div className='flex flex-col gap-1.5'>
        <Label htmlFor='paypal-client-secret'>Secret</Label>
        <Input
          id='paypal-client-secret'
          type='password'
          value={clientSecret}
          autoComplete='off'
          placeholder={
            keepsSecret ? 'Guardado (dejalo vacío para no cambiarlo)' : ''
          }
          onChange={(event) => {
            setClientSecret(event.target.value);
            setError(null);
          }}
        />
      </div>

      {connected && !saved.webhook && (
        <p className='text-sm text-amber-900'>
          PayPal no tiene registrado el aviso de pagos: si un comprador cierra
          PayPal sin volver, el pago no se confirma solo. Guardá de nuevo para
          reintentarlo.
        </p>
      )}
      {error && (
        <p role='alert' className='text-sm font-medium text-red-500'>
          {error}
        </p>
      )}

      <Button
        type='submit'
        className={cn('w-full sm:w-fit', PAYMENT_BRANDS.PAYPAL.button)}
        loading={save.isPending}
      >
        {save.isPending
          ? 'Verificando...'
          : connected
            ? 'Guardar credenciales'
            : 'Conectar PayPal'}
      </Button>
    </form>
  );
}

function RateForm({
  saved,
  onSaved,
}: {
  saved: Saved;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState(saved.usdRate?.toString() ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(saved.usdRate?.toString() ?? '');
  }, [saved.usdRate]);

  const parsed = paypalUsdRateSchema.safeParse(value.replace(',', '.'));
  const preview = parsed.success ? arsToUsd(SAMPLE_ARS, parsed.data) : null;
  const shownError =
    error ??
    (value.trim() && !parsed.success ? parsed.error.issues[0].message : null);

  const save = trpc.payments.setPayPalUsdRate.useMutation({
    onSuccess: async () => {
      toast.success('Cotización actualizada');
      await onSaved();
    },
    onError: (mutationError) => setError(mutationError.message),
  });

  return (
    <form
      className='flex min-w-0 flex-col gap-3'
      onSubmit={(event) => {
        event.preventDefault();
        if (!parsed.success) {
          setError(parsed.error.issues[0].message);
          return;
        }
        setError(null);
        save.mutate({ usdRate: parsed.data });
      }}
    >
      <div className='space-y-1'>
        <h3 className='font-semibold'>Cotización del dólar</h3>
        <p className='text-sm text-muted-foreground'>
          PayPal no cobra en pesos: el total se pasa a dólares con este valor.
          Actualizalo cuando cambie el dólar y sumale lo que quieras cubrir de
          comisiones.
        </p>
      </div>

      <div className='flex flex-col gap-1.5'>
        <Label htmlFor='paypal-usd-rate'>Pesos por dólar</Label>
        <Input
          id='paypal-usd-rate'
          inputMode='decimal'
          value={value}
          aria-invalid={Boolean(shownError)}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <p className='text-xs text-muted-foreground'>
          {preview !== null
            ? `Un ticket de ${formatCurrency(SAMPLE_ARS)} se cobra ${formatUsd(preview)}.`
            : 'Sin cotización, PayPal no se ofrece a los compradores.'}
          {saved.usdRateUpdatedAt &&
            ` Última actualización: ${formatDate(saved.usdRateUpdatedAt)}.`}
        </p>
      </div>

      {shownError && (
        <p role='alert' className='text-sm font-medium text-red-500'>
          {shownError}
        </p>
      )}

      <Button
        type='submit'
        className={cn('w-full sm:w-fit', PAYMENT_BRANDS.PAYPAL.button)}
        disabled={!parsed.success || parsed.data === saved.usdRate}
        loading={save.isPending}
      >
        {save.isPending ? 'Guardando...' : 'Guardar cotización'}
      </Button>
    </form>
  );
}
