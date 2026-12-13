// Mail de tickets: datos del evento, QR en línea hasta 4 tickets, texto plano y
// tamaño por debajo del recorte de Gmail.
//   npm run test:tickets-email
import type { TicketsMail } from '@/server/emails/tickets-email';

import assert from 'node:assert/strict';
import { test } from 'node:test';


// El QR cifra el id del ticket: va antes de importar el módulo.
process.env.BARCODE_SECRET ??= 'test-secret-for-ticket-qr';

const load = () => import('@/server/emails/tickets-email');
const MAX_QRS_IN_EMAIL = 4;

const instance = {
  name: 'Planeta Nocturno',
  publicUrl: 'https://planeta.example.com',
  contactEmail: 'hola@planeta.example.com',
  faviconUrl: 'https://cdn.example.com/logo.png',
  hue: 200,
  saturation: 100,
};

function mail(count: number): TicketsMail {
  return {
    recipientName: 'Martina López',
    event: {
      name: 'Noche de Verano',
      // 20/12 a las 23:30 en Buenos Aires.
      startsAt: '2026-12-21T02:30:00.000Z',
      location: {
        name: 'Club Central',
        address: 'Av. Siempreviva 742',
        googleMapsUrl: 'https://maps.google.com/?q=club',
      },
    },
    tickets: Array.from({ length: count }, (_, i) => ({
      id: `ticket-${i + 1}`,
      typeName: i === 0 ? 'VIP' : 'General',
    })),
  };
}

test('muestra los datos del evento y un QR por ticket', async () => {
  const { buildTicketsEmail } = await load();
  const { html, text, images } = await buildTicketsEmail(instance, mail(2));

  assert.match(html, /¡Hola Martina, llegaron tus tickets!/);
  assert.match(html, /Domingo 20 de diciembre/);
  assert.match(html, /23:30 hs/);
  assert.match(html, /Club Central, Av\. Siempreviva 742/);
  assert.match(html, /1 × VIP/);
  assert.match(html, /1 × General/);
  assert.match(html, /Ticket 2 de 2 · General/);
  assert.match(html, /href="https:\/\/maps\.google\.com\/\?q=club"/);
  assert.match(html, /hola@planeta\.example\.com/);

  assert.equal(images.length, 2);
  for (const image of images) {
    assert.match(html, new RegExp(`src="cid:${image.inlineContentId}"`));
    // PNG
    assert.deepEqual(
      [...image.content.subarray(0, 4)],
      [0x89, 0x50, 0x4e, 0x47],
    );
  }

  assert.match(text, /Noche de Verano/);
  assert.doesNotMatch(text, /<table/);
});

test('con más de 4 tickets los QR quedan sólo en el PDF', async () => {
  const { buildTicketsEmail, MAX_QRS_IN_EMAIL: max } = await load();
  assert.equal(max, MAX_QRS_IN_EMAIL);
  const { html, images } = await buildTicketsEmail(
    instance,
    mail(MAX_QRS_IN_EMAIL + 1),
  );
  assert.equal(images.length, 0);
  assert.doesNotMatch(html, /cid:/);
  assert.match(html, /Tus 5 tickets van/);
});

test('un solo ticket habla en singular', async () => {
  const { buildTicketsEmail } = await load();
  const { html } = await buildTicketsEmail(instance, mail(1));
  assert.match(html, /¡Hola Martina, llegó tu ticket!/);
  assert.match(html, /Tu ticket también va adjunto/);
});

test('el texto que cargó el comprador no se interpreta como HTML', async () => {
  const { buildTicketsEmail } = await load();
  const data = mail(1);
  data.recipientName = '<img src=x onerror=alert(1)>';
  data.event.name = 'Fiesta <b>VIP</b>';
  const { html } = await buildTicketsEmail(instance, data);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>VIP<\/b>/);
});

test('sin lugar ni contacto, no quedan filas ni botones vacíos', async () => {
  const { buildTicketsEmail } = await load();
  const data = mail(1);
  data.event.location = null;
  const { html } = await buildTicketsEmail(
    { ...instance, contactEmail: null },
    data,
  );
  assert.doesNotMatch(html, />Lugar</);
  assert.doesNotMatch(html, /Cómo llegar/);
  assert.doesNotMatch(html, /Dudas o consultas/);
});

test('queda por debajo del recorte de Gmail (102 KB)', async () => {
  const { buildTicketsEmail } = await load();
  const { html } = await buildTicketsEmail(instance, mail(MAX_QRS_IN_EMAIL));
  assert.ok(
    Buffer.byteLength(html) < 100_000,
    `${Buffer.byteLength(html)} bytes`,
  );
});

test('el logo sólo va si un cliente de correo lo puede mostrar', async () => {
  const { emailTheme } = await import('@/server/emails/theme');
  assert.equal(
    emailTheme(instance).logoUrl,
    'https://cdn.example.com/logo.png',
  );
  assert.equal(
    emailTheme({ ...instance, faviconUrl: '/favicon.ico' }).logoUrl,
    null,
  );
  assert.equal(
    emailTheme({ ...instance, faviconUrl: '/brand/logo.png' }).logoUrl,
    'https://planeta.example.com/brand/logo.png',
  );
  assert.equal(emailTheme({ ...instance, faviconUrl: null }).logoUrl, null);
});
