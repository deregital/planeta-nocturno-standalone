'use client';
import { Loader2, LogOut } from 'lucide-react';
import { type Route } from 'next';
import { type Session } from 'next-auth';
import { signOut } from 'next-auth/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useNavRoutes } from '@/components/admin/SideBar';
import SideBarTile from '@/components/admin/SideBarTile';
import UserLinkButton from '@/components/admin/organizer/UserLinkButton';
import InstanceLogo from '@/components/header/InstanceLogo';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  resetPostHogUser,
  usePostHogIdentify,
} from '@/hooks/usePostHogIdentify';
import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { roleTranslation } from '@/lib/translations';
import { trpc } from '@/server/trpc/client';

export default function TopBar({
  auth,
  panelHref,
}: {
  auth: Session | null;
  /** Fuera del backoffice: a dónde lleva "Ir al panel". */
  panelHref?: Route | null;
}) {
  const pathname = usePathname();
  // El TopBar vive en el layout y no se desmonta al navegar: sin cerrarlo a
  // mano el menú seguía abierto tapando la pantalla elegida.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);
  const navRoutes = useNavRoutes();
  const { roleName } = usePermissions();
  const roleLabel =
    roleName ?? (auth ? roleTranslation[auth.user.role] : undefined);
  const { data: links = [] } = trpc.user.myLinks.useQuery(undefined, {
    enabled: !!auth?.user.id,
  });

  usePostHogIdentify(
    auth
      ? {
          id: auth.user.id,
          email: auth.user.email,
          name: auth.user.fullName,
          role: auth.user.role,
        }
      : null,
  );

  const [signingOut, setSigningOut] = useState(false);
  const handleSignOut = async () => {
    setSigningOut(true);
    resetPostHogUser();
    try {
      await signOut();
    } catch {
      setSigningOut(false);
    }
  };

  return (
    <div className='w-full h-16 flex items-center justify-between gap-4 px-4 md:px-8 bg-accent-dark'>
      {/* El nombre de la productora se queda con el espacio que sobra y se
          corta con "…"; lo de la derecha no se aplasta ni se sale de la barra. */}
      <div className='flex min-w-0 flex-1'>
        <InstanceLogo size='sm' />
      </div>
      {auth && (
        <>
          <div className='hidden md:flex shrink-0 flex-row gap-6 lg:gap-16 items-center text-white'>
            <div className='flex flex-row gap-4 items-center'>
              {links.map((link) => (
                <UserLinkButton key={link.id} link={link} />
              ))}
              <span
                className='max-w-48 truncate text-brand lg:max-w-64'
                title={`${auth.user.fullName} (${roleLabel})`}
              >
                {auth.user.fullName} ({roleLabel})
              </span>
            </div>
            <div className='flex flex-row gap-2 items-center'>
              {panelHref && (
                <Button asChild variant={'ghost'} className='text-brand'>
                  <Link href={panelHref}>Ir al panel</Link>
                </Button>
              )}
              <Button
                variant={'accent'}
                loading={signingOut}
                onClick={() => void handleSignOut()}
              >
                Cerrar Sesión
              </Button>
            </div>
          </div>
          <div className='flex shrink-0 md:hidden'>
            {auth ? (
              <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
                <SheetTrigger
                  className='text-brand p-2 text-2xl leading-none'
                  aria-label='Abrir menú'
                >
                  ☰
                </SheetTrigger>
                <SheetContent
                  side='top'
                  className='w-full bg-accent-dark text-on-accent border-0 gap-0'
                >
                  {/* El nombre va en su propia línea: al lado del logo quedaba
                      apretado, cortado contra el borde y debajo de la X. */}
                  <div className='flex flex-wrap items-center pr-12'>
                    <SheetTitle asChild>
                      <div className='min-w-0 p-4 font-bold text-white'>
                        <InstanceLogo size='sm' />
                      </div>
                    </SheetTitle>
                    {links.length > 0 && (
                      <div className='flex flex-wrap gap-2 px-4 pb-2'>
                        {links.map((link) => (
                          <UserLinkButton key={link.id} link={link} />
                        ))}
                      </div>
                    )}
                    <span className='w-full px-4 pb-2 break-words text-brand'>
                      {auth.user.fullName} ({roleLabel})
                    </span>
                  </div>
                  <nav className='flex flex-col py-4 dark'>
                    {navRoutes.map((route) => (
                      <SideBarTile
                        show
                        key={route.href}
                        href={route.href}
                        icon={route.icon}
                        title={route.title}
                        isActive={pathname === route.href}
                      />
                    ))}
                    <Button
                      onClick={() => void handleSignOut()}
                      loading={signingOut}
                      variant={'ghost'}
                      className='flex gap-2 justify-baseline items-center py-2 px-4! m-0 h-fit text-xl font-normal text-brand'
                    >
                      <LogOut />
                      Cerrar Sesión
                    </Button>
                  </nav>
                </SheetContent>
              </Sheet>
            ) : (
              <div className='text-brand'>
                <Loader2 className='animate-spin' />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
