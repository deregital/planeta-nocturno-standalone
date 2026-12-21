import { type Route } from 'next';
import Link from 'next/link';

import RoleTemplateForm from '@/app/control/(protected)/role-templates/template-form';
import { Button } from '@/components/ui/button';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';

export default async function NewRoleTemplatePage() {
  await requirePermissionOrRedirect(
    'role_templates:manage',
    '/role-templates' as Route,
  );

  return (
    <div className='space-y-6'>
      <Button asChild variant='ghost'>
        <Link href={'/role-templates' as Route}>← Volver</Link>
      </Button>
      <div>
        <p className='text-sm font-medium text-accent'>Roles de plataformas</p>
        <h1 className='text-2xl font-bold text-gray-900 sm:text-3xl'>
          Nueva plantilla
        </h1>
      </div>
      <RoleTemplateForm />
    </div>
  );
}
