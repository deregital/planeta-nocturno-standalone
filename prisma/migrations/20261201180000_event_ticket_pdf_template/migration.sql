-- Entrada en PDF personalizada por evento: fondo propio (en S3) y dónde va la
-- caja con nombre, DNI, tipo de entrada y QR. NULL = la entrada de siempre.
-- Se carga con scripts/set-event-ticket-pdf.ts; el formato está en
-- src/server/schemas/ticket-pdf-template.ts.
ALTER TABLE "event" ADD COLUMN IF NOT EXISTS "ticketPdfTemplate" JSONB;
