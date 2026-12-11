-- Enlaces del usuario (hasta 5, el tope lo pone la app): aparecen en la barra
-- de arriba con el ícono del sitio. Reemplazan a la columna fija
-- "googleDriveUrl"; el alias de Mercado Pago sigue siendo un campo fijo.

CREATE TABLE "userLink" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    -- Nombre que puso el usuario; si no hay, se muestra "title" o el dominio.
    "label" TEXT,
    -- <title> de la página, leído al guardar.
    "title" TEXT,
    -- Ícono del sitio como data URL, leído al guardar.
    "icon" TEXT,
    -- Cuándo se buscó el ícono por última vez (null: todavía no se buscó).
    "iconCheckedAt" TIMESTAMPTZ,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "userLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "userLink_userId_position_idx" ON "userLink"("userId", "position");

ALTER TABLE "userLink" ADD CONSTRAINT "userLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- El Drive de cada usuario pasa a ser su primer enlace. El ícono se busca la
-- primera vez que se muestran sus enlaces ("iconCheckedAt" queda en null).
INSERT INTO "userLink" ("userId", "url", "label", "position")
SELECT "id", "googleDriveUrl", 'Google Drive', 0
FROM "user"
WHERE "googleDriveUrl" IS NOT NULL AND btrim("googleDriveUrl") <> '';

ALTER TABLE "user" DROP COLUMN "googleDriveUrl";
