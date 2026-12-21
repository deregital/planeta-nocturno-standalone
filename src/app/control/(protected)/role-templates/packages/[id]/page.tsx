import { type Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import RolePackageForm from '@/app/control/(protected)/role-templates/package-form';
import { Button } from '@/components/ui/button';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  listRolePackages,
  listRoleTemplates,
} from '@/server/control/role-templates';

export default async function EditRolePackagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePermissionOrRedirect(
    'role_templates:manage',
    '/role-templates' as Route,
  );
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const [templates, packages] = await Promise.all([
    listRoleTemplates(),
    listRolePackages(),
  ]);
  const rolePackage = packages.find((item) => item.id === id);
  if (!rolePackage) notFound();

  return (
    <div className='space-y-6'>
      <Button asChild variant='ghost'>
        <Link href={'/role-templates' as Route}>← Volver</Link>
      </Button>
      <div className='min-w-0'>
        <p className='text-sm font-medium text-accent'>Roles de plataformas</p>
        <h1 className='text-2xl font-bold break-words text-gray-900 sm:text-3xl'>
          Editar {rolePackage.name}
        </h1>
      </div>
      <RolePackageForm
        templates={templates}
        initialValues={{
          id: rolePackage.id,
          name: rolePackage.name,
          description: rolePackage.description ?? '',
          isDefault: rolePackage.isDefault,
          templateIds: rolePackage.templateIds,
        }}
      />
    </div>
  );
}
