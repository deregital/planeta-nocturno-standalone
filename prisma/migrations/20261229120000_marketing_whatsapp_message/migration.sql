-- Mesa de Trabajo: el mensaje de WhatsApp de cada usuario. En su propia tabla y
-- no como columna de "user", que se lee al iniciar sesión.
CREATE TABLE "marketingWhatsappMessage" (
    "userId" UUID NOT NULL,
    "message" TEXT NOT NULL,

    CONSTRAINT "marketingWhatsappMessage_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "marketingWhatsappMessage" ADD CONSTRAINT "marketingWhatsappMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
