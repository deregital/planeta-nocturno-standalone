-- Marketing > Mesa de Trabajo: tablero compartido por la productora para hacer
-- el seguimiento de los contactos que se mandan desde la base de datos.

-- Columnas del tablero. Se editan desde la pantalla.
CREATE TABLE "marketingStage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    -- Clave de la paleta de la app (src/lib/marketing/workboard.ts).
    "color" TEXT NOT NULL DEFAULT 'slate',
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketingStage_pkey" PRIMARY KEY ("id")
);

INSERT INTO "marketingStage" ("name", "color", "position") VALUES
    ('Por contactar', 'slate', 0),
    ('Contactado', 'blue', 1),
    ('Respondió', 'amber', 2),
    ('Interesado', 'violet', 3),
    ('Concretado', 'green', 4),
    ('No contactar', 'red', 5);

-- Una persona de la base de datos (un DNI) está una sola vez en el tablero.
CREATE TABLE "marketingContact" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dni" TEXT NOT NULL,
    -- Copia de los datos al agregarla: se muestran los de su último ticket, y
    -- éstos si ya no le queda ninguno.
    "fullName" TEXT NOT NULL,
    "mail" TEXT NOT NULL,
    "phoneNumber" TEXT NOT NULL,
    "instagram" TEXT,
    "stageId" UUID NOT NULL,
    "stageChangedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketingContact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "marketingContact_dni_key" ON "marketingContact"("dni");
CREATE INDEX "marketingContact_stageId_stageChangedAt_idx" ON "marketingContact"("stageId", "stageChangedAt" DESC);

ALTER TABLE "marketingContact" ADD CONSTRAINT "marketingContact_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "marketingStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grupos de contactos, compartidos (los de organizadores son de cada usuario).
CREATE TABLE "marketingGroup" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketingGroup_pkey" PRIMARY KEY ("id")
);

-- Sin distinguir mayúsculas (Prisma no expresa índices sobre expresiones).
CREATE UNIQUE INDEX "marketingGroup_name_key" ON "marketingGroup"(lower("name"));

CREATE TABLE "marketingContactXGroup" (
    "contactId" UUID NOT NULL,
    "groupId" UUID NOT NULL,

    CONSTRAINT "marketingContactXGroup_pkey" PRIMARY KEY ("contactId", "groupId")
);

CREATE INDEX "marketingContactXGroup_groupId_idx" ON "marketingContactXGroup"("groupId");

ALTER TABLE "marketingContactXGroup" ADD CONSTRAINT "marketingContactXGroup_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "marketingContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketingContactXGroup" ADD CONSTRAINT "marketingContactXGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "marketingGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Historial del contacto: cuándo entró, cada cambio de etapa y las notas.
CREATE TABLE "marketingActivity" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "contactId" UUID NOT NULL,
    -- 'added', 'moved' o 'note'.
    "kind" TEXT NOT NULL,
    "note" TEXT,
    -- Nombres y no ids: el historial se entiende aunque la etapa ya no exista.
    "fromStage" TEXT,
    "toStage" TEXT,
    "authorId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketingActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "marketingActivity_contactId_createdAt_idx" ON "marketingActivity"("contactId", "createdAt" DESC);
CREATE INDEX "marketingActivity_authorId_idx" ON "marketingActivity"("authorId");

ALTER TABLE "marketingActivity" ADD CONSTRAINT "marketingActivity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "marketingContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "marketingActivity" ADD CONSTRAINT "marketingActivity_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- El rol de sistema Administrador tiene el módulo por defecto
INSERT INTO "accessRolePermission" ("roleId", "permission")
SELECT "id", permission
FROM "accessRole"
CROSS JOIN unnest(ARRAY['marketing:read', 'marketing:update', 'marketing:configure']) AS permission
WHERE "id" = '00000000-0000-4000-a000-000000000001'
ON CONFLICT DO NOTHING;
