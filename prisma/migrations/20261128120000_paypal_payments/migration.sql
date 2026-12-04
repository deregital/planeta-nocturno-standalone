-- PayPal: cobro en dólares para compradores del exterior. Se confirma solo
-- (vuelta del comprador o aviso de PayPal). Sin fila en
-- "paymentMethodSetting": queda activo y al final en cuanto se configura (el
-- valor nuevo del enum no se puede usar en la misma migración).
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'PAYPAL';

-- Fila única (id = 1) con la cuenta de PayPal de la plataforma.
-- "clientSecret" va cifrado. "sandbox": credenciales de prueba de PayPal.
-- "usdRate": pesos por dólar con los que se pasa el precio a dólares; lo
-- carga el admin a mano. "webhookId": el aviso que registramos en PayPal.
CREATE TABLE "paypalSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "clientId" TEXT,
    "clientSecret" TEXT,
    "sandbox" BOOLEAN NOT NULL DEFAULT false,
    "webhookId" TEXT,
    "usdRate" DECIMAL(12,2),
    "usdRateUpdatedAt" TIMESTAMPTZ,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paypalSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "paypalSettings_singleton" CHECK ("id" = 1)
);
