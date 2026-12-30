import { SessionProvider } from 'next-auth/react';
import { redirect } from 'next/navigation';

import SideBar from '@/components/admin/SideBar';
import TopBar from '@/components/admin/TopBar';
import { PermissionsProvider } from '@/components/rbac/PermissionsProvider';
import { EDITIONS } from '@/editions/registry';
import { EditionShell } from '@/editions/shells';
import { auth } from '@/server/auth';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { loadMyContactCard } from '@/server/rbac/contacts-access';
import { getCurrentAccess } from '@/server/rbac/guards';
import { getNavFlags } from '@/server/rbac/nav-flags';

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session) redirect('/login');
  if (session.user.role === 'CONTROL_ADMIN') redirect('/');

  const access = await getCurrentAccess();
  const navFlags = await getNavFlags(access);
  const { instance } = await getCurrentRequestContext();

  // Prueba de editions: por ahora el armazón propio es sólo para quien agenda
  // contactos; el resto del panel sigue igual.
  if (access && navFlags.contacts && EDITIONS[instance.edition].ownShell) {
    return (
      <SessionProvider>
        <PermissionsProvider
          roleName={access.accessRole?.name ?? null}
          permissions={access.permissions}
          navFlags={navFlags}
        >
          <EditionShell
            edition={instance.edition}
            auth={session}
            contactCard={await loadMyContactCard(access.userId)}
          >
            {children}
          </EditionShell>
        </PermissionsProvider>
      </SessionProvider>
    );
  }

  return (
    <SessionProvider>
      <PermissionsProvider
        roleName={access?.accessRole?.name ?? null}
        permissions={access?.permissions ?? []}
        navFlags={navFlags}
      >
        {/* minmax(0,1fr): sin esto la columna toma el ancho del nombre de la
            productora sin cortar (el truncate no deja cortar línea) y el
            celular achica toda la página para que entre. */}
        <div
          className='grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] min-h-screen h-full'
          style={
            {
              // Lo justo para "Arrepentimientos" en negrita en una línea.
              '--sidebar-width': '15rem',
            } as React.CSSProperties
          }
        >
          <TopBar auth={session} />
          <div className='flex min-w-0'>
            <SideBar />
            {/* overflow-x-clip y no -hidden: -hidden vuelve a <main> un
                contenedor de scroll y los `sticky` de adentro dejan de
                pegarse a la pantalla (ej. "Iniciar escaneo"). */}
            <main className='min-w-0 flex-1 overflow-x-clip border-l-3 border-stroke/40'>
              {children}
            </main>
          </div>
          {/* <Suspense fallback={<HelpDrawer videos={[]} />}>
          <TenantHelpDrawer userRole={session.user.role} />
        </Suspense> */}
        </div>
      </PermissionsProvider>
    </SessionProvider>
  );
}

/*
async function TenantHelpDrawer({ userRole }: { userRole: string }) {
  const videos = await getGuideVideos(userRole);
  return <HelpDrawer videos={videos} />;
}
*/
