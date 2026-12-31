'use client';

import { useMemo } from 'react';

import { useInstance } from '@/components/instance/InstanceProvider';
import { EDITIONS } from '@/editions/registry';
import { isPermissionOffered } from '@/lib/rbac/modules';
import { TENANT_PERMISSIONS } from '@/lib/rbac/permissions';

/** Permisos que existen en la edition de la plataforma, para el editor de roles. */
export function useOfferedPermissions() {
  const { edition } = useInstance();
  return useMemo(
    () =>
      TENANT_PERMISSIONS.filter((permission) =>
        isPermissionOffered(permission, EDITIONS[edition]),
      ),
    [edition],
  );
}
