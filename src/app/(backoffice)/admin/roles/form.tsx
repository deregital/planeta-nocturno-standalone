'use client';

import { Loader2 } from 'lucide-react';
import { type Route } from 'next';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { PermissionMatrix } from '@/components/rbac/PermissionMatrix';
import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { useOfferedPermissions } from '@/components/rbac/useOfferedPermissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { isCapability, type TenantPermission } from '@/lib/rbac/permissions';
import { trpc } from '@/server/trpc/client';

export type RoleFormValues = {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: TenantPermission[];
};

const ROLES_PATH = '/admin/roles' as Route;

export default function RoleForm({
  mode,
  initialValues,
}: {
  mode: 'create' | 'edit';
  initialValues?: RoleFormValues;
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const offered = useOfferedPermissions();

  const [name, setName] = useState(initialValues?.name ?? '');
  const [description, setDescription] = useState(
    initialValues?.description ?? '',
  );
  const [selected, setSelected] = useState<TenantPermission[]>(
    initialValues?.permissions ?? [],
  );

  const initialPermissions = useMemo(
    () => new Set(initialValues?.permissions ?? []),
    [initialValues?.permissions],
  );

  const canGrant = (permission: TenantPermission) =>
    can(permission) ||
    initialPermissions.has(permission) ||
    isCapability(permission);

  const onSuccess = () => {
    toast.success(
      mode === 'create'
        ? 'Rol creado correctamente'
        : 'Rol actualizado correctamente',
    );
    router.push(ROLES_PATH);
    router.refresh();
  };
  const onError = (error: { message: string }) => {
    toast.error(error.message);
  };

  const createRole = trpc.accessRole.create.useMutation({ onSuccess, onError });
  const updateRole = trpc.accessRole.update.useMutation({ onSuccess, onError });
  const isPending = createRole.isPending || updateRole.isPending;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!name.trim()) {
      toast.error('El nombre es requerido');
      return;
    }

    if (mode === 'create') {
      createRole.mutate({ name, description, permissions: selected });
    } else if (initialValues) {
      updateRole.mutate({
        id: initialValues.id,
        name,
        description,
        permissions: selected,
      });
    }
  }

  return (
    <form onSubmit={handleSubmit} className='flex flex-col gap-6'>
      <fieldset className='grid gap-5 rounded-xl border border-stroke bg-white p-6 md:grid-cols-2'>
        <legend className='px-2 text-lg font-semibold'>Rol</legend>

        <div className='flex flex-col gap-1'>
          <Label htmlFor='name'>Nombre</Label>
          <Input
            id='name'
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={60}
            disabled={initialValues?.isSystem}
            placeholder='ej. Boletería sin reportes'
          />
          {initialValues?.isSystem && (
            <p className='text-xs text-muted-foreground'>
              El nombre de los roles de sistema no se puede cambiar.
            </p>
          )}
        </div>

        <div className='flex flex-col gap-1 md:col-span-2'>
          <Label htmlFor='description'>Descripción</Label>
          <Textarea
            id='description'
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={240}
            placeholder='Breve descripción de qué puede hacer este rol'
          />
        </div>
      </fieldset>

      <fieldset className='flex flex-col gap-5 rounded-xl border border-stroke bg-white p-6'>
        <legend className='px-2 text-lg font-semibold'>
          Permisos ({selected.length})
        </legend>
        <p className='text-sm text-muted-foreground'>
          Activar un permiso activa también los permisos de los que depende;
          desactivarlo desactiva los que dependen de él. Las capacidades indican
          qué es el usuario dentro del negocio (por ejemplo, organizador) y
          habilitan los permisos que dependen de ellas.
        </p>

        <PermissionMatrix
          selected={selected}
          onChange={setSelected}
          canGrant={canGrant}
          offered={offered}
        />
      </fieldset>

      <div className='flex gap-2'>
        <Button type='submit' disabled={isPending}>
          {isPending && <Loader2 className='animate-spin' />}
          {mode === 'create' ? 'Crear rol' : 'Guardar cambios'}
        </Button>
        <Button
          type='button'
          variant='outline'
          onClick={() => router.push(ROLES_PATH)}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}
