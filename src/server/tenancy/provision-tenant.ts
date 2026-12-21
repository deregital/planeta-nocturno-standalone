import 'server-only';

import { hash } from 'bcrypt';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';

import { getControlDb } from '@/db/control/client';
import { tenants } from '@/db/control/schema';
import { user } from '@/drizzle/schema';
import { SYSTEM_ACCESS_ROLE_IDS } from '@/lib/rbac/permissions';
import { userSchema } from '@/server/schemas/user';
import {
  buildTenantDatabaseName,
  createTenantDatabase,
  deleteTenantDatabase,
  getTenantDatabaseUrl,
} from '@/server/neon/get-database-url';
import { invalidateTenantLookups } from '@/server/instance/resolve-instance';
import { logger } from '@/server/observability/logger';
import { ensureTenantCorsOrigin } from '@/server/s3/ensure-tenant-cors-origin';
import {
  createInitialRoles,
  type InitialRole,
} from '@/server/tenancy/initial-roles';
import { migrateTenantDatabase } from '@/server/tenancy/migrate-tenant-database';
import {
  ensureTenantSuperadmin,
  getSuperadminConflicts,
  getSuperadminCredentials,
  type SuperadminCredentials,
} from '@/server/tenancy/superadmin';

const tenantAdminSchema = userSchema
  .pick({
    name: true,
    password: true,
    email: true,
    fullName: true,
    dni: true,
    phoneNumber: true,
    birthDate: true,
    gender: true,
    instagram: true,
  })
  .extend({
    birthDate: userSchema.shape.birthDate.or(z.literal('')),
    gender: userSchema.shape.gender.or(z.literal('')),
  });

const provisionedTenantFields = {
  id: tenants.id,
  name: tenants.name,
  slug: tenants.slug,
  status: tenants.status,
  databaseName: tenants.databaseName,
};

export type ProvisionTenantInput = {
  tenantId: number;
  admin: z.input<typeof tenantAdminSchema>;
  /** Roles de las plantillas elegidas, además de los de sistema. */
  roles?: readonly InitialRole[];
};

export class TenantProvisioningError extends Error {
  constructor(cause: unknown) {
    super('Unable to provision the tenant', { cause });
    this.name = 'TenantProvisioningError';
  }
}

export async function provisionTenant(input: ProvisionTenantInput) {
  const admin = tenantAdminSchema.parse(input.admin);
  const superadmin = getSuperadminCredentials();
  if (Object.values(getSuperadminConflicts(superadmin, admin)).some(Boolean)) {
    throw new Error('The tenant admin collides with the superadmin user');
  }
  const controlDb = getControlDb();
  const [tenant] = await controlDb
    .select(provisionedTenantFields)
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);

  if (!tenant) throw new Error('Tenant not found');
  if (tenant.status === 'active' && tenant.databaseName) return tenant;
  if (
    tenant.status === 'deleting' ||
    tenant.status === 'deleted' ||
    tenant.status === 'suspended'
  ) {
    throw new Error(`Tenant cannot be provisioned while ${tenant.status}`);
  }
  if (tenant.databaseName) {
    throw new Error('Tenant database requires manual cleanup before retrying');
  }

  const databaseName = buildTenantDatabaseName(tenant.id, tenant.slug);
  let databaseCreated = false;
  let databaseDeleted = false;

  await updateTenant(tenant.id, {
    status: 'provisioning',
    databaseName: null,
  });

  try {
    await createTenantDatabase(databaseName);
    databaseCreated = true;

    await updateTenant(tenant.id, { databaseName });

    const connectionString = await getTenantDatabaseUrl(databaseName);
    await migrateTenantDatabase(connectionString);
    await createTenantUsers(
      connectionString,
      admin,
      superadmin,
      input.roles ?? [],
    );
    await ensureTenantCorsOrigin(tenant.slug);

    const [activeTenant] = await controlDb
      .update(tenants)
      .set({
        databaseName,
        status: 'active',
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenant.id))
      .returning(provisionedTenantFields);

    if (!activeTenant)
      throw new Error('Tenant disappeared during provisioning');
    invalidateTenantLookups();
    return activeTenant;
  } catch (error) {
    if (databaseCreated) {
      try {
        await deleteTenantDatabase(databaseName);
        databaseDeleted = true;
      } catch (cleanupError) {
        logger.error('Unable to delete incomplete tenant database', {
          databaseName,
          error: cleanupError,
        });
      }
    }

    await updateTenant(tenant.id, {
      status: 'failed',
      databaseName: databaseDeleted
        ? null
        : databaseCreated
          ? databaseName
          : null,
    }).catch((updateError) => {
      logger.error('Unable to mark tenant provisioning as failed', {
        tenantId: tenant.id,
        error: updateError,
      });
    });

    throw new TenantProvisioningError(error);
  }
}

async function createTenantUsers(
  connectionString: string,
  admin: z.output<typeof tenantAdminSchema>,
  superadmin: SuperadminCredentials,
  roles: readonly InitialRole[],
) {
  const pool = new Pool({ connectionString, max: 1 });

  try {
    const db = drizzle(pool);
    await ensureTenantSuperadmin(db, superadmin);
    if (roles.length > 0) {
      const { skipped } = await createInitialRoles(db, roles);
      if (skipped.length > 0) {
        logger.warn('Initial roles skipped: name already taken', { skipped });
      }
    }
    await db.insert(user).values({
      name: admin.name.trim(),
      password: await hash(admin.password, 10),
      email: admin.email,
      fullName: admin.fullName,
      role: 'ADMIN',
      accessRoleId: SYSTEM_ACCESS_ROLE_IDS.ADMIN,
      gender: admin.gender || 'other',
      phoneNumber: admin.phoneNumber,
      dni: admin.dni,
      birthDate: admin.birthDate || '1900-01-01T00:00:00.000Z',
      instagram: admin.instagram,
    });
  } finally {
    await pool.end();
  }
}

async function updateTenant(
  tenantId: number,
  values: Partial<Pick<typeof tenants.$inferInsert, 'status' | 'databaseName'>>,
) {
  await getControlDb()
    .update(tenants)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(tenants.id, tenantId));
}
