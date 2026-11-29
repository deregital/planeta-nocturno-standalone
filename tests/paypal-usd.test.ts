// Pasaje de pesos a dólares para PayPal: redondea para arriba al centavo y
// en centavos enteros (sin errores de flotante), y la cotización se valida.
//   npm run test:paypal-usd
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { arsToUsd, formatUsd, usdForPayPal } from '@/lib/payments/paypal-usd';
import { paypalUsdRateSchema } from '@/server/schemas/payment-settings';

test('divide por la cotización', () => {
  assert.equal(arsToUsd(12_000, 1200), 10);
  assert.equal(arsToUsd(1500, 1200), 1.25);
});

test('redondea para arriba al centavo: nunca cobra de menos', () => {
  // 10000 / 1234.5 = 8.10044...
  assert.equal(arsToUsd(10_000, 1234.5), 8.11);
  // 1 peso con el dólar a 1200 son 0.083 centavos: se cobra 1 centavo.
  assert.equal(arsToUsd(1, 1200), 0.01);
});

test('no se corre un centavo por el flotante', () => {
  // 0.1 * 3 en flotante es 0.30000000000000004.
  assert.equal(arsToUsd(360.3, 1201), 0.3);
  assert.equal(arsToUsd(1001.1, 1001.1), 1);
});

test('rechaza una cotización inválida', () => {
  assert.throws(() => arsToUsd(1000, 0));
  assert.throws(() => arsToUsd(1000, -5));
});

test('el monto va como lo pide PayPal y como lo lee el comprador', () => {
  assert.equal(usdForPayPal(8.1), '8.10');
  assert.equal(usdForPayPal(10), '10.00');
  assert.match(formatUsd(8.1), /^US\$\s?8,10$/);
});

test('la cotización acepta hasta dos decimales y tiene que ser positiva', () => {
  assert.equal(paypalUsdRateSchema.parse('1200.10'), 1200.1);
  assert.equal(paypalUsdRateSchema.parse(1234.56), 1234.56);
  assert.equal(paypalUsdRateSchema.safeParse('1200.123').success, false);
  assert.equal(paypalUsdRateSchema.safeParse('0').success, false);
  assert.equal(paypalUsdRateSchema.safeParse('abc').success, false);
});
