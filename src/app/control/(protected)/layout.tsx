import { type Route } from 'next';
import { redirect } from 'next/navigation';

import ControlHeader from '@/components/control/ControlHeader';
import { auth, hasStaleControlSession, signOut } from '@/server/auth';
import { getControlAdminPermissions } from '@/server/control/can-manage-tenants';
import { getControlLandingPath } from '@/server/control/landing-path';

export default async function ProtectedControlLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session || session.user.role !== 'CONTROL_ADMIN') {
    if (await hasStaleControlSession()) redirect('/session-expired' as Route);
    redirect('/login');
  }

  const permissions = (await getControlAdminPermissions()) ?? [];
  const canReadTenants =
    permissions.includes('tenants:read') ||
    permissions.includes('tenants:read_all');
  const canReadAdmins = permissions.includes('admins:read');
  const canReadRoles = permissions.includes('roles:read');
  const canReadRoleTemplates = permissions.includes('role_templates:read');

  if (
    !canReadTenants &&
    !canReadAdmins &&
    !canReadRoles &&
    !canReadRoleTemplates
  ) {
    redirect('/session-expired' as Route);
  }

  const homeHref = await getControlLandingPath(permissions);

  async function signOutAction() {
    'use server';
    await signOut({ redirectTo: '/login' });
  }

  return (
    <div className='min-h-screen overflow-x-clip bg-gray-50'>
      <ControlHeader
        homeHref={homeHref}
        userName={session.user.name}
        userId={session.user.id}
        userEmail={session.user.email}
        userRole={session.user.role}
        canReadTenants={canReadTenants}
        canReadAdmins={canReadAdmins}
        canReadRoles={canReadRoles}
        canReadRoleTemplates={canReadRoleTemplates}
        signOutAction={signOutAction}
      />
      <main className='mx-auto w-full min-w-0 max-w-7xl p-4 sm:p-6'>
        {children}
      </main>
    </div>
  );
}
