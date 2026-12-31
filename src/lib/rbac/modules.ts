import type { Edition } from '@/editions/types';

import {
  getPermissionAncestors,
  hasPermission,
  normalizePermissions,
  type TenantPermission,
} from '@/lib/rbac/permissions';

/**
 * Módulos que una edition puede apagar, con el permiso del que cuelgan: al
 * apagarlo se van también los que dependen de él.
 */
const MODULE_ROOTS = {
  workboard: 'marketing:read',
  raffles: 'tickets:raffle',
  folders: 'events:folders_read',
} as const satisfies Record<string, TenantPermission>;

export type ModuleId = keyof typeof MODULE_ROOTS;

type EditionModules = Pick<Edition, 'modulesOff' | 'organizerDatabase'>;

/** Si el permiso existe en la edition: si no, no se muestra ni se otorga. */
export function isPermissionOffered(
  permission: TenantPermission,
  edition: EditionModules,
) {
  const chain = [permission, ...getPermissionAncestors(permission)];
  return !edition.modulesOff.some((id) => chain.includes(MODULE_ROOTS[id]));
}

/** Lo que alguien puede hacer: los permisos de su rol menos lo apagado. */
export function getEffectivePermissions(
  rolePermissions: readonly TenantPermission[],
  edition: EditionModules,
): TenantPermission[] {
  // Quien ve la base de toda la plataforma no es sólo organizador: la conserva.
  const hidesDatabase =
    !edition.organizerDatabase &&
    hasPermission(rolePermissions, 'organizer:act') &&
    !hasPermission(rolePermissions, 'database:read_all');

  return rolePermissions.filter(
    (permission) =>
      isPermissionOffered(permission, edition) &&
      !(hidesDatabase && permission.startsWith('database:')),
  );
}

/**
 * Permisos a guardar al editar un rol. Lo apagado no se ve en el editor, así
 * que se conserva tal como estaba, salvo que hayan sacado el permiso del que
 * depende.
 */
export function mergeRolePermissions(
  selected: readonly TenantPermission[],
  current: readonly TenantPermission[],
  edition: EditionModules,
): TenantPermission[] {
  const offered = selected.filter((permission) =>
    isPermissionOffered(permission, edition),
  );
  const kept = current.filter(
    (permission) =>
      !isPermissionOffered(permission, edition) &&
      getPermissionAncestors(permission).every(
        (ancestor) =>
          !isPermissionOffered(ancestor, edition) || offered.includes(ancestor),
      ),
  );
  return normalizePermissions([...offered, ...kept]);
}
