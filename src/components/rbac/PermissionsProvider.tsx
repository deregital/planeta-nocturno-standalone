'use client';

import { createContext, useContext, useMemo } from 'react';

import {
  hasAnyPermission,
  hasPermission,
  type TenantPermission,
} from '@/lib/rbac/permissions';
import { type NavFlags } from '@/lib/rbac/navigation';

type PermissionsContextValue = {
  roleName: string | null;
  permissions: ReadonlySet<TenantPermission>;
  /** Datos del usuario que, además de los permisos, deciden el menú. */
  navFlags: NavFlags;
};

const EMPTY_FLAGS: NavFlags = {};

const PermissionsContext = createContext<PermissionsContextValue>({
  roleName: null,
  permissions: new Set(),
  navFlags: EMPTY_FLAGS,
});

export function PermissionsProvider({
  roleName,
  permissions,
  navFlags = EMPTY_FLAGS,
  children,
}: {
  roleName: string | null;
  permissions: readonly TenantPermission[];
  navFlags?: NavFlags;
  children: React.ReactNode;
}) {
  // Del servidor llega un objeto nuevo en cada render: se compara por valor.
  const contacts = navFlags.contacts === true;
  const databaseHidden = navFlags.databaseHidden === true;
  const value = useMemo(
    () => ({
      roleName,
      permissions: new Set(permissions),
      navFlags: { contacts, databaseHidden },
    }),
    [roleName, permissions, contacts, databaseHidden],
  );

  return (
    <PermissionsContext.Provider value={value}>
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions() {
  const { roleName, permissions, navFlags } = useContext(PermissionsContext);

  return useMemo(
    () => ({
      roleName,
      permissions,
      navFlags,
      can: (permission: TenantPermission) =>
        hasPermission(permissions, permission),
      canAny: (required: readonly TenantPermission[]) =>
        hasAnyPermission(permissions, required),
      canAll: (required: readonly TenantPermission[]) =>
        required.every((permission) => hasPermission(permissions, permission)),
    }),
    [roleName, permissions, navFlags],
  );
}

export function useCan(permission: TenantPermission) {
  return usePermissions().can(permission);
}
