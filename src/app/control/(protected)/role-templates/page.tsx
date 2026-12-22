import { Pencil, Plus } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';

import DeleteTemplateItemButton from '@/app/control/(protected)/role-templates/delete-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  listRolePackages,
  listRoleTemplates,
} from '@/server/control/role-templates';

export default async function RoleTemplatesPage() {
  const { permissions } = await requirePermissionOrRedirect(
    'role_templates:read',
    '/' as Route,
  );
  const canManage = permissions.includes('role_templates:manage');

  const [templates, packages] = await Promise.all([
    listRoleTemplates(),
    listRolePackages(),
  ]);
  const templateNames = new Map(templates.map((item) => [item.id, item.name]));
  const packageCount = new Map<string, number>();
  for (const item of packages) {
    for (const id of item.templateIds) {
      packageCount.set(id, (packageCount.get(id) ?? 0) + 1);
    }
  }

  return (
    <div className='min-w-0 space-y-8'>
      <div className='min-w-0'>
        <p className='text-sm font-medium text-accent'>Panel central</p>
        <h1 className='text-2xl font-bold text-gray-900 sm:text-3xl'>
          Plantillas
        </h1>
        <p className='mt-1 text-sm text-gray-600'>
          Las plataformas nuevas arrancan con los roles de la plantilla que
          elijas al crearlas. Editar una plantilla o un rol no cambia las
          plataformas que ya existen.
        </p>
      </div>

      <section className='min-w-0 space-y-3'>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'>
          <div className='min-w-0'>
            <h2 className='text-xl font-semibold text-gray-900'>Plantillas</h2>
            <p className='text-sm text-gray-600'>
              Grupos de roles de plataforma que se eligen de una vez.
            </p>
          </div>
          {canManage && templates.length > 0 && (
            <Button asChild className='w-full sm:w-auto'>
              <Link href={'/role-templates/packages/new' as Route}>
                <Plus />
                Nueva plantilla
              </Link>
            </Button>
          )}
        </div>

        <div className='min-w-0 overflow-clip rounded-xl border border-stroke bg-white shadow-sm'>
          {packages.length === 0 ? (
            <p className='p-6 text-sm text-gray-600'>
              {templates.length === 0
                ? 'Primero creá los roles que va a agrupar.'
                : 'Todavía no hay plantillas.'}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Plantilla</TableHead>
                  <TableHead>Roles</TableHead>
                  {canManage && <TableHead>Acciones</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {packages.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className='align-top font-medium'>
                      <div className='flex flex-wrap items-center gap-2'>
                        {item.name}
                        {item.isDefault && <Badge>Predeterminada</Badge>}
                      </div>
                      {item.description && (
                        <p className='mt-1 max-w-xs text-xs font-normal whitespace-normal text-gray-600'>
                          {item.description}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className='align-top'>
                      <div className='flex max-w-md flex-wrap gap-1'>
                        {item.templateIds.map((id) => (
                          <Badge key={id} variant='outline'>
                            {templateNames.get(id)}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    {canManage && (
                      <TableCell className='align-top'>
                        <div className='flex items-center gap-1'>
                          <Button
                            asChild
                            variant='ghost'
                            size='icon'
                            aria-label={`Editar ${item.name}`}
                            title='Editar'
                          >
                            <Link
                              href={
                                `/role-templates/packages/${item.id}` as Route
                              }
                            >
                              <Pencil />
                            </Link>
                          </Button>
                          <DeleteTemplateItemButton
                            kind='package'
                            id={item.id}
                            name={item.name}
                          />
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>

      <section className='min-w-0 space-y-3'>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'>
          <div className='min-w-0'>
            <h2 className='text-xl font-semibold text-gray-900'>
              Roles de plataforma
            </h2>
            <p className='text-sm text-gray-600'>
              Se agrupan en plantillas o se eligen sueltos al crear una
              plataforma.
            </p>
          </div>
          {canManage && (
            <Button asChild className='w-full sm:w-auto'>
              <Link href={'/role-templates/new' as Route}>
                <Plus />
                Nuevo rol
              </Link>
            </Button>
          )}
        </div>

        <div className='min-w-0 overflow-clip rounded-xl border border-stroke bg-white shadow-sm'>
          {templates.length === 0 ? (
            <p className='p-6 text-sm text-gray-600'>
              Todavía no hay roles de plataforma.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Rol</TableHead>
                  <TableHead>Permisos</TableHead>
                  <TableHead>Plantillas</TableHead>
                  {canManage && <TableHead>Acciones</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className='align-top font-medium'>
                      {item.name}
                      {item.description && (
                        <p className='mt-1 max-w-xs text-xs font-normal whitespace-normal text-gray-600'>
                          {item.description}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className='align-top'>
                      {item.permissions.length}
                    </TableCell>
                    <TableCell className='align-top'>
                      {packageCount.get(item.id) ?? 0}
                    </TableCell>
                    {canManage && (
                      <TableCell className='align-top'>
                        <div className='flex items-center gap-1'>
                          <Button
                            asChild
                            variant='ghost'
                            size='icon'
                            aria-label={`Editar ${item.name}`}
                            title='Editar'
                          >
                            <Link href={`/role-templates/${item.id}` as Route}>
                              <Pencil />
                            </Link>
                          </Button>
                          <DeleteTemplateItemButton
                            kind='template'
                            id={item.id}
                            name={item.name}
                            packageCount={packageCount.get(item.id) ?? 0}
                          />
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>
    </div>
  );
}
