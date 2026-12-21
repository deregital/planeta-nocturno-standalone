import { type Route } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import RolePackageForm from '@/app/control/(protected)/role-templates/package-form';
import { Button } from '@/components/ui/button';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';
import { listRoleTemplates } from '@/server/control/role-templates';

export default async function NewRolePackagePage() {
  await requirePermissionOrRedirect(
    'role_templates:manage',
    '/role-templates' as Route,
  );
  const templates = await listRoleTemplates();
  if (templates.length === 0) redirect('/role-templates' as Route);

  return (
    <div className='space-y-6'>
      <Button asChild variant='ghost'>
        <Link href={'/role-templates' as Route}>← Volver</Link>
      </Button>
      <div>
        <p className='text-sm font-medium text-accent'>Roles de plataformas</p>
        <h1 className='text-2xl font-bold text-gray-900 sm:text-3xl'>
          Nuevo paquete
        </h1>
      </div>
      <RolePackageForm templates={templates} />
    </div>
  );
}
