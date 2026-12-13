// Los mails de la plataforma (pagos, arrepentimiento, cuenta, avisos): que cada uno
// lleve lo que importa, que Talo y transferencia digan cosas distintas, y que el
// texto que carga la gente no se interprete como HTML.
//   npm run test:platform-emails
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as built from '@/server/emails/messages';

// React separa los textos con <!-- --> en el HTML: no se ven, pero cortan las búsquedas.
const clean = <T extends { html: string }>(mail: T): T => ({
  ...mail,
  html: mail.html.replace(/<!-- -->/g, ''),
});
const messages = Object.fromEntries(
  Object.entries(built).map(([name, fn]) => [
    name,
    typeof fn === 'function' && name.startsWith('generate')
      ? async (...args: unknown[]) =>
          clean(
            await (fn as (...a: unknown[]) => Promise<{ html: string }>)(
              ...args,
            ),
          )
      : fn,
  ]),
) as typeof built;

const instance = {
  name: 'Planeta Nocturno',
  publicUrl: 'https://planeta.example.com',
  contactEmail: 'hola@planeta.example.com',
  faviconUrl: null,
  hue: 200,
  saturation: 100,
};

const payment = {
  eventName: 'Noche de Verano',
  totalAmount: '$ 24.000',
};

test('Talo: alias grande, aviso de monto exacto y sin comprobante', async () => {
  const { html, text } = await messages.generateTaloPaymentEmail(instance, {
    ...payment,
    cvu: '0000003100012345678901',
    alias: 'noche.verano.pago',
    expiresAt: '22:15',
    paymentPageUrl: 'https://planeta.example.com/tickets/abc',
  });
  assert.ok(html.indexOf('noche.verano.pago') < html.indexOf('CVU: 0000'));
  assert.match(html, /Transferí el monto exacto/);
  assert.match(html, /22:15 hs/);
  assert.match(html, /No hace falta mandar comprobante/);
  assert.match(html, /href="https:\/\/planeta\.example\.com\/tickets\/abc"/);
  assert.doesNotMatch(html, /entradas/);
  assert.match(text, /noche\.verano\.pago/);
});

test('Talo sin alias: el CVU va grande', async () => {
  const { html } = await messages.generateTaloPaymentEmail(instance, {
    ...payment,
    cvu: '0000003100012345678901',
    alias: null,
    expiresAt: null,
    paymentPageUrl: 'https://planeta.example.com/tickets/abc',
  });
  assert.match(html, />CVU</);
  assert.doesNotMatch(html, /CVU: /);
  assert.doesNotMatch(html, /sirven hasta/);
});

test('transferencia manual: comprobante al contacto y libera el organizador', async () => {
  const { html } = await messages.generateTransferPaymentEmail(instance, {
    ...payment,
    transferAlias: 'productora.mp',
    buyerName: 'Martina López',
  });
  assert.match(html, /productora\.mp/);
  assert.match(html, /mailto:hola@planeta\.example\.com/);
  assert.match(html, /Martina López/);
  assert.match(html, /Puede tardar unas horas/);
  assert.match(html, /Enviar comprobante/);
  // Lo propio de Talo no va acá.
  assert.doesNotMatch(html, /monto exacto/);
  assert.doesNotMatch(html, /No hace falta mandar comprobante/);
});

test('transferencia sin contacto: sin botón ni link a un mail vacío', async () => {
  const { html } = await messages.generateTransferPaymentEmail(
    { ...instance, contactEmail: null },
    { ...payment, transferAlias: 'productora.mp', buyerName: '' },
  );
  assert.doesNotMatch(html, /mailto:/);
  assert.doesNotMatch(html, /Enviar comprobante/);
  assert.doesNotMatch(html, /otro nombre/);
  assert.match(html, /a los organizadores del evento/);
});

test('bienvenida: usuario, contraseña y link al panel', async () => {
  const { html } = await messages.generateWelcomeEmail(
    instance,
    'martina',
    'k7Pq-29xa',
  );
  assert.match(html, /martina/);
  assert.match(html, /k7Pq-29xa/);
  assert.match(html, /href="https:\/\/planeta\.example\.com\/admin"/);
});

test('arrepentimiento: número de trámite, monto y cuenta', async () => {
  const { html } = await messages.generateWithdrawalReceiptEmail(instance, {
    number: 'ARR-000123',
    eventName: 'Noche de Verano',
    ticketCount: 2,
    amount: '$ 24.000',
    serviceFeeAmount: '$ 2.000',
    refundAccount: 'martina.banco',
  });
  assert.match(html, /ARR-000123/);
  assert.match(html, /incluye \$ 2\.000 de cargo por servicio/);
  assert.match(html, /martina\.banco/);
});

test('aviso a organizadores: etiqueta y datos del pago', async () => {
  const { html } = await messages.generatePaymentIssueEmail(instance, {
    kind: 'OVERPAID',
    eventName: 'Noche de Verano',
    buyer: 'Martina López (martina@example.com)',
    expected: '$ 24.000',
    received: '$ 30.000',
    purchasesUrl: 'https://planeta.example.com/admin/event/noche#purchases',
  });
  assert.match(html, /Organizadores/);
  assert.match(html, /Un comprador transfirió de más/);
  assert.match(html, /\$ 30\.000/);
  assert.match(html, /Ver las compras del evento/);
});

test('aviso de venta: tickets por tipo, total y comprador', async () => {
  const { html } = await messages.generateSaleNotificationEmail(instance, {
    eventName: 'Noche de Verano',
    ticketLines: ['2 × General', '1 × VIP'],
    total: '$ 41.000',
    buyerName: 'Martina López',
    salesUrl: 'https://planeta.example.com/admin/event/noche#purchases',
  });
  assert.match(html, /2 × General/);
  assert.match(html, /1 × VIP/);
  assert.match(html, /\$ 41\.000/);
  assert.match(html, /Martina López/);
});

test('Mercado Pago: confirmación con aviso de seguridad', async () => {
  const { html } = await messages.generateMercadoPagoUnlinkRequestEmail(
    instance,
    'https://planeta.example.com/mp/unlink?token=x',
    30,
    'productora.mp',
  );
  assert.match(html, /Seguridad/);
  assert.match(html, /productora\.mp/);
  assert.match(html, /30 minutos/);
  assert.match(html, /¿No lo pediste\?/);
});

test('el texto que carga la gente no se interpreta como HTML', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const mails = await Promise.all([
    messages.generateTransferPaymentEmail(instance, {
      ...payment,
      eventName: evil,
      transferAlias: 'a',
      buyerName: evil,
    }),
    messages.generateWithdrawalNoticeEmail(instance, {
      number: 'ARR-1',
      eventName: evil,
      buyerName: evil,
      buyerMail: evil,
      buyerDni: evil,
      ticketCount: 1,
      amount: '$ 1',
      paymentMethod: 'Talo',
      refundAccount: evil,
    }),
    messages.generatePaymentIssueEmail(instance, {
      kind: 'LATE',
      eventName: evil,
      buyer: evil,
      expected: null,
      received: null,
      purchasesUrl: null,
    }),
  ]);
  for (const { html } of mails) assert.doesNotMatch(html, /<img src=x/);
});
