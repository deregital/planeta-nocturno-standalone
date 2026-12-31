'use client';

import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  getPermissionDefinition,
  getPermissionDepth,
  groupPermissionsByModule,
  isCapability,
  type TenantPermission,
  togglePermission,
} from '@/lib/rbac/permissions';
import { cn } from '@/lib/utils';

/**
 * Permisos de un rol de plataforma agrupados por módulo, con interruptores.
 * Activar un permiso activa sus ancestros; desactivarlo apaga sus descendientes.
 */
export function PermissionMatrix({
  selected,
  onChange,
  canGrant = () => true,
  offered,
}: {
  selected: TenantPermission[];
  onChange: (next: TenantPermission[]) => void;
  /** Un permiso no otorgable queda deshabilitado si no está activo. */
  canGrant?: (permission: TenantPermission) => boolean;
  /** Permisos que se muestran. Sin esto, todos. */
  offered?: readonly TenantPermission[];
}) {
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const permissionGroups = useMemo(
    () => groupPermissionsByModule(offered),
    [offered],
  );

  function handleToggleModule(
    permissions: TenantPermission[],
    enabled: boolean,
  ) {
    onChange(
      permissions
        .filter((permission) => !enabled || canGrant(permission))
        .reduce(
          (acc, permission) => togglePermission(acc, permission, enabled),
          selected,
        ),
    );
  }

  return (
    <>
      {permissionGroups.map((group) => {
        const grantable = group.permissions.filter(canGrant);
        const allSelected =
          grantable.length > 0 &&
          grantable.every((permission) => selectedSet.has(permission));

        return (
          <section key={group.module} className='flex flex-col gap-3'>
            <div className='flex items-center justify-between gap-3 border-b border-stroke pb-2'>
              <h3 className='text-sm font-semibold'>{group.label}</h3>
              <label className='flex cursor-pointer items-center gap-2 text-xs text-muted-foreground'>
                <span>Todos</span>
                <Switch
                  checked={allSelected}
                  disabled={grantable.length === 0}
                  onCheckedChange={(checked) =>
                    handleToggleModule(group.permissions, checked)
                  }
                />
              </label>
            </div>
            <div className='flex flex-col gap-2'>
              {group.permissions.map((permission) => {
                const definition = getPermissionDefinition(permission);
                const checked = selectedSet.has(permission);
                const disabled = !checked && !canGrant(permission);
                return (
                  <label
                    key={permission}
                    style={{
                      marginLeft: `${getPermissionDepth(permission) * 1.5}rem`,
                    }}
                    className={cn(
                      'flex min-w-0 items-center justify-between gap-3 rounded-lg border border-stroke p-3',
                      checked && 'bg-accent-ultra-light',
                      disabled
                        ? 'cursor-not-allowed opacity-60'
                        : 'cursor-pointer hover:bg-accent-ultra-light',
                    )}
                    title={
                      disabled
                        ? 'No podés otorgar un permiso que no tenés'
                        : undefined
                    }
                  >
                    <span className='flex min-w-0 flex-col'>
                      <span className='flex flex-wrap items-center gap-2 text-sm font-medium'>
                        {definition.label}
                        {isCapability(permission) && (
                          <Badge variant='outline'>Capacidad</Badge>
                        )}
                      </span>
                      {definition.description && (
                        <span className='text-xs text-muted-foreground'>
                          {definition.description}
                        </span>
                      )}
                    </span>
                    <Switch
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(value) =>
                        onChange(togglePermission(selected, permission, value))
                      }
                    />
                  </label>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
