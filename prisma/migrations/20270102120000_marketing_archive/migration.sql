-- Mesa de Trabajo: contactos archivados. Salen del tablero sin perder etapa,
-- grupos, notas ni historial.
ALTER TABLE "marketingContact" ADD COLUMN "archivedAt" TIMESTAMPTZ;

-- Índices parciales: los archivados se acumulan para siempre y no tienen que
-- hacer más lento al tablero, ni al revés.
CREATE INDEX "marketingContact_active_idx" ON "marketingContact"("stageId", "stageChangedAt" DESC) WHERE "archivedAt" IS NULL;
CREATE INDEX "marketingContact_archived_idx" ON "marketingContact"("archivedAt" DESC, "id" DESC) WHERE "archivedAt" IS NOT NULL;
