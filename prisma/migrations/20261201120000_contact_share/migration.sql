-- Compartir contacto: un organizador muestra un QR y otro organizador del
-- mismo evento lo escanea para agendar esos contactos. El QR lleva un código
-- al azar que vence, nunca el QR del ticket (que sirve para entrar).

CREATE TABLE "contactShare" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    -- Lo que va en el QR (después de "pn-contact:").
    "token" TEXT NOT NULL,
    -- Quién comparte.
    "organizerId" UUID NOT NULL,
    -- Contactos del que comparte incluidos en el QR.
    "contactIds" UUID[] NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contactShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "contactShare_token_key" ON "contactShare"("token");
CREATE INDEX "contactShare_organizerId_idx" ON "contactShare"("organizerId");

ALTER TABLE "contactShare" ADD CONSTRAINT "contactShare_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- De dónde salió el contacto: escaneando el ticket ('scan') o compartido por
-- otro organizador ('shared').
ALTER TABLE "organizerContact" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'scan';
ALTER TABLE "organizerContact" ADD COLUMN "sharedByOrganizerId" UUID;

ALTER TABLE "organizerContact" ADD CONSTRAINT "organizerContact_sharedByOrganizerId_fkey" FOREIGN KEY ("sharedByOrganizerId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
