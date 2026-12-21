import { type Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import RoleTemplateForm from '@/app/control/(protected)/role-templates/template-form';
import { Button } from '@/components/ui/button';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';
import { getRoleTemplate } from '@/server/control/role-templates';

export default async function EditRoleTemplatePage({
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

  const template = await getRoleTemplate(id);
  if (!template) notFound();

  return (
    <div className='space-y-6'>
      <Button asChild variant='ghost'>
        <Link href={'/role-templates' as Route}>← Volver</Link>
      </Button>
      <div className='min-w-0'>
        <p className='text-sm font-medium text-accent'>Roles de plataformas</p>
        <h1 className='text-2xl font-bold break-words text-gray-900 sm:text-3xl'>
          Editar {template.name}
        </h1>
        <p className='mt-1 text-sm text-gray-600'>
          Los cambios se aplican a las plataformas que se creen desde ahora.
        </p>
      </div>
      <RoleTemplateForm
        initialValues={{
          id: template.id,
          name: template.name,
          description: template.description ?? '',
          permissions: template.permissions,
        }}
      />
    </div>
  );
}
