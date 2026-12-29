// Entrada en PDF personalizada por evento (event.ticketPdfTemplate): cómo se
// reparte la caja, cómo entran los nombres largos, qué plantilla se acepta y
// que un fondo que no se puede bajar no deje a nadie sin entrada.
//   npm run test:ticket-pdf
import type { ResolvedInstance } from '@/server/instance/resolve-instance';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PDFDocument } from 'pdf-lib';

import {
  type TicketPdfTemplate,
  ticketPdfTemplateSchema,
} from '@/server/schemas/ticket-pdf-template';
import {
  buildCustomTicketTemplate,
  fitValue,
  layoutCustomTicket,
} from '@/server/utils/custom-ticket-pdf';
import { generatePdf } from '@/server/utils/ticket-template';

// La clave del QR se lee recién al cifrar.
process.env.BARCODE_SECRET ??= 'test-secret-for-ticket-pdf';

const BOX = { x: 12, y: 88, width: 287, height: 134 };

const TEMPLATE: TicketPdfTemplate = {
  version: 1,
  backgroundKey: 'ticket-pdf/test/event/abc.pdf',
  box: BOX,
  labels: { ticketType: 'Ocupación:' },
};

const INSTANCE: ResolvedInstance = {
  tenantId: 1,
  slug: 'test',
  name: 'Test Tickets',
  publicUrl: 'https://test.example.com',
  siteUrl: 'https://test.example.com',
  contactEmail: 'hola@example.com',
  description: null,
  faviconUrl: null,
  hue: 200,
  saturation: 100,
  edition: 'todo',
  mercadoPagoAccessToken: null,
  mercadoPagoRefreshToken: null,
  database: { name: 'test' },
};

const TICKET = {
  eventName: 'Evento de prueba',
  startingDate: null,
  eventStartingDate: '2026-12-10T21:00:00.000Z',
  eventLocation: 'Av. Siempre Viva 123',
  fullName: 'Juana Pérez',
  dni: '12345678',
  id: '9b2f3c1e-0000-4000-8000-000000000001',
  createdAt: '2026-12-01T15:00:00.000Z',
  ticketType: 'Arquitecto',
  invitedBy: null,
  slug: 'ABC123',
  ticketSlugVisibleInPdf: false,
};

/** Un fondo de otro tamaño que la entrada de siempre, para saber cuál salió. */
async function background(width = 600, height = 1200) {
  const pdf = await PDFDocument.create();
  // pdfme no puede usar de fondo una página sin contenido.
  pdf
    .addPage([width, height])
    .drawRectangle({ x: 10, y: 10, width: 50, height: 50 });
  return pdf.save();
}

async function pageSize(blob: Blob) {
  const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(pdf.getPageCount(), 1);
  const { width, height } = pdf.getPage(0).getSize();
  return { width: Math.round(width), height: Math.round(height) };
}

function inside(rect: { x: number; y: number; width: number; height: number }) {
  return (
    rect.x >= BOX.x &&
    rect.y >= BOX.y &&
    rect.x + rect.width <= BOX.x + BOX.width + 1e-9 &&
    rect.y + rect.height <= BOX.y + BOX.height + 1e-9
  );
}

test('la caja lleva el QR cuadrado a la derecha y los tres datos a la izquierda', () => {
  const layout = layoutCustomTicket(BOX);

  assert.equal(layout.qr.width, layout.qr.height);
  assert.ok(inside(layout.qr), 'el QR queda adentro de la caja');
  // Un QR chico no lo lee la cámara desde la pantalla de un celular.
  assert.ok(layout.qr.width >= BOX.height * 0.8);

  assert.deepEqual(
    layout.rows.map((row) => row.key),
    ['fullName', 'dni', 'ticketType'],
  );
  let previousBottom = BOX.y;
  for (const row of layout.rows) {
    assert.ok(inside(row.label) && inside(row.value), `${row.key} adentro`);
    assert.ok(
      row.value.x + row.value.width < layout.qr.x,
      `${row.key} no pisa el QR`,
    );
    assert.ok(
      row.label.y >= previousBottom,
      `${row.key} no pisa la fila de arriba`,
    );
    assert.equal(row.value.y, row.label.y + row.label.height);
    previousBottom = row.value.y + row.value.height;
  }
  assert.ok(layout.valueFontSize > layout.labelFontSize);
});

test('un valor que entra va con la letra de la caja; uno largo se achica o pasa a dos líneas', () => {
  const max = 40;
  const widthMm = 100; // ≈ 283 pt
  assert.deepEqual(fitValue(5, widthMm, max), {
    fontSize: max,
    twoLines: false,
  });

  const medium = fitValue(9, widthMm, max);
  assert.equal(medium.twoLines, false);
  assert.ok(medium.fontSize < max && medium.fontSize >= max * 0.6);

  const long = fitValue(20, widthMm, max);
  assert.equal(long.twoLines, true);
  assert.ok(long.fontSize < max);
});

test('la plantilla arma un pdfme con el fondo del evento y los campos con datos', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const template = buildCustomTicketTemplate(TEMPLATE, bytes, {
    fullName: { fontSize: 20, twoLines: true },
  });
  assert.equal(template.basePdf, bytes);

  const fields = template.schemas[0] as unknown as Array<
    Record<string, unknown>
  >;
  const byName = new Map(fields.map((field) => [field.name, field]));
  assert.equal(byName.get('ticketType_title')?.content, 'Ocupación:');
  assert.equal(byName.get('fullName_title')?.content, 'Nombre y apellido');
  assert.equal(byName.get('barcode')?.type, 'qrcode');
  assert.equal(byName.get('barcode')?.barColor, '#000000');
  assert.deepEqual(byName.get('fullName')?.dynamicFontSize, {
    min: 8,
    max: 20,
    fit: 'vertical',
  });
});

test('un rótulo vacío no se dibuja', () => {
  const template = buildCustomTicketTemplate(
    { ...TEMPLATE, labels: { dni: '  ' } },
    new Uint8Array(),
  );
  const names = (template.schemas[0] as unknown as Array<{ name: string }>).map(
    (field) => field.name,
  );
  assert.ok(!names.includes('dni_title'));
  assert.ok(names.includes('dni'));
});

test('sólo se acepta una plantilla completa y conocida', () => {
  assert.ok(ticketPdfTemplateSchema.safeParse(TEMPLATE).success);
  assert.ok(
    !ticketPdfTemplateSchema.safeParse({ ...TEMPLATE, version: 2 }).success,
  );
  assert.ok(
    !ticketPdfTemplateSchema.safeParse({
      ...TEMPLATE,
      box: { ...BOX, width: 0 },
    }).success,
  );
  assert.ok(
    !ticketPdfTemplateSchema.safeParse({ ...TEMPLATE, textColor: 'red' })
      .success,
  );
  assert.ok(
    !ticketPdfTemplateSchema.safeParse({ ...TEMPLATE, extra: 1 }).success,
  );
});

test('un evento con plantilla saca la entrada sobre su fondo', async () => {
  const bg = await background();
  const keys: string[] = [];
  const blob = await generatePdf(
    { ...TICKET, pdfTemplate: TEMPLATE },
    INSTANCE,
    {
      loadBackground: async (key) => {
        keys.push(key);
        return bg;
      },
    },
  );
  assert.deepEqual(keys, [TEMPLATE.backgroundKey]);
  assert.deepEqual(await pageSize(blob), { width: 600, height: 1200 });
});

test('un nombre larguísimo no rompe la entrada', async () => {
  const bg = await background();
  const blob = await generatePdf(
    {
      ...TICKET,
      fullName:
        'María de los Ángeles Fernández Etchegaray de la Santísima Trinidad',
      ticketType: 'Desarrolladora inmobiliaria y fiduciaria',
      pdfTemplate: TEMPLATE,
    },
    INSTANCE,
    { loadBackground: async () => bg },
  );
  assert.deepEqual(await pageSize(blob), { width: 600, height: 1200 });
});

test('sin plantilla sale la entrada de siempre', async () => {
  let called = false;
  const blob = await generatePdf({ ...TICKET, pdfTemplate: null }, INSTANCE, {
    loadBackground: async () => {
      called = true;
      return background();
    },
  });
  assert.equal(called, false);
  assert.deepEqual(await pageSize(blob), { width: 882, height: 1919 });
});

test('si el fondo no se puede bajar, la entrada sale igual con el diseño de siempre', async () => {
  const blob = await generatePdf(
    { ...TICKET, pdfTemplate: TEMPLATE },
    INSTANCE,
    {
      loadBackground: async () => {
        throw new Error('S3 no responde');
      },
    },
  );
  assert.deepEqual(await pageSize(blob), { width: 882, height: 1919 });
});

test('una plantilla rota también cae en el diseño de siempre', async () => {
  const blob = await generatePdf(
    { ...TICKET, pdfTemplate: { version: 1, box: 'mal' } },
    INSTANCE,
    { loadBackground: background.bind(null, 600, 1200) },
  );
  assert.deepEqual(await pageSize(blob), { width: 882, height: 1919 });
});
