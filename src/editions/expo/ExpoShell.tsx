'use client';

import { BookUser, LogOut, QrCode, ScanLine, Send } from 'lucide-react';
import { type Route } from 'next';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useNavRoutes } from '@/components/admin/SideBar';
import { useInstance } from '@/components/instance/InstanceProvider';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { closeMyQr, openMyQr, useMyQrOpen } from '@/editions/expo/my-qr-url';
import { type EditionShellProps } from '@/editions/shells';
import { usePostHogIdentify } from '@/hooks/usePostHogIdentify';
import { useSignOut } from '@/hooks/useSignOut';
import { cn } from '@/lib/utils';

const loadMyQr = () => import('@/editions/expo/MyQrScreen');
const MyQrScreen = dynamic(loadMyQr);

const TABS = [
  {
    href: '/organization/contacts' as Route,
    label: 'Contactos',
    icon: BookUser,
  },
  {
    href: '/organization/contacts/scan' as Route,
    label: 'Escanear',
    icon: ScanLine,
  },
  { href: '/organization' as Route, label: 'Invitar', icon: Send },
];

const TAB_CLASS =
  'flex min-w-0 cursor-pointer flex-col items-center justify-center gap-1 text-[13px] leading-4 md:h-10 md:flex-row md:gap-2 md:rounded-lg md:px-3 md:text-[15px]';

const ACTIVE_CLASS = 'font-medium text-button md:bg-button/10';

/** El detalle de un evento se abre desde "Invitar". */
function isCurrent(href: string, pathname: string) {
  return (
    pathname === href ||
    (href === '/organization' && pathname.startsWith('/organization/event/'))
  );
}

function initials(fullName: string) {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => word?.[0]?.toUpperCase() ?? '')
    .join('');
}

/** Armazón de Expo: abajo en el celular, arriba en la computadora. */
export default function ExpoShell({
  auth,
  contactCard,
  children,
}: EditionShellProps) {
  const pathname = usePathname();
  const { name } = useInstance();
  const qrOpen = useMyQrOpen();

  usePostHogIdentify({
    id: auth.user.id,
    email: auth.user.email,
    name: auth.user.fullName,
    role: auth.user.role,
  });

  // El QR se muestra en el stand, muchas veces sin señal: se baja de antemano,
  // después de lo que se ve primero.
  useEffect(() => {
    const timer = setTimeout(() => void loadMyQr().catch(() => {}), 2_000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className='flex min-h-dvh flex-col bg-neutral-50 text-neutral-900'>
      <header className='sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-neutral-900/10 bg-neutral-50 px-4 md:px-8'>
        <Link
          href='/'
          className='min-w-0 flex-1 truncate text-[17px] font-semibold'
        >
          {name}
        </Link>
        <nav
          aria-label='Principal'
          // eslint-disable-next-line mobile/no-overflowing-classes -- cuatro ítems fijos y cortos: 90px cada uno a 360px
          className='fixed inset-x-0 bottom-0 z-30 grid h-[calc(4rem+env(safe-area-inset-bottom))] grid-cols-4 border-t border-neutral-900/10 bg-white pb-[env(safe-area-inset-bottom)] md:static md:flex md:h-auto md:gap-1 md:border-0 md:bg-transparent md:pb-0'
        >
          {TABS.map(({ href, label, icon: Icon }) => {
            const active = !qrOpen && isCurrent(href, pathname);
            return (
              <Link
                key={href}
                href={href}
                onClick={(event) => {
                  // Volver del QR a la misma pantalla no necesita al servidor.
                  if (!qrOpen || href !== pathname) return;
                  event.preventDefault();
                  closeMyQr(pathname);
                }}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  TAB_CLASS,
                  active ? ACTIVE_CLASS : 'text-neutral-600',
                )}
              >
                <Icon className='size-5' strokeWidth={1.5} />
                {label}
              </Link>
            );
          })}
          <button
            type='button'
            aria-current={qrOpen ? 'page' : undefined}
            onClick={() => !qrOpen && openMyQr()}
            className={cn(
              TAB_CLASS,
              qrOpen ? ACTIVE_CLASS : 'text-neutral-600',
            )}
          >
            <QrCode className='size-5' strokeWidth={1.5} />
            Mi QR
          </button>
        </nav>
        <AccountMenu auth={auth} pathname={pathname} />
      </header>

      <main className='min-w-0 flex-1 overflow-x-clip pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0'>
        <div hidden={qrOpen}>{children}</div>
        {qrOpen && <MyQrScreen card={contactCard} />}
      </main>
    </div>
  );
}

/** Todo lo que no está en la barra: el resto de sus secciones y salir. */
function AccountMenu({
  auth,
  pathname,
}: {
  auth: EditionShellProps['auth'];
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const routes = useNavRoutes();
  const { signingOut, handleSignOut } = useSignOut();
  useEffect(() => setOpen(false), [pathname]);

  const inBar = new Set<string>(TABS.map((tab) => tab.href));
  const others = routes.filter((route) => !inBar.has(route.href));

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label='Tu cuenta'
        className='flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-neutral-900/10 bg-button/10 text-[13px] font-medium text-button'
      >
        {initials(auth.user.fullName)}
      </SheetTrigger>
      <SheetContent side='right' className='gap-0 bg-white'>
        <SheetTitle className='p-4 pr-14 break-words'>
          {auth.user.fullName}
        </SheetTitle>
        <nav aria-label='Tu cuenta' className='flex flex-col'>
          {others.map((route) => (
            <Link
              key={route.href}
              href={route.href}
              className='flex min-h-12 items-center gap-3 px-4 text-[15px] text-neutral-900 hover:bg-neutral-100'
            >
              {route.icon}
              {route.title}
            </Link>
          ))}
          <button
            type='button'
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className='flex min-h-12 cursor-pointer items-center gap-3 px-4 text-[15px] text-neutral-900 hover:bg-neutral-100 disabled:opacity-50'
          >
            <LogOut />
            Cerrar sesión
          </button>
        </nav>
      </SheetContent>
    </Sheet>
  );
}
