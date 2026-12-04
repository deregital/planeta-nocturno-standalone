import 'server-only';

import { GetObjectCommand } from '@aws-sdk/client-s3';
import fontkit from '@pdf-lib/fontkit';
import { type Font, type Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { barcodes, text } from '@pdfme/schemas';
import { PDFDocument } from 'pdf-lib';
import { type Fontkit } from 'pdf-lib/cjs/types/fontkit';

import {
  DEFAULT_TICKET_PDF_LABELS,
  type TicketPdfTemplate,
} from '@/server/schemas/ticket-pdf-template';
import { getS3Client, S3_BUCKET_NAME } from '@/server/s3/client';
import { encryptString, getDMSansFonts } from '@/server/utils/utils';

/** pt por mm: pdfme ubica en mm y mide la letra en pt. */
const PT_PER_MM = 72 / 25.4;
/** Alto de la letra respecto del alto del campo (con lineHeight 1). */
const FONT_FILL = 0.85;
/**
 * Un valor que en una línea queda más chico que esto (respecto de la letra
 * pensada para la caja) pasa a dos líneas, que se leen mejor.
 */
const MIN_SINGLE_LINE_SCALE = 0.6;
const TWO_LINE_SCALE = 0.56;
/** Margen para que lo medido acá no quede justo contra lo que dibuja pdfme. */
const WIDTH_SAFETY = 0.97;

export type CustomTicketData = {
  /** id del emittedTicket: el QR lleva el mismo contenido que la entrada de siempre. */
  id: string;
  fullName: string;
  /** Ya formateado (12.345.678). */
  dni: string;
  ticketType: string;
};

type Rect = { x: number; y: number; width: number; height: number };

type ValueKey = keyof typeof DEFAULT_TICKET_PDF_LABELS;

/** Cómo entra cada valor: tamaño en una línea, o en dos si no entra bien. */
export type ValueFit = { fontSize: number; twoLines: boolean };

export type CustomTicketLayout = {
  qr: Rect;
  rows: Array<{ key: ValueKey; label: Rect; value: Rect }>;
  labelFontSize: number;
  valueFontSize: number;
};

/**
 * Reparte la caja como en el diseño de referencia: tres pares rótulo/valor a la
 * izquierda y el QR cuadrado a la derecha, centrado en alto. Todo proporcional
 * a la caja, así sirve para cualquier fondo.
 */
export function layoutCustomTicket(
  box: TicketPdfTemplate['box'],
): CustomTicketLayout {
  const padX = box.width * 0.045;
  const padY = box.height * 0.08;
  const innerHeight = box.height - 2 * padY;

  const qrSize = Math.min(innerHeight, box.width * 0.42);
  const qr = {
    x: box.x + box.width - padX - qrSize,
    y: box.y + (box.height - qrSize) / 2,
    width: qrSize,
    height: qrSize,
  };

  const textX = box.x + padX;
  const textWidth = qr.x - padX * 0.8 - textX;
  const rowGap = innerHeight * 0.05;
  const rowHeight = (innerHeight - 2 * rowGap) / 3;
  const labelHeight = rowHeight * 0.34;
  const valueHeight = rowHeight - labelHeight;

  const keys = ['fullName', 'dni', 'ticketType'] as const;
  const rows = keys.map((key, index) => {
    const top = box.y + padY + index * (rowHeight + rowGap);
    return {
      key,
      label: { x: textX, y: top, width: textWidth, height: labelHeight },
      value: {
        x: textX,
        y: top + labelHeight,
        width: textWidth,
        height: valueHeight,
      },
    };
  });

  return {
    qr,
    rows,
    labelFontSize: round(labelHeight * PT_PER_MM * FONT_FILL),
    valueFontSize: round(valueHeight * PT_PER_MM * FONT_FILL),
  };
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function textField(
  name: string,
  rect: Rect,
  options: {
    fontName: string;
    fontSize: number;
    fontColor: string;
    verticalAlignment: 'top' | 'middle' | 'bottom';
    content?: string;
    dynamic?: { min: number; max: number; fit: 'horizontal' | 'vertical' };
  },
) {
  return {
    name,
    type: 'text',
    content: options.content ?? '',
    position: { x: rect.x, y: rect.y },
    width: rect.width,
    height: rect.height,
    rotate: 0,
    alignment: 'left',
    verticalAlignment: options.verticalAlignment,
    fontSize: options.fontSize,
    lineHeight: 1,
    characterSpacing: 0,
    fontColor: options.fontColor,
    fontName: options.fontName,
    backgroundColor: '',
    opacity: 1,
    strikethrough: false,
    underline: false,
    required: options.content === undefined,
    readOnly: options.content !== undefined,
    ...(options.dynamic && { dynamicFontSize: options.dynamic }),
  };
}

/**
 * Tamaño de letra para un valor: el de la caja si entra, achicado para que
 * entre en una línea, o en dos líneas si en una quedaría muy chico (nombres
 * largos).
 */
export function fitValue(
  textWidthAtOnePt: number,
  fieldWidthMm: number,
  maxFontSize: number,
): ValueFit {
  const widthPt = fieldWidthMm * PT_PER_MM * WIDTH_SAFETY;
  const singleLine =
    textWidthAtOnePt > 0
      ? Math.min(maxFontSize, widthPt / textWidthAtOnePt)
      : maxFontSize;
  if (singleLine >= maxFontSize * MIN_SINGLE_LINE_SCALE) {
    return { fontSize: round(singleLine), twoLines: false };
  }
  // Dos líneas con lineHeight 1 ocupan ~95 % del alto del campo (la letra de
  // una línea usa el 85 %); si igual no entran, pdfme achica ('vertical').
  return { fontSize: round(maxFontSize * TWO_LINE_SCALE), twoLines: true };
}

export function buildCustomTicketTemplate(
  config: TicketPdfTemplate,
  background: Uint8Array,
  fits: Partial<Record<ValueKey, ValueFit>> = {},
): Template {
  const layout = layoutCustomTicket(config.box);
  const labels = { ...DEFAULT_TICKET_PDF_LABELS, ...config.labels };
  const fontColor = config.textColor ?? '#000000';

  const fields = layout.rows.flatMap((row) => {
    const label = labels[row.key].trim();
    return [
      // Un rótulo vacío no se dibuja (pdfme no acepta texto vacío).
      ...(label
        ? [
            textField(`${row.key}_title`, row.label, {
              fontName: 'DMSans-Light',
              fontSize: layout.labelFontSize,
              fontColor,
              verticalAlignment: 'bottom',
              content: label,
              // Un rótulo largo se achica en vez de cortar a la línea de abajo.
              dynamic: {
                min: Math.min(8, layout.labelFontSize),
                max: layout.labelFontSize,
                fit: 'horizontal',
              },
            }),
          ]
        : []),
      valueField(
        row.key,
        row.value,
        layout.valueFontSize,
        fits[row.key],
        fontColor,
      ),
    ];
  });

  return {
    basePdf: background,
    schemas: [
      [
        ...fields,
        {
          name: 'barcode',
          type: 'qrcode',
          content: ' ',
          position: { x: layout.qr.x, y: layout.qr.y },
          width: layout.qr.width,
          height: layout.qr.height,
          // Negro sobre blanco: es lo que mejor lee la cámara desde una pantalla.
          backgroundColor: '#ffffff',
          barColor: '#000000',
          includetext: false,
          rotate: 0,
          opacity: 1,
          required: true,
          readOnly: false,
        },
      ],
    ],
  } as Template;
}

function valueField(
  key: ValueKey,
  rect: Rect,
  maxFontSize: number,
  fit: ValueFit | undefined,
  fontColor: string,
) {
  const fontSize = fit?.fontSize ?? maxFontSize;
  return textField(key, rect, {
    fontName: 'DMSans-Bold',
    fontSize,
    fontColor,
    verticalAlignment: 'top',
    // Red por si lo medido no coincide con lo que dibuja pdfme: achica hasta
    // que entre en vez de salirse de la caja.
    dynamic: {
      min: Math.min(8, fontSize),
      max: fontSize,
      fit: fit?.twoLines ? 'vertical' : 'horizontal',
    },
  });
}

export async function generateCustomTicketPdf(
  config: TicketPdfTemplate,
  background: Uint8Array,
  data: CustomTicketData,
): Promise<Uint8Array> {
  const { fontBold, fontSemiBold, fontLight } = await getDMSansFonts();
  const font: Font = {
    'DMSans-Bold': { data: fontBold },
    'DMSans-SemiBold': { data: fontSemiBold, fallback: true },
    'DMSans-Light': { data: fontLight },
  };

  const values: Record<ValueKey, string> = {
    fullName: data.fullName.trim() || ' ',
    dni: data.dni.trim() || ' ',
    ticketType: data.ticketType.trim() || ' ',
  };

  const layout = layoutCustomTicket(config.box);
  const measurer = await PDFDocument.create();
  measurer.registerFontkit(fontkit as unknown as Fontkit);
  const bold = await measurer.embedFont(fontBold, { subset: true });
  const fits = Object.fromEntries(
    layout.rows.map((row) => [
      row.key,
      fitValue(
        bold.widthOfTextAtSize(values[row.key], 1),
        row.value.width,
        layout.valueFontSize,
      ),
    ]),
  ) as Record<ValueKey, ValueFit>;

  return generate({
    // pdf-lib no modifica el fondo, pero el caché lo comparte entre entradas.
    template: buildCustomTicketTemplate(config, background.slice(), fits),
    inputs: [{ ...values, barcode: encryptString(data.id) }],
    plugins: { text, barcodes: barcodes.qrcode },
    options: { font },
  });
}

/**
 * Fondos ya bajados de S3, por clave. La clave lleva el hash del archivo, así
 * que nunca queda viejo; el límite sólo acota la memoria de la instancia.
 */
const backgroundCache = new Map<string, Promise<Uint8Array>>();
const MAX_CACHED_BACKGROUNDS = 8;

export function loadTicketBackground(key: string): Promise<Uint8Array> {
  const cached = backgroundCache.get(key);
  if (cached) return cached;

  const pending = fetchBackground(key);
  backgroundCache.set(key, pending);
  pending.catch(() => backgroundCache.delete(key));
  if (backgroundCache.size > MAX_CACHED_BACKGROUNDS) {
    const oldest = backgroundCache.keys().next().value;
    if (oldest !== undefined) backgroundCache.delete(oldest);
  }
  return pending;
}

async function fetchBackground(key: string): Promise<Uint8Array> {
  const response = await getS3Client().send(
    new GetObjectCommand({ Bucket: S3_BUCKET_NAME, Key: key }),
    { abortSignal: AbortSignal.timeout(10_000) },
  );
  if (!response.Body) throw new Error(`Fondo de entrada vacío: ${key}`);
  return response.Body.transformToByteArray();
}
