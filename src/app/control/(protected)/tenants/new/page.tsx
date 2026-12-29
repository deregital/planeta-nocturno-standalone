import { and, eq, isNull } from 'drizzle-orm';
import { type Route } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import TenantForm from '@/app/control/(protected)/tenants/new/form';
import { Button } from '@/components/ui/button';
import { getControlDb } from '@/db/control/client';
import { tenants } from '@/db/control/schema';
import { parseEdition } from '@/editions/registry';
import { requirePermissionOrRedirect } from '@/server/control/can-manage-tenants';
import {
  getTenantInitialRoleIds,
  listRolePackages,
  listRoleTemplates,
} from '@/server/control/role-templates';
import { tenantVisibilityFilter } from '@/server/control/tenant-access';

export const maxDuration = 60;

export default async function NewTenantPage({
  searchParams,
}: {
  searchParams: Promise<{ retry?: string }>;
}) {
  const { permissions, session } = await requirePermissionOrRedirect(
    'tenants:create',
    '/' as Route,
  );
  const retryParam = (await searchParams).retry;
  const retryId = Number(retryParam);
  if (retryParam && (!Number.isInteger(retryId) || retryId <= 0)) notFound();

  const retryTenant = retryParam
    ? await getRetryTenant(retryId, session.user.id, permissions)
    : null;
  if (retryParam && !retryTenant) notFound();

  const [templates, packages, retryRoleTemplateIds] = await Promise.all([
    listRoleTemplates(),
    listRolePackages(),
    retryTenant ? getTenantInitialRoleIds(retryTenant.id) : undefined,
  ]);

  return (
    <div className='space-y-6'>
      <Button asChild variant='ghost'>
        <Link href='/'>← Volver</Link>
      </Button>

      <div>
        <p className='text-sm font-medium text-accent'>
          Gestión de plataformas
        </p>
        <h1 className='text-3xl font-bold text-gray-900'>
          {retryTenant ? `Reintentar ${retryTenant.name}` : 'Nueva plataforma'}
        </h1>
      </div>

      <TenantForm
        rootDomain={process.env.ROOT_DOMAIN ?? ''}
        roleOptions={{
          templates: templates.map(({ id, name, description }) => ({
            id,
            name,
            description,
          })),
          packages,
        }}
        initialRoleTemplateIds={retryRoleTemplateIds}
        initialValues={
          retryTenant
            ? {
                tenantId: String(retryTenant.id),
                customId: retryTenant.customId ?? '',
                name: retryTenant.name,
                comments: retryTenant.comments ?? '',
                slug: retryTenant.slug,
                description: retryTenant.description ?? '',
                contactEmail: retryTenant.contactEmail ?? '',
                faviconUrl: retryTenant.faviconUrl ?? '',
                hue: String(retryTenant.hue ?? 200),
                saturation: String(retryTenant.saturation ?? 100),
                edition: parseEdition(retryTenant.edition),
              }
            : undefined
        }
      />
    </div>
  );
}

async function getRetryTenant(
  id: number,
  adminId: string,
  permissions: Parameters<typeof tenantVisibilityFilter>[1],
) {
  const [tenant] = await getControlDb()
    .select({
      id: tenants.id,
      customId: tenants.customId,
      name: tenants.name,
      comments: tenants.comments,
      slug: tenants.slug,
      description: tenants.description,
      contactEmail: tenants.contactEmail,
      faviconUrl: tenants.faviconUrl,
      hue: tenants.hue,
      saturation: tenants.saturation,
      edition: tenants.edition,
    })
    .from(tenants)
    .where(
      and(
        eq(tenants.id, id),
        eq(tenants.status, 'failed'),
        isNull(tenants.databaseName),
        tenantVisibilityFilter(adminId, permissions),
      ),
    )
    .limit(1);

  return tenant ?? null;
}
