import TopBar from '@/components/admin/TopBar';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { PermissionsProvider } from '@/components/rbac/PermissionsProvider';
import { getLandingPath, NO_ACCESS_PATH } from '@/lib/rbac/navigation';
import { auth } from '@/server/auth';
import { getCurrentAccess } from '@/server/rbac/guards';
import { getNavFlags } from '@/server/rbac/nav-flags';

export default async function ClientLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();
  // El panel que le toca según sus permisos (/admin/... u /organization).
  const access = session ? await getCurrentAccess() : null;
  const landingPath = access ? getLandingPath(access.permissions) : null;
  const panelHref = landingPath === NO_ACCESS_PATH ? null : landingPath;
  const navFlags = access ? await getNavFlags(access) : undefined;

  return (
    // minmax(0,1fr): un elemento rígido de la página no puede ensanchar la
    // grilla (y con ella el header) más allá de la pantalla.
    <div className='grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] h-screen'>
      {/* Sin los permisos, el menú del celular salía vacío en la ticketera:
          arma sus opciones con ellos, igual que en el panel. */}
      <PermissionsProvider
        roleName={access?.accessRole?.name ?? null}
        permissions={access?.permissions ?? []}
        navFlags={navFlags}
      >
        <TopBar auth={session} panelHref={panelHref} />
      </PermissionsProvider>
      {children}
      <LegalFooter />
    </div>
  );
}
