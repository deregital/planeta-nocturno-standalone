import 'server-only';

import { asc, eq, inArray } from 'drizzle-orm';

import { getControlDb } from '@/db/control/client';
import {
  rolePackages,
  rolePackageTemplates,
  roleTemplates,
  tenantInitialRoles,
} from '@/db/control/schema';
import { toAssignablePermissions } from '@/lib/rbac/role-share';

export type RoleTemplate = {
  id: string;
  name: string;
  description: string | null;
  permissions: ReturnType<typeof toAssignablePermissions>;
};

export type RolePackage = {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  templateIds: string[];
};

export async function listRoleTemplates(): Promise<RoleTemplate[]> {
  const rows = await getControlDb()
    .select({
      id: roleTemplates.id,
      name: roleTemplates.name,
      description: roleTemplates.description,
      permissions: roleTemplates.permissions,
    })
    .from(roleTemplates)
    .orderBy(asc(roleTemplates.name));

  return rows.map((row) => ({
    ...row,
    permissions: toAssignablePermissions(row.permissions),
  }));
}

export async function getRoleTemplate(id: string) {
  const [row] = await getControlDb()
    .select({
      id: roleTemplates.id,
      name: roleTemplates.name,
      description: roleTemplates.description,
      permissions: roleTemplates.permissions,
    })
    .from(roleTemplates)
    .where(eq(roleTemplates.id, id))
    .limit(1);

  return row
    ? { ...row, permissions: toAssignablePermissions(row.permissions) }
    : null;
}

export async function listRolePackages(): Promise<RolePackage[]> {
  const db = getControlDb();
  const [packages, links] = await Promise.all([
    db
      .select({
        id: rolePackages.id,
        name: rolePackages.name,
        description: rolePackages.description,
        isDefault: rolePackages.isDefault,
      })
      .from(rolePackages)
      .orderBy(asc(rolePackages.name)),
    db
      .select({
        packageId: rolePackageTemplates.packageId,
        templateId: rolePackageTemplates.templateId,
      })
      .from(rolePackageTemplates),
  ]);

  const templateIdsByPackage = new Map<string, string[]>();
  for (const link of links) {
    const current = templateIdsByPackage.get(link.packageId) ?? [];
    current.push(link.templateId);
    templateIdsByPackage.set(link.packageId, current);
  }

  return packages
    .map((item) => ({
      ...item,
      templateIds: templateIdsByPackage.get(item.id) ?? [],
    }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/** Roles de plataforma por id, ordenados por nombre; los que ya no existen se descartan. */
export async function getRoleTemplatesByIds(ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await getControlDb()
    .select({
      id: roleTemplates.id,
      name: roleTemplates.name,
      description: roleTemplates.description,
      permissions: roleTemplates.permissions,
    })
    .from(roleTemplates)
    .where(inArray(roleTemplates.id, [...ids]))
    .orderBy(asc(roleTemplates.name));

  return rows.map((row) => ({
    ...row,
    permissions: toAssignablePermissions(row.permissions),
  }));
}

export async function getTenantInitialRoleIds(tenantId: number) {
  const rows = await getControlDb()
    .select({ templateId: tenantInitialRoles.templateId })
    .from(tenantInitialRoles)
    .where(eq(tenantInitialRoles.tenantId, tenantId));
  return rows.map((row) => row.templateId);
}

export async function setTenantInitialRoleIds(
  tenantId: number,
  templateIds: readonly string[],
) {
  await getControlDb().transaction(async (tx) => {
    await tx
      .delete(tenantInitialRoles)
      .where(eq(tenantInitialRoles.tenantId, tenantId));
    if (templateIds.length > 0) {
      await tx
        .insert(tenantInitialRoles)
        .values(templateIds.map((templateId) => ({ tenantId, templateId })));
    }
  });
}
