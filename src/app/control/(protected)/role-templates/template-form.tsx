'use client';

import { ClipboardPaste } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import { toast } from 'sonner';

import {
  type RoleTemplateFormState,
  type RoleTemplateFormValues,
  saveRoleTemplate,
} from '@/app/control/(protected)/role-templates/actions';
import { PermissionMatrix } from '@/components/rbac/PermissionMatrix';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { type TenantPermission } from '@/lib/rbac/permissions';
import {
  parseRoleShare,
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_NAME_MAX_LENGTH,
  toAssignablePermissions,
} from '@/lib/rbac/role-share';

export default function RoleTemplateForm({
  initialValues,
}: {
  initialValues?: RoleTemplateFormValues;
}) {
  const [state, action, pending] = useActionState<
    RoleTemplateFormState,
    FormData
  >(saveRoleTemplate, {});
  const values = {
    name: '',
    description: '',
    permissions: [] as string[],
    ...initialValues,
    ...state.values,
  };

  const [name, setName] = useState(values.name);
  const [description, setDescription] = useState(values.description);
  const [selected, setSelected] = useState<TenantPermission[]>(
    toAssignablePermissions(values.permissions),
  );

  async function handlePasteRole() {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      toast.error(
        'No se pudo leer lo copiado. Revisá los permisos del navegador.',
      );
      return;
    }

    const parsed = parseRoleShare(text);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    setName(parsed.role.name);
    setDescription(parsed.role.description ?? '');
    setSelected(parsed.role.permissions);
    toast.success(`Cargaste el rol ${parsed.role.name}`, {
      description:
        parsed.ignored.length > 0
          ? `Se ignoraron ${parsed.ignored.length} permiso(s) que no existen.`
          : 'Revisalo y guardalo.',
    });
  }

  return (
    <form action={action} className='space-y-6'>
      {values.id && <input type='hidden' name='id' value={values.id} />}
      {selected.map((permission) => (
        <input
          key={permission}
          type='hidden'
          name='permissions'
          value={permission}
        />
      ))}

      <fieldset className='grid gap-5 rounded-xl border border-stroke bg-white p-4 sm:p-6 md:grid-cols-2'>
        <legend className='px-2 text-lg font-semibold'>
          Rol de plataforma
        </legend>

        <div className='flex flex-col gap-2 rounded-lg bg-accent-ultra-light p-3 text-sm md:col-span-2'>
          <p>
            ¿Ya tenés el rol armado en una plataforma? Copialo desde Roles y
            permisos y pegalo acá.
          </p>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='self-start'
            onClick={handlePasteRole}
          >
            <ClipboardPaste />
            Pegar rol copiado
          </Button>
        </div>

        <div className='space-y-1'>
          <Label htmlFor='name'>Nombre</Label>
          <Input
            id='name'
            name='name'
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={ROLE_NAME_MAX_LENGTH}
            required
            placeholder='ej. Boletería sin reportes'
            aria-invalid={Boolean(state.errors?.name)}
          />
          <FieldError message={state.errors?.name} />
        </div>

        <div className='space-y-1 md:col-span-2'>
          <Label htmlFor='description'>Descripción</Label>
          <Textarea
            id='description'
            name='description'
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={ROLE_DESCRIPTION_MAX_LENGTH}
            placeholder='Qué hace quien tiene este rol'
            aria-invalid={Boolean(state.errors?.description)}
          />
          <FieldError message={state.errors?.description} />
        </div>
      </fieldset>

      <fieldset className='flex min-w-0 flex-col gap-5 rounded-xl border border-stroke bg-white p-4 sm:p-6'>
        <legend className='px-2 text-lg font-semibold'>
          Permisos ({selected.length})
        </legend>
        <p className='text-sm text-gray-600'>
          Activar un permiso activa también los permisos de los que depende;
          desactivarlo desactiva los que dependen de él.
        </p>
        <PermissionMatrix selected={selected} onChange={setSelected} />
      </fieldset>

      {state.errors?.general && (
        <p className='text-sm font-medium text-red-600'>
          {state.errors.general}
        </p>
      )}

      <div className='flex flex-wrap gap-2'>
        <Button type='submit' loading={pending}>
          {values.id ? 'Guardar cambios' : 'Crear rol'}
        </Button>
        <Button asChild type='button' variant='outline'>
          <Link href={'/role-templates' as Route}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}

export function FieldError({ message }: { message?: string }) {
  return message ? (
    <p className='text-sm font-medium text-red-600'>{message}</p>
  ) : null;
}
