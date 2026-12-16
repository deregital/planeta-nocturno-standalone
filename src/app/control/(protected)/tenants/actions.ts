'use server';

import { randomUUID } from 'node:crypto';

import { and, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { getControlDb } from '@/db/control/client';
import { tenants, tenantSlugAliases } from '@/db/control/schema';
import { LIFECYCLE_PERMISSIONS } from '@/lib/control/permissions';
import { requirePermission } from '@/server/control/can-manage-tenants';
import { logger } from '@/server/observability/logger';
import {
  CUSTOM_ID_TAKEN_ERROR,
  getCustomIdAvailabilityError,
  isCustomIdUniqueViolation,
} from '@/server/control/custom-id';
import { tenantMetadataSchema } from '@/server/schemas/control-tenant';
import { tenantVisibilityFilter } from '@/server/control/tenant-access';
import { closeTenantDb } from '@/server/instance/get-instance-db';
import { invalidateTenantLookups } from '@/server/instance/resolve-instance';
import {
  buildDeletedTenantDatabaseName,
  renameTenantDatabase,
} from '@/server/neon/get-database-url';

const lifecycleSchema = z.object({
  tenantId: z.coerce.number().int().positive(),
  operation: z.enum(['suspend', 'activate', 'recycle', 'restore', 'delete']),
});

export type TenantLifecycleStatus =
  'provisioning' | 'active' | 'suspended' | 'failed' | 'deleting' | 'deleted';

export type TenantLifecycleState = { error?: string };

const customIdUpdateSchema = z.object({
  tenantId: z.coerce.number().int().positive(),
  customId: tenantMetadataSchema.shape.customId,
});

const commentsUpdateSchema = z.object({
  tenantId: z.coerce.number().int().positive(),
  comments: tenantMetadataSchema.shape.comments,
});

export type UpdateCustomIdState = { error?: string };
export type UpdateTenantCommentsState = { error?: string; success?: boolean };

export async function updateTenantComments(
  _previousState: UpdateTenantCommentsState,
  formData: FormData,
): Promise<UpdateTenantCommentsState> {
  const authz = await requirePermission('tenants:update');
  if (!authz.ok) {
    return { error: 'No tenés permisos para editar plataformas' };
  }

  const validation = commentsUpdateSchema.safeParse({
    tenantId: formData.get('tenantId'),
    comments: String(formData.get('comments') ?? '').trim(),
  });
  if (!validation.success) {
    return {
      error:
        validation.error.issues[0]?.message ?? 'Los comentarios no son válidos',
    };
  }

  const { tenantId, comments } = validation.data;

  try {
    const [updatedTenant] = await getControlDb()
      .update(tenants)
      .set({ comments, updatedAt: new Date() })
      .where(
        and(
          eq(tenants.id, tenantId),
          ne(tenants.status, 'deleted'),
          tenantVisibilityFilter(authz.session.user.id, authz.permissions),
        ),
      )
      .returning({ id: tenants.id });

    if (!updatedTenant) return { error: 'La plataforma ya no existe' };
  } catch (error) {
    logger.error('Unable to update tenant comments', { tenantId, error });
    return { error: 'No se pudieron actualizar los comentarios' };
  }

  revalidatePath('/');
  return { success: true };
}

export async function updateTenantCustomId(
  _previousState: UpdateCustomIdState,
  formData: FormData,
): Promise<UpdateCustomIdState> {
  const authz = await requirePermission('tenants:update');
  if (!authz.ok) {
    return { error: 'No tenés permisos para editar plataformas' };
  }

  const validation = customIdUpdateSchema.safeParse({
    tenantId: formData.get('tenantId'),
    customId: String(formData.get('customId') ?? '').trim(),
  });

  if (!validation.success) {
    return {
      error:
        validation.error.issues[0]?.message ??
        'El ID personalizable no es válido',
    };
  }

  const { tenantId, customId } = validation.data;

  const availabilityError = await getCustomIdAvailabilityError(
    customId,
    tenantId,
  );
  if (availabilityError) {
    return { error: availabilityError };
  }

  try {
    const [updatedTenant] = await getControlDb()
      .update(tenants)
      .set({ customId, updatedAt: new Date() })
      .where(
        and(
          eq(tenants.id, tenantId),
          ne(tenants.status, 'deleted'),
          tenantVisibilityFilter(authz.session.user.id, authz.permissions),
        ),
      )
      .returning({ id: tenants.id });

    if (!updatedTenant) {
      return { error: 'La plataforma ya no existe' };
    }
  } catch (error) {
    if (isCustomIdUniqueViolation(error)) {
      return { error: CUSTOM_ID_TAKEN_ERROR };
    }
    logger.error('Unable to update tenant custom id', { tenantId, error });
    return { error: 'No se pudo actualizar el ID personalizable' };
  }

  revalidatePath('/');
  revalidatePath('/trash');
  return {};
}

export async function updateTenantLifecycle(
  _previousState: TenantLifecycleState,
  formData: FormData,
): Promise<TenantLifecycleState> {
  const validation = lifecycleSchema.safeParse({
    tenantId: formData.get('tenantId'),
    operation: formData.get('operation'),
  });
  if (!validation.success) return { error: 'Operación inválida' };

  const { tenantId, operation } = validation.data;

  const lifecyclePermission = LIFECYCLE_PERMISSIONS[operation];
  const authz = await requirePermission(lifecyclePermission);
  if (!authz.ok) {
    return { error: 'No tenés permisos para esta acción' };
  }
  const [tenant] = await getControlDb()
    .select({
      id: tenants.id,
      slug: tenants.slug,
      status: tenants.status,
      databaseName: tenants.databaseName,
      deletedAt: tenants.deletedAt,
    })
    .from(tenants)
    .where(
      and(
        eq(tenants.id, tenantId),
        tenantVisibilityFilter(authz.session.user.id, authz.permissions),
      ),
    )
    .limit(1);

  if (!tenant || tenant.status === 'deleted') {
    return { error: 'La plataforma ya no existe' };
  }

  if (operation === 'suspend') {
    if (tenant.status !== 'active')
      return { error: 'La plataforma no está activa' };

    try {
      await getControlDb()
        .update(tenants)
        .set({ status: 'suspended', updatedAt: new Date() })
        .where(and(eq(tenants.id, tenantId), eq(tenants.status, 'active')));
    } catch (error) {
      logger.error('Unable to suspend tenant', { tenantId, error });
      return { error: 'No se pudo suspender la plataforma' };
    }
  }

  if (operation === 'activate') {
    if (
      tenant.status !== 'suspended' ||
      !tenant.databaseName ||
      tenant.deletedAt
    ) {
      return { error: 'La plataforma no se puede activar' };
    }

    try {
      await getControlDb()
        .update(tenants)
        .set({ status: 'active', updatedAt: new Date() })
        .where(
          and(
            eq(tenants.id, tenantId),
            eq(tenants.status, 'suspended'),
            isNull(tenants.deletedAt),
          ),
        );
    } catch (error) {
      logger.error('Unable to activate tenant', { tenantId, error });
      return { error: 'No se pudo activar la plataforma' };
    }
  }

  if (operation === 'recycle') {
    if (tenant.deletedAt) {
      return { error: 'La plataforma ya está en la papelera' };
    }
    if (tenant.status !== 'active' && tenant.status !== 'suspended') {
      return { error: 'La plataforma no se puede enviar a la papelera' };
    }

    try {
      await getControlDb()
        .update(tenants)
        .set({
          status: 'suspended',
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(tenants.id, tenantId), isNull(tenants.deletedAt)));
    } catch (error) {
      logger.error('Unable to recycle tenant', { tenantId, error });
      return { error: 'No se pudo enviar la plataforma a la papelera' };
    }
  }

  if (operation === 'restore') {
    if (
      tenant.status !== 'suspended' ||
      !tenant.databaseName ||
      !tenant.deletedAt
    ) {
      return { error: 'La plataforma no se puede restaurar' };
    }

    try {
      const [restoredTenant] = await getControlDb()
        .update(tenants)
        .set({
          status: 'active',
          deletedAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tenants.id, tenantId),
            eq(tenants.status, 'suspended'),
            isNotNull(tenants.deletedAt),
          ),
        )
        .returning({ id: tenants.id });

      if (!restoredTenant) {
        return { error: 'La plataforma ya no está en la papelera' };
      }
    } catch (error) {
      logger.error('Unable to restore tenant', { tenantId, error });
      return { error: 'No se pudo restaurar la plataforma' };
    }
  }

  if (operation === 'delete') {
    const error = await deleteRecycledTenant(tenant);
    if (error) {
      revalidatePath('/trash');
      return { error };
    }
  }

  invalidateTenantLookups();
  revalidatePath('/');
  revalidatePath('/trash');
  return {};
}

/**
 * Sólo desde la papelera. Deja la fila como `deleted` (los listados ya la
 * filtran), libera subdominio e ID personalizable, y renombra la base a
 * `*_deleted` en vez de borrarla: si fue un error, se recupera a mano en Neon.
 */
async function deleteRecycledTenant(tenant: {
  id: number;
  slug: string;
  status: TenantLifecycleStatus;
  databaseName: string | null;
  deletedAt: Date | null;
}): Promise<string | null> {
  if (!tenant.deletedAt || tenant.status !== 'suspended') {
    return 'Sólo se pueden eliminar plataformas que están en la papelera';
  }

  const db = getControlDb();
  const [claimed] = await db
    .update(tenants)
    .set({ status: 'deleting', updatedAt: new Date() })
    .where(
      and(
        eq(tenants.id, tenant.id),
        eq(tenants.status, 'suspended'),
        isNotNull(tenants.deletedAt),
      ),
    )
    .returning({ id: tenants.id });
  if (!claimed) return 'La plataforma ya no está en la papelera';
  invalidateTenantLookups();

  try {
    const deletedDatabaseName = tenant.databaseName
      ? buildDeletedTenantDatabaseName(tenant.databaseName)
      : null;

    if (tenant.databaseName && deletedDatabaseName) {
      await closeTenantDb(tenant.databaseName);
      await renameTenantDatabase(tenant.databaseName, deletedDatabaseName);
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(tenantSlugAliases)
        .where(eq(tenantSlugAliases.tenantId, tenant.id));
      await tx
        .update(tenants)
        .set({
          slug: buildDeletedTenantSlug(tenant.id, tenant.slug),
          customId: null,
          status: 'deleted',
          databaseName: deletedDatabaseName,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenant.id));
    });
  } catch (error) {
    logger.error('Unable to delete tenant', { tenantId: tenant.id, error });
    // Vuelve a la papelera para poder reintentar: el renombre de la base es
    // idempotente si ya se había hecho.
    await db
      .update(tenants)
      .set({ status: 'suspended', updatedAt: new Date() })
      .where(and(eq(tenants.id, tenant.id), eq(tenants.status, 'deleting')))
      .catch((revertError) => {
        logger.error('Unable to return tenant to the trash', {
          tenantId: tenant.id,
          error: revertError,
        });
      });
    return 'No se pudo eliminar la plataforma. Probá de nuevo.';
  }

  return null;
}

function buildDeletedTenantSlug(tenantId: number, slug: string) {
  const prefix = `deleted-${tenantId}-`;
  const suffix = `-${randomUUID().slice(0, 8)}`;
  return `${prefix}${slug.slice(0, 63 - prefix.length - suffix.length)}${suffix}`;
}
