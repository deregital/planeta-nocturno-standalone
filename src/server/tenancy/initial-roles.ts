import 'server-only';

import { type NodePgDatabase } from 'drizzle-orm/node-postgres';

import { accessRole, accessRolePermission } from '@/drizzle/schema';
import { deriveLegacyRole } from '@/lib/rbac/permissions';
import { toAssignablePermissions } from '@/lib/rbac/role-share';

export type InitialRole = {
  name: string;
  description: string | null;
  permissions: readonly string[];
};

/**
 * Crea en la base de una plataforma los roles de las plantillas elegidas.
 * Un rol con el nombre de uno que ya existe (p. ej. uno de sistema) se saltea.
 * Devuelve los nombres salteados.
 */
export async function createInitialRoles(
  db: NodePgDatabase,
  roles: readonly InitialRole[],
) {
  const skipped: string[] = [];

  await db.transaction(async (tx) => {
    for (const role of roles) {
      const permissions = toAssignablePermissions(role.permissions);
      const [created] = await tx
        .insert(accessRole)
        .values({
          name: role.name.trim(),
          description: role.description,
          baseRole: deriveLegacyRole(permissions),
        })
        .onConflictDoNothing()
        .returning({ id: accessRole.id });

      if (!created) {
        skipped.push(role.name);
        continue;
      }

      if (permissions.length > 0) {
        await tx.insert(accessRolePermission).values(
          permissions.map((permission) => ({
            roleId: created.id,
            permission,
          })),
        );
      }
    }
  });

  return { skipped };
}
