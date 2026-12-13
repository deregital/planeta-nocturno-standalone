-- ID personalizable de cada contacto (como el de las plataformas en el
-- control admin): sólo números, opcional y sin repetirse entre los contactos
-- del mismo organizador.

ALTER TABLE "organizerContact" ADD COLUMN "customId" TEXT;

CREATE UNIQUE INDEX "organizerContact_organizerId_customId_key" ON "organizerContact"("organizerId", "customId") WHERE "customId" IS NOT NULL;
