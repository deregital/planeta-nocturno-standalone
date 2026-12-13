import { z } from 'zod';

import { role } from '@/drizzle/schema';
import { userLinksInputSchema } from '@/lib/links/user-links';
import { genderSchema, phoneNumberSchema } from '@/server/schemas/utils';

export const userSchema = z.object({
  name: z.string().min(1, {
    error: 'El nombre de usuario es requerido',
  }),
  // Sólo para altas y cambios de contraseña: el login no exige el largo.
  password: z.string().min(8, {
    error: 'La contraseña debe tener al menos 8 caracteres',
  }),
  email: z.email({
    error: 'El email no es válido',
  }),
  fullName: z.string().min(1, {
    error: 'El nombre completo es requerido',
  }),
  role: z.enum(role.enumValues, {
    error: 'El rol es requerido',
  }),
  gender: genderSchema,
  phoneNumber: phoneNumberSchema,
  dni: z
    .string()
    .min(1, {
      error: 'El DNI/Pasaporte es requerido',
    })
    .regex(/^[^.,]+$/, {
      error: 'El DNI/Pasaporte no puede contener puntos ni comas',
    }),
  birthDate: z.coerce
    .date({
      error: (issue) => {
        if (issue.code === 'invalid_type' || issue.code === 'invalid_date') {
          return 'La fecha de nacimiento no es válida. Use formato YYYY-MM-DD (ejemplo: 1990-12-31)';
        }
        return 'La fecha de nacimiento debe ser una fecha válida en formato YYYY-MM-DD';
      },
    })
    .min(new Date('1900-01-01').getTime(), {
      error: 'La fecha de nacimiento debe ser posterior al 01/01/1900',
    })
    .transform((date) => {
      // Convert to UTC string
      return date.toISOString();
    }),
  instagram: z
    .string()
    .max(30, {
      error: 'El Instagram debe ser menor o igual a 30 caracteres',
    })
    .nullable(),
  chiefOrganizerId: z.uuid().nullable(),
  accessRoleId: z.uuid().nullish(),
  mercadopago: z
    .string()
    .max(24, {
      error: 'El CVU/Alias debe ser menor a 24 caracteres',
    })
    .nullish(),
});

/** El alias de Mercado Pago (campo fijo) y los enlaces de la barra de arriba. */
export const userLinksUpdateSchema = z.object({
  mercadopago: userSchema.shape.mercadopago,
  links: userLinksInputSchema,
});

export const resetPasswordSchema = userSchema
  .pick({
    password: true,
  })
  .extend({
    id: z.string(),
  });
