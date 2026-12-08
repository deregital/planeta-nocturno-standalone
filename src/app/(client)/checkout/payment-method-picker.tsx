'use client';

import { useState } from 'react';

import {
  PAYMENT_BRANDS,
  PaymentMethodIcon,
} from '@/components/payments/payment-brand';
import { arsToUsd, formatUsd } from '@/lib/payments/paypal-usd';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';

export type CheckoutPaymentOption =
  RouterOutputs['payments']['checkoutOptions'][number];

/**
 * Cuánto se cobra en dólares un medio que no cobra en pesos (PayPal). null si
 * cobra en pesos.
 */
export function UsdAmountNote({
  option,
  totalPrice,
}: {
  option: CheckoutPaymentOption | undefined;
  totalPrice: number;
}) {
  if (!option?.usdRate || totalPrice <= 0) return null;
  return (
    <p className='mt-2 text-sm break-words text-muted-foreground'>
      Con {option.label} pagás{' '}
      <span className='font-semibold text-foreground'>
        {formatUsd(arsToUsd(totalPrice, option.usdRate))}
      </span>{' '}
      (en dólares).
    </p>
  );
}

/**
 * Elección del medio de pago: el ícono primero y el nombre abajo, con el
 * color de cada medio al elegirlo. Se muestra sólo con dos o más medios.
 */
export function PaymentMethodPicker({
  options,
  defaultValue,
  totalPrice,
}: {
  options: CheckoutPaymentOption[];
  defaultValue?: string;
  totalPrice: number;
}) {
  const initial =
    options.find((option) => option.method === defaultValue)?.method ??
    options[0]?.method;
  const [selected, setSelected] = useState(initial);

  return (
    <fieldset
      className='mt-8 flex min-w-0 flex-col'
      onChange={(event) => {
        const target = event.target;
        if (
          target instanceof HTMLInputElement &&
          target.name === 'paymentMethod'
        ) {
          setSelected(target.value as typeof initial);
        }
      }}
    >
      <legend className='mb-3 text-lg font-semibold'>
        ¿Cómo querés pagar?
      </legend>
      <div
        className={cn(
          'grid gap-2',
          options.length >= 3 ? 'grid-cols-3' : 'grid-cols-2',
        )}
      >
        {options.map((option) => (
          <label
            key={option.method}
            className={cn(
              'flex min-w-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-stroke bg-white px-2 py-3 text-center',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
              PAYMENT_BRANDS[option.method].selected,
            )}
          >
            <input
              type='radio'
              name='paymentMethod'
              value={option.method}
              defaultChecked={option.method === initial}
              className='sr-only'
            />
            <PaymentMethodIcon method={option.method} className='size-10' />
            <span className='text-xs leading-tight font-medium break-words sm:text-sm'>
              {option.label}
            </span>
          </label>
        ))}
      </div>
      <UsdAmountNote
        option={options.find((option) => option.method === selected)}
        totalPrice={totalPrice}
      />
    </fieldset>
  );
}
