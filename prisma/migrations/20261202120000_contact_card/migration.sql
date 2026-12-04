-- Agendar contactos con un QR de contacto (vCard o MeCard), sin ticket: el
-- escáner funciona aunque no haya eventos activos. Estos contactos no tienen
-- ticket ni evento y guardan sus propios datos.

ALTER TABLE "organizerContact" ALTER COLUMN "emittedTicketId" DROP NOT NULL;
ALTER TABLE "organizerContact" ALTER COLUMN "eventId" DROP NOT NULL;

-- 'ticket' (escaneó el ticket) o 'card' (escaneó un QR de contacto).
ALTER TABLE "organizerContact" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ticket';
-- Datos del QR de contacto (los de un ticket salen del ticket).
ALTER TABLE "organizerContact" ADD COLUMN "fullName" TEXT;
ALTER TABLE "organizerContact" ADD COLUMN "phoneNumber" TEXT;
ALTER TABLE "organizerContact" ADD COLUMN "mail" TEXT;
ALTER TABLE "organizerContact" ADD COLUMN "instagram" TEXT;
-- Teléfono (sólo dígitos) y mail (minúsculas) normalizados: el mismo QR de
-- contacto escaneado dos veces no se duplica.
ALTER TABLE "organizerContact" ADD COLUMN "phoneKey" TEXT;
ALTER TABLE "organizerContact" ADD COLUMN "mailKey" TEXT;

CREATE UNIQUE INDEX "organizerContact_organizerId_phoneKey_key" ON "organizerContact"("organizerId", "phoneKey") WHERE "phoneKey" IS NOT NULL;
CREATE UNIQUE INDEX "organizerContact_organizerId_mailKey_key" ON "organizerContact"("organizerId", "mailKey") WHERE "mailKey" IS NOT NULL;
