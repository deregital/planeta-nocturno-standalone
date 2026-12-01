-- Agendar contactos: en ferias y exposiciones el organizador escanea la entrada
-- de quien pasa por su stand y le queda agendado, con una nota. No registra el
-- ingreso: no toca emittedTicket.scanned ni emittedTicketScan.

-- Opción del evento. Apagada por defecto.
ALTER TABLE "event" ADD COLUMN "allowContactScan" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "organizerContact" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "emittedTicketId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    -- Quién escaneó.
    "organizerId" UUID NOT NULL,
    -- Hora del escaneo en el celular (acotada como el ingreso offline).
    "scannedAt" TIMESTAMPTZ NOT NULL,
    "note" TEXT,
    "noteUpdatedAt" TIMESTAMPTZ,
    -- Lo genera el celular: una subida repetida no duplica el contacto.
    "clientScanId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizerContact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organizerContact_clientScanId_key" ON "organizerContact"("clientScanId");
-- Un organizador agenda una vez a cada entrada; otro organizador puede agendarla también.
CREATE UNIQUE INDEX "organizerContact_organizerId_emittedTicketId_key" ON "organizerContact"("organizerId", "emittedTicketId");
CREATE INDEX "organizerContact_organizerId_scannedAt_idx" ON "organizerContact"("organizerId", "scannedAt" DESC);
CREATE INDEX "organizerContact_emittedTicketId_idx" ON "organizerContact"("emittedTicketId");
CREATE INDEX "organizerContact_eventId_idx" ON "organizerContact"("eventId");

-- La entrada que va a la papelera se lleva sus contactos (quedan guardados en
-- deletedEmittedTicket.contacts y vuelven al restaurarla).
ALTER TABLE "organizerContact" ADD CONSTRAINT "organizerContact_emittedTicketId_fkey" FOREIGN KEY ("emittedTicketId") REFERENCES "emittedTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organizerContact" ADD CONSTRAINT "organizerContact_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organizerContact" ADD CONSTRAINT "organizerContact_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "deletedEmittedTicket" ADD COLUMN "contacts" JSONB NOT NULL DEFAULT '[]';

-- Organizador y Jefe de organizadores agendan contactos por defecto.
INSERT INTO "accessRolePermission" ("roleId", "permission")
SELECT "id", 'organizer:contacts'
FROM "accessRole"
WHERE "id" IN (
  '00000000-0000-4000-a000-000000000004',
  '00000000-0000-4000-a000-000000000005'
)
ON CONFLICT DO NOTHING;
