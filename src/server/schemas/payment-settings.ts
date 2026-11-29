import z from 'zod';

export const transferAliasSchema = z
  .string()
  .trim()
  .regex(
    /^([a-zA-Z0-9.-]{6,20}|\d{22})$/,
    'Ingresá un alias válido (6 a 20 caracteres: letras, números, puntos o guiones) o un CBU/CVU de 22 dígitos',
  );

/** Pesos por dólar con los que se cobra con PayPal. */
export const paypalUsdRateSchema = z.coerce
  .number({ message: 'Ingresá cuántos pesos vale un dólar' })
  .positive('La cotización tiene que ser mayor a 0')
  .max(1_000_000, 'Revisá la cotización: es demasiado alta')
  .refine(
    (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
    'Usá hasta dos decimales',
  );

export const paypalCredentialsSchema = z.object({
  clientId: z.string().trim().min(10, 'Pegá el Client ID de tu app de PayPal'),
  /** null: dejar el que ya estaba guardado. */
  clientSecret: z
    .string()
    .trim()
    .min(10, 'Pegá el secret de tu app de PayPal')
    .nullable(),
  sandbox: z.boolean(),
});
