'use client';

import { type Route } from 'next';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const NO_PACKAGE = 'none';

export type InitialRolesOptions = {
  templates: { id: string; name: string; description: string | null }[];
  packages: {
    id: string;
    name: string;
    isDefault: boolean;
    templateIds: string[];
  }[];
};

function sameSet(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((item) => b.includes(item));
}

/** Roles de plataforma que se crean en la base de la plataforma nueva. */
export default function InitialRolesField({
  options,
  initialTemplateIds,
}: {
  options: InitialRolesOptions;
  /** Selección previa (al reintentar o tras un error); sin ella, la plantilla predeterminada. */
  initialTemplateIds?: string[];
}) {
  const { templates, packages } = options;
  const defaultPackage = packages.find((item) => item.isDefault);

  const [selected, setSelected] = useState<string[]>(
    initialTemplateIds ?? defaultPackage?.templateIds ?? [],
  );
  const [packageId, setPackageId] = useState<string>(() => {
    const match =
      initialTemplateIds === undefined
        ? defaultPackage
        : packages.find((item) =>
            sameSet(item.templateIds, initialTemplateIds),
          );
    return match?.id ?? NO_PACKAGE;
  });

  const currentPackage = packages.find((item) => item.id === packageId);
  const customized =
    currentPackage !== undefined &&
    !sameSet(currentPackage.templateIds, selected);

  function handlePackageChange(value: string) {
    setPackageId(value);
    const next = packages.find((item) => item.id === value);
    setSelected(next ? next.templateIds : []);
  }

  function toggle(id: string, checked: boolean) {
    setSelected((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id),
    );
  }

  return (
    <fieldset className='flex min-w-0 flex-col gap-4 rounded-xl border border-stroke bg-white p-4 sm:p-6'>
      <legend className='px-2 text-lg font-semibold'>Roles iniciales</legend>
      {selected.map((id) => (
        <input key={id} type='hidden' name='roleTemplateIds' value={id} />
      ))}

      {templates.length === 0 ? (
        <p className='text-sm text-gray-600'>
          La plataforma arranca solo con los roles de sistema. Para que nazca
          con otros, creá roles y plantillas en{' '}
          <Link
            href={'/role-templates' as Route}
            className='font-medium text-accent underline'
          >
            Plantillas
          </Link>
          .
        </p>
      ) : (
        <>
          <p className='text-sm text-gray-600'>
            Además de los roles de sistema, la plataforma se crea con estos
            roles. Después se pueden editar desde la plataforma.
          </p>

          {packages.length > 0 && (
            <div className='flex max-w-sm flex-col gap-1'>
              <Label htmlFor='role-package'>Plantilla</Label>
              <Select value={packageId} onValueChange={handlePackageChange}>
                <SelectTrigger id='role-package' className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PACKAGE}>Sin plantilla</SelectItem>
                  {packages.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                      {item.isDefault ? ' (predeterminada)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {customized && (
                <p className='text-xs text-gray-600'>
                  Cambiaste los roles de la plantilla: se crean los marcados.
                </p>
              )}
            </div>
          )}

          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-sm font-medium'>
              Roles de plataforma ({selected.length})
            </span>
            {selected.length === 0 && (
              <Badge variant='outline'>Solo roles de sistema</Badge>
            )}
          </div>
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
        </>
      )}
    </fieldset>
  );
}
