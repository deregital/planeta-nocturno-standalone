-- Mesa de Trabajo: quién se ocupa de cada contacto. Aparte de la migración que
-- creó el tablero porque esa ya pudo haberse corrido en alguna plataforma.
ALTER TABLE "marketingContact" ADD COLUMN "assigneeId" UUID;

CREATE INDEX "marketingContact_assigneeId_idx" ON "marketingContact"("assigneeId");

-- Si se elimina al usuario, sus contactos quedan sin responsable.
ALTER TABLE "marketingContact" ADD CONSTRAINT "marketingContact_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
