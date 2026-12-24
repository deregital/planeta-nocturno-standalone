'use client';

import { type Route } from 'next';
import Link from 'next/link';
import { useActionState, useState } from 'react';

import {
  type RolePackageFormState,
  type RolePackageFormValues,
  saveRolePackage,
} from '@/app/control/(protected)/role-templates/actions';
import { FieldError } from '@/app/control/(protected)/role-templates/template-form';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_NAME_MAX_LENGTH,
} from '@/lib/rbac/role-share';

export default function RolePackageForm({
  templates,
  initialValues,
}: {
  templates: { id: string; name: string; description: string | null }[];
  initialValues?: RolePackageFormValues;
}) {
  const [state, action, pending] = useActionState<
    RolePackageFormState,
    FormData
  >(saveRolePackage, {});
  const values: RolePackageFormValues = {
    name: '',
    description: '',
    isDefault: false,
    templateIds: [],
    ...initialValues,
    ...state.values,
  };
  const [selected, setSelected] = useState<string[]>(values.templateIds);

  function toggle(id: string, checked: boolean) {
    setSelected((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id),
    );
  }

  return (
    <form action={action} className='space-y-6'>
      {values.id && <input type='hidden' name='id' value={values.id} />}
      {selected.map((id) => (
        <input key={id} type='hidden' name='templateIds' value={id} />
      ))}

      <fieldset className='grid gap-5 rounded-xl border border-stroke bg-white p-4 sm:p-6 md:grid-cols-2'>
        <legend className='px-2 text-lg font-semibold'>Plantilla</legend>

        <div className='space-y-1'>
          <Label htmlFor='name'>Nombre</Label>
          <Input
            id='name'
            name='name'
            defaultValue={values.name}
            maxLength={ROLE_NAME_MAX_LENGTH}
            required
            placeholder='ej. Boliche'
            aria-invalid={Boolean(state.errors?.name)}
          />
          <FieldError message={state.errors?.name} />
        </div>

        <label className='flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-stroke p-3 md:self-end'>
          <span className='flex min-w-0 flex-col'>
            <span className='text-sm font-medium'>Predeterminada</span>
            <span className='text-xs text-gray-600'>
              Viene elegido al crear una plataforma.
            </span>
          </span>
          <Switch name='isDefault' defaultChecked={values.isDefault} />
        </label>

        <div className='space-y-1 md:col-span-2'>
          <Label htmlFor='description'>Descripción</Label>
          <Textarea
            id='description'
            name='description'
            defaultValue={values.description}
            maxLength={ROLE_DESCRIPTION_MAX_LENGTH}
            placeholder='Para qué tipo de plataforma sirve'
            aria-invalid={Boolean(state.errors?.description)}
          />
          <FieldError message={state.errors?.description} />
        </div>
      </fieldset>

      <fieldset className='flex min-w-0 flex-col gap-3 rounded-xl border border-stroke bg-white p-4 sm:p-6'>
        <legend className='px-2 text-lg font-semibold'>
          Roles de plataforma ({selected.length})
        </legend>
        <FieldError message={state.errors?.templateIds} />
        <div className='grid gap-2 md:grid-cols-2'>
          {templates.map((template) => (
            <label
              key={template.id}
              className='flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-stroke p-3 hover:bg-accent-ultra-light'
            >
              <Checkbox
                className='mt-0.5'
                checked={selected.includes(template.id)}
                onCheckedChange={(checked) =>
                  toggle(template.id, checked === true)
                }
              />
              <span className='flex min-w-0 flex-col'>
                <span className='text-sm font-medium break-words'>
                  {template.name}
                </span>
                {template.description && (
                  <span className='text-xs break-words text-gray-600'>
                    {template.description}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {state.errors?.general && (
        <p className='text-sm font-medium text-red-600'>
          {state.errors.general}
        </p>
      )}

      <div className='flex flex-wrap gap-2'>
        <Button type='submit' loading={pending}>
          {values.id ? 'Guardar cambios' : 'Crear plantilla'}
        </Button>
        <Button asChild type='button' variant='outline'>
          <Link href={'/role-templates' as Route}>Cancelar</Link>
        </Button>
      </div>
    </form>
  );
}
