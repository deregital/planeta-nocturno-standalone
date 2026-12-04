/**
 * Carga, o saca, la entrada en PDF personalizada de un evento
 * (`event.ticketPdfTemplate`, ver src/server/schemas/ticket-pdf-template.ts).
 *
 * Sin --apply no toca nada: valida el fondo y la caja, muestra el evento y lo
 * que se guardaría, y con --preview arma un PDF de prueba (un nombre corto y
 * uno largo). Sin --tenant sólo arma la vista previa con los archivos locales.
 *
 *   node --conditions=react-server --import tsx scripts/set-event-ticket-pdf.ts \
 *     --tenant <slug> --event <slug|id> \
 *     --background fondo.pdf --box box.json \
 *     --label-full-name "Nombre y apellido del titular:" \
 *     --label-dni "DNI del titular:" --label-ticket-type "Ocupación:" \
 *     --preview vista.pdf [--apply]
 *
 *   ... --tenant <slug>                                       # lista sus eventos
 *   ... --tenant <slug> --event <slug|id> --remove --apply   # vuelve a la de siempre
 *
 * --background: PDF de una página (o PNG/JPG, que se pasa a PDF con el tamaño
 *   de la entrada de siempre, 882 × 1919 pt).
 * --box: "x,y,ancho,alto" en mm desde arriba a la izquierda, o un JSON con esas
 *   medidas ({ x, y, width, height } o { mm: { ... } }).
 *
 * Variables: CONTROL_DATABASE_URL, NEON_API_KEY y NEON_PROJECT_NAME (base del
 * tenant); AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY y AWS_REGION (subir el
 * fondo); BARCODE_SECRET (QR de la vista previa; sin ella el QR es de mentira).
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { PutObjectCommand } from '@aws-sdk/client-s3';
import { Client, Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';

import { getTenantDatabaseUrl } from '@/server/neon/get-database-url';
import { getS3Client, S3_BUCKET_NAME } from '@/server/s3/client';
import {
  type TicketPdfTemplate,
  ticketPdfTemplateSchema,
} from '@/server/schemas/ticket-pdf-template';
import {
  generateCustomTicketPdf,
  loadTicketBackground,
} from '@/server/utils/custom-ticket-pdf';

const MM_PER_PT = 25.4 / 72;
/** Tamaño de la entrada de siempre. */
const TICKET_SIZE_PT = { width: 882, height: 1919 };
const WARN_BYTES = 1024 * 1024;
const MAX_BYTES = 4 * 1024 * 1024;

const { values: args } = parseArgs({
  options: {
    tenant: { type: 'string' },
    event: { type: 'string' },
    background: { type: 'string' },
    box: { type: 'string' },
    'label-full-name': { type: 'string' },
    'label-dni': { type: 'string' },
    'label-ticket-type': { type: 'string' },
    'text-color': { type: 'string' },
    preview: { type: 'string' },
    remove: { type: 'boolean', default: false },
    apply: { type: 'boolean', default: false },
  },
  strict: true,
});

type EventRow = {
  id: string;
  name: string;
  slug: string;
  ticketPdfTemplate: unknown;
};

async function main() {
  if (args.tenant && !args.event) {
    await listEvents(args.tenant);
    return;
  }

  if (args.remove) {
    await removeTemplate();
    return;
  }

  if (!args.background || !args.box) {
    throw new Error('Faltan --background y --box (o --remove)');
  }

  const background = await readBackground(args.background);
  const box = await readBox(args.box);
  checkBoxFitsPage(box, background.pageMm);

  const labels = {
    ...(args['label-full-name'] !== undefined && {
      fullName: args['label-full-name'],
    }),
    ...(args['label-dni'] !== undefined && { dni: args['label-dni'] }),
    ...(args['label-ticket-type'] !== undefined && {
      ticketType: args['label-ticket-type'],
    }),
  };

  const tenantTarget = args.tenant
    ? await openTenantEvent(args.tenant, requireArg('event'))
    : null;

  try {
    const hash = createHash('sha256')
      .update(background.bytes)
      .digest('hex')
      .slice(0, 16);
    const backgroundKey = tenantTarget
      ? `ticket-pdf/${tenantTarget.tenantSlug}/${tenantTarget.event.id}/${hash}.pdf`
      : `ticket-pdf/vista-previa/${hash}.pdf`;

    const template: TicketPdfTemplate = ticketPdfTemplateSchema.parse({
      version: 1,
      backgroundKey,
      box,
      ...(Object.keys(labels).length > 0 && { labels }),
      ...(args['text-color'] && { textColor: args['text-color'] }),
    });

    console.log('Plantilla:', JSON.stringify(template, null, 2));

    // Siempre se arma una entrada de prueba: si pdfme no puede con el fondo,
    // la app caería en el diseño de siempre sin que nadie se entere.
    const preview = await renderPreview(
      template,
      background.bytes,
      tenantTarget?.ticketTypeNames ?? [],
    );
    if (args.preview) {
      await writeFile(args.preview, preview);
      console.log(`Vista previa: ${path.resolve(args.preview)}`);
    }

    if (!tenantTarget) {
      if (args.apply) throw new Error('--apply necesita --tenant y --event');
      return;
    }

    const { event, pool, tenantSlug } = tenantTarget;
    console.log(`Evento: ${event.name} (${event.slug}, ${event.id})`);
    console.log(
      'Plantilla actual:',
      event.ticketPdfTemplate === null
        ? 'ninguna (la de siempre)'
        : JSON.stringify(event.ticketPdfTemplate),
    );

    if (!args.apply) {
      console.log(
        '\nNo se cambió nada. Para subir el fondo y guardarla: --apply',
      );
      return;
    }

    await getS3Client().send(
      new PutObjectCommand({
        Bucket: S3_BUCKET_NAME,
        Key: backgroundKey,
        Body: background.bytes,
        ContentType: 'application/pdf',
        // La clave lleva el hash: un fondo nuevo es otra clave.
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    // Lee de vuelta lo que se subió, como lo va a leer la app.
    const uploaded = await loadTicketBackground(backgroundKey);
    if (Buffer.compare(Buffer.from(uploaded), background.bytes) !== 0) {
      throw new Error('El fondo que se leyó de S3 no coincide con el subido');
    }
    console.log(`Fondo subido: s3://${S3_BUCKET_NAME}/${backgroundKey}`);

    await pool.query(
      `UPDATE "event" SET "ticketPdfTemplate" = $1::jsonb WHERE id = $2`,
      [JSON.stringify(template), event.id],
    );
    console.log(
      `Listo: las entradas nuevas de "${event.name}" (${tenantSlug}) salen con el diseño propio.`,
    );
  } finally {
    await tenantTarget?.pool.end();
  }
}

async function removeTemplate() {
  const target = await openTenantEvent(
    requireArg('tenant'),
    requireArg('event'),
  );
  try {
    console.log(`Evento: ${target.event.name} (${target.event.slug})`);
    console.log(
      'Plantilla actual:',
      JSON.stringify(target.event.ticketPdfTemplate),
    );
    if (!args.apply) {
      console.log('\nNo se cambió nada. Para volver a la de siempre: --apply');
      return;
    }
    await target.pool.query(
      `UPDATE "event" SET "ticketPdfTemplate" = NULL WHERE id = $1`,
      [target.event.id],
    );
    console.log('Listo: el evento vuelve a la entrada de siempre.');
  } finally {
    await target.pool.end();
  }
}

async function readBackground(file: string) {
  const raw = await readFile(file);
  if (raw.length > MAX_BYTES) {
    throw new Error(
      `El fondo pesa ${mb(raw.length)}: va adjunto en cada mail, máximo ${mb(MAX_BYTES)}`,
    );
  }

  const extension = path.extname(file).toLowerCase();
  let bytes: Buffer;
  if (extension === '.pdf') {
    bytes = raw;
  } else if (['.png', '.jpg', '.jpeg'].includes(extension)) {
    bytes = await imageToTicketPdf(raw, extension === '.png');
  } else {
    throw new Error('El fondo tiene que ser PDF, PNG o JPG');
  }

  const pdf = await PDFDocument.load(bytes);
  if (pdf.getPageCount() !== 1) {
    throw new Error(
      `El fondo tiene ${pdf.getPageCount()} páginas: tiene que ser una`,
    );
  }
  const { width, height } = pdf.getPage(0).getSize();
  console.log(
    `Fondo: ${Math.round(width)} × ${Math.round(height)} pt, ${mb(bytes.length)}`,
  );
  if (
    Math.abs(width - TICKET_SIZE_PT.width) > 1 ||
    Math.abs(height - TICKET_SIZE_PT.height) > 1
  ) {
    console.warn(
      `Aviso: la entrada de siempre mide ${TICKET_SIZE_PT.width} × ${TICKET_SIZE_PT.height} pt`,
    );
  }
  if (bytes.length > WARN_BYTES) {
    console.warn(`Aviso: el fondo pesa ${mb(bytes.length)} y va en cada mail`);
  }

  return {
    bytes,
    pageMm: { width: width * MM_PER_PT, height: height * MM_PER_PT },
  };
}

async function imageToTicketPdf(image: Buffer, isPng: boolean) {
  const pdf = await PDFDocument.create();
  const embedded = isPng
    ? await pdf.embedPng(image)
    : await pdf.embedJpg(image);
  const ratio = embedded.width / embedded.height;
  const ticketRatio = TICKET_SIZE_PT.width / TICKET_SIZE_PT.height;
  if (Math.abs(ratio - ticketRatio) > 0.005) {
    throw new Error(
      `La imagen es ${embedded.width} × ${embedded.height}: tiene que tener la proporción de la entrada (${TICKET_SIZE_PT.width} × ${TICKET_SIZE_PT.height})`,
    );
  }
  const page = pdf.addPage([TICKET_SIZE_PT.width, TICKET_SIZE_PT.height]);
  page.drawImage(embedded, {
    x: 0,
    y: 0,
    width: TICKET_SIZE_PT.width,
    height: TICKET_SIZE_PT.height,
  });
  return Buffer.from(await pdf.save());
}

async function readBox(value: string): Promise<TicketPdfTemplate['box']> {
  if (value.endsWith('.json')) {
    const json = JSON.parse(await readFile(value, 'utf8'));
    const box = json.mm ?? json;
    return ticketPdfTemplateSchema.shape.box.parse({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });
  }
  const [x, y, width, height] = value.split(',').map(Number);
  return ticketPdfTemplateSchema.shape.box.parse({ x, y, width, height });
}

function checkBoxFitsPage(
  box: TicketPdfTemplate['box'],
  page: { width: number; height: number },
) {
  if (
    box.x + box.width > page.width + 0.5 ||
    box.y + box.height > page.height + 0.5
  ) {
    throw new Error(
      `La caja (${box.x}, ${box.y}, ${box.width} × ${box.height} mm) se sale del fondo (${page.width.toFixed(1)} × ${page.height.toFixed(1)} mm)`,
    );
  }
}

async function renderPreview(
  template: TicketPdfTemplate,
  background: Uint8Array,
  ticketTypeNames: string[],
) {
  // La vista previa no necesita un QR que pase el escáner.
  process.env.BARCODE_SECRET ??= 'vista-previa';

  const longestType =
    [...ticketTypeNames].sort((a, b) => b.length - a.length)[0] ??
    'Desarrollador inmobiliario';
  const samples = [
    { fullName: 'Juana Pérez', ticketType: ticketTypeNames[0] ?? 'Arquitecto' },
    {
      fullName: 'María de los Ángeles Fernández Etchegaray',
      ticketType: longestType,
    },
  ];

  const merged = await PDFDocument.create();
  for (const [index, sample] of samples.entries()) {
    const bytes = await generateCustomTicketPdf(template, background, {
      id: `00000000-0000-4000-8000-00000000000${index}`,
      dni: '12.345.678',
      ...sample,
    });
    const source = await PDFDocument.load(bytes);
    const [page] = await merged.copyPages(source, [0]);
    merged.addPage(page);
  }
  return merged.save();
}

async function openTenantPool(tenantSlug: string) {
  const controlDatabaseUrl = process.env.CONTROL_DATABASE_URL?.trim();
  if (!controlDatabaseUrl) throw new Error('CONTROL_DATABASE_URL is required');

  const control = new Client({ connectionString: controlDatabaseUrl });
  await control.connect();
  let databaseName: string;
  try {
    const { rows } = await control.query<{
      database_name: string | null;
      status: string;
    }>(
      `SELECT database_name, status FROM tenants
       WHERE slug = $1 AND deleted_at IS NULL`,
      [tenantSlug],
    );
    const tenant = rows[0];
    if (!tenant?.database_name) {
      throw new Error(`No hay un tenant activo con slug "${tenantSlug}"`);
    }
    if (tenant.status !== 'active') {
      console.warn(`Aviso: el tenant está en estado "${tenant.status}"`);
    }
    databaseName = tenant.database_name;
  } finally {
    await control.end();
  }

  return new Pool({
    connectionString: await getTenantDatabaseUrl(databaseName),
    max: 1,
  });
}

/** Sin --event: los eventos del tenant, para elegir cuál. */
async function listEvents(tenantSlug: string) {
  const pool = await openTenantPool(tenantSlug);
  try {
    const { rows } = await pool.query<{
      slug: string;
      name: string;
      startingDate: string | null;
      custom: boolean;
    }>(
      `SELECT slug, name, "startingDate", "ticketPdfTemplate" IS NOT NULL AS custom
       FROM "event" WHERE "isDeleted" = false
       ORDER BY "startingDate" DESC NULLS LAST`,
    );
    console.log(`Eventos de ${tenantSlug} (pasá uno con --event <slug>):`);
    for (const event of rows) {
      const date = event.startingDate
        ? new Date(event.startingDate).toISOString().slice(0, 10)
        : 'sin fecha';
      const mark = event.custom ? '  [diseño propio]' : '';
      console.log(`  ${event.slug}  ·  ${event.name}  ·  ${date}${mark}`);
    }
  } finally {
    await pool.end();
  }
}

async function openTenantEvent(tenantSlug: string, eventRef: string) {
  const pool = await openTenantPool(tenantSlug);
  try {
    const { rows: events } = await pool.query<EventRow>(
      `SELECT id, name, slug, "ticketPdfTemplate" FROM "event"
       WHERE (id::text = $1 OR slug = $1) AND "isDeleted" = false`,
      [eventRef],
    );
    if (events.length !== 1) {
      throw new Error(
        events.length === 0
          ? `No hay un evento "${eventRef}" en ${tenantSlug}`
          : `Hay ${events.length} eventos "${eventRef}": usá el id`,
      );
    }
    const event = events[0]!;
    const { rows: types } = await pool.query<{ name: string }>(
      `SELECT name FROM "ticketType" WHERE "eventId" = $1 ORDER BY name`,
      [event.id],
    );
    return {
      tenantSlug,
      event,
      pool,
      ticketTypeNames: types.map((type) => type.name),
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}

function requireArg(name: 'tenant' | 'event') {
  const value = args[name];
  if (!value) throw new Error(`Falta --${name}`);
  return value;
}

function mb(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
