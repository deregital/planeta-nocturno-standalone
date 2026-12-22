'use server';

import { and, eq, ne } from 'drizzle-orm';
import { type Route } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { getControlDb } from '@/db/control/client';
import {
  rolePackages,
  rolePackageTemplates,
  roleTemplates,
} from '@/db/control/schema';
import {
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_NAME_MAX_LENGTH,
  toAssignablePermissions,
} from '@/lib/rbac/role-share';
import { requirePermission } from '@/server/control/can-manage-tenants';
import { isUniqueViolation } from '@/server/control/custom-id';
import { logger } from '@/server/observability/logger';

const LIST_PATH = '/role-templates' as Route;

const nameSchema = z
  .string()
  .trim()
  .min(1, 'El nombre es requerido')
  .max(ROLE_NAME_MAX_LENGTH, `Máximo ${ROLE_NAME_MAX_LENGTH} caracteres`);

const descriptionSchema = z
  .string()
  .trim()
  .max(
    ROLE_DESCRIPTION_MAX_LENGTH,
    `Máximo ${ROLE_DESCRIPTION_MAX_LENGTH} caracteres`,
  )
  .transform((value) => value || null);

type FormErrors<Field extends string> = Partial<
  Record<Field | 'general', string>
>;

// ---------------------------------------------------------------------------
// Roles de plataforma (tabla role_templates)

export type RoleTemplateFormValues = {
  id?: string;
  name: string;
  description: string;
  permissions: string[];
};

export type RoleTemplateFormState = {
  values?: RoleTemplateFormValues;
  errors?: FormErrors<keyof RoleTemplateFormValues>;
};

const templateSchema = z.object({
  name: nameSchema,
  description: descriptionSchema,
  permissions: z.array(z.string()).transform(toAssignablePermissions),
});

function getTemplateValues(formData: FormData): RoleTemplateFormValues {
  return {
    id: String(formData.get('id') ?? '') || undefined,
    name: String(formData.get('name') ?? ''),
    description: String(formData.get('description') ?? ''),
    permissions: formData.getAll('permissions').map(String),
  };
}

export async function saveRoleTemplate(
  _previousState: RoleTemplateFormState,
  formData: FormData,
): Promise<RoleTemplateFormState> {
  const values = getTemplateValues(formData);

  if (!(await requirePermission('role_templates:manage')).ok) {
    return {
      values,
      errors: { general: 'No tenés permiso para editar roles de plataforma' },
    };
  }

  const validation = templateSchema.safeParse(values);
  if (!validation.success) {
    return { values, errors: fieldErrors(validation.error) };
  }

  const data = validation.data;
  const db = getControlDb();

  try {
    if (values.id) {
      if (!z.uuid().safeParse(values.id).success) {
        return { values, errors: { general: 'Rol no válido' } };
      }
      const updated = await db
        .update(roleTemplates)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(roleTemplates.id, values.id))
        .returning({ id: roleTemplates.id });
      if (updated.length === 0) {
        return { values, errors: { general: 'El rol ya no existe' } };
      }
    } else {
      await db.insert(roleTemplates).values(data);
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        values,
        errors: { name: 'Ya existe un rol de plataforma con ese nombre' },
      };
    }
    logger.error('Unable to save role template', { error });
    return { values, errors: { general: 'No se pudo guardar el rol' } };
  }

  revalidatePath(LIST_PATH);
  redirect(LIST_PATH);
}

export type DeleteState = { error?: string };

export async function deleteRoleTemplate(
  _previousState: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  if (!(await requirePermission('role_templates:manage')).ok) {
    return { error: 'No tenés permiso para eliminar roles de plataforma' };
  }

  const id = String(formData.get('id') ?? '');
  if (!z.uuid().safeParse(id).success) return { error: 'Rol no válido' };

  try {
    await getControlDb().delete(roleTemplates).where(eq(roleTemplates.id, id));
  } catch (error) {
    logger.error('Unable to delete role template', { id, error });
    return { error: 'No se pudo eliminar el rol' };
  }

  revalidatePath(LIST_PATH);
  return {};
}

// ---------------------------------------------------------------------------
// Plantillas: grupos de roles de plataforma (tabla role_packages)

export type RolePackageFormValues = {
  id?: string;
  name: string;
  description: string;
  isDefault: boolean;
  templateIds: string[];
};

export type RolePackageFormState = {
  values?: RolePackageFormValues;
  errors?: FormErrors<keyof RolePackageFormValues>;
};

const packageSchema = z.object({
  name: nameSchema,
  description: descriptionSchema,
  isDefault: z.boolean(),
  templateIds: z
    .array(z.uuid())
    .min(1, 'Elegí al menos un rol')
    .transform((ids) => [...new Set(ids)]),
});

function getPackageValues(formData: FormData): RolePackageFormValues {
  return {
    id: String(formData.get('id') ?? '') || undefined,
    name: String(formData.get('name') ?? ''),
    description: String(formData.get('description') ?? ''),
    isDefault: formData.get('isDefault') === 'on',
    templateIds: formData.getAll('templateIds').map(String),
  };
}

export async function saveRolePackage(
  _previousState: RolePackageFormState,
  formData: FormData,
): Promise<RolePackageFormState> {
  const values = getPackageValues(formData);

  if (!(await requirePermission('role_templates:manage')).ok) {
    return {
      values,
      errors: { general: 'No tenés permiso para editar plantillas' },
    };
  }

  const validation = packageSchema.safeParse(values);
  if (!validation.success) {
    return { values, errors: fieldErrors(validation.error) };
  }

  if (values.id && !z.uuid().safeParse(values.id).success) {
    return { values, errors: { general: 'Plantilla no válida' } };
  }

  const { templateIds, ...data } = validation.data;

  try {
    const saved = await getControlDb().transaction(async (tx) => {
      // Hay un solo predeterminado: marcar este desmarca el anterior.
      if (data.isDefault) {
        await tx
          .update(rolePackages)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            values.id
              ? and(
                  eq(rolePackages.isDefault, true),
                  ne(rolePackages.id, values.id),
                )
              : eq(rolePackages.isDefault, true),
          );
      }

      let packageId: string;
      if (values.id) {
        const [row] = await tx
          .update(rolePackages)
          .set({ ...data, updatedAt: new Date() })
          .where(eq(rolePackages.id, values.id))
          .returning({ id: rolePackages.id });
        if (!row) return null;
        packageId = row.id;
        await tx
          .delete(rolePackageTemplates)
          .where(eq(rolePackageTemplates.packageId, packageId));
      } else {
        const [row] = await tx
          .insert(rolePackages)
          .values(data)
          .returning({ id: rolePackages.id });
        packageId = row.id;
      }

      await tx
        .insert(rolePackageTemplates)
        .values(templateIds.map((templateId) => ({ packageId, templateId })));
      return packageId;
    });

    if (!saved) {
      return { values, errors: { general: 'La plantilla ya no existe' } };
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        values,
        errors: { name: 'Ya existe una plantilla con ese nombre' },
      };
    }
    logger.error('Unable to save role package', { error });
    return { values, errors: { general: 'No se pudo guardar la plantilla' } };
  }

  revalidatePath(LIST_PATH);
  redirect(LIST_PATH);
}

export async function deleteRolePackage(
  _previousState: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  if (!(await requirePermission('role_templates:manage')).ok) {
    return { error: 'No tenés permiso para eliminar plantillas' };
  }

  const id = String(formData.get('id') ?? '');
  if (!z.uuid().safeParse(id).success) return { error: 'Plantilla no válida' };

  try {
    await getControlDb().delete(rolePackages).where(eq(rolePackages.id, id));
  } catch (error) {
    logger.error('Unable to delete role package', { id, error });
    return { error: 'No se pudo eliminar la plantilla' };
  }

  revalidatePath(LIST_PATH);
  return {};
}

function fieldErrors<Field extends string>(
  error: z.ZodError,
): FormErrors<Field> {
  const properties =
    (
      z.treeifyError(error) as {
        properties?: Record<string, { errors: string[] }>;
      }
    ).properties ?? {};
  const errors: FormErrors<Field> = {};
  for (const [field, fieldError] of Object.entries(properties)) {
    const message = fieldError.errors[0];
    if (message) errors[field as Field] = message;
  }
  return errors;
}
