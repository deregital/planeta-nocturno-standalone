'use client';

import { QrCode } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import { useInstance } from '@/components/instance/InstanceProvider';
import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { closeMyQr, openMyQr, useMyQrOpen } from '@/editions/expo/my-qr-url';
import { MAIN_TABS, PROFILE_TAB } from '@/editions/expo/tabs';
import { type EditionShellProps } from '@/editions/shells';
import { usePostHogIdentify } from '@/hooks/usePostHogIdentify';
import { cn } from '@/lib/utils';

const loadMyQr = () => import('@/editions/expo/MyQrScreen');
const MyQrScreen = dynamic(loadMyQr);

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

/** Armazón de Expo: abajo en el celular, arriba en la computadora. */
export default function ExpoShell({
  auth,
  contactCard,
  children,
}: EditionShellProps) {
  const { name } = useInstance();
  const qrOpen = useMyQrOpen();
  const { navFlags } = usePermissions();
  const tabs = MAIN_TABS.filter((tab) => !tab.contacts || navFlags.contacts);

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
          className='fixed inset-x-0 bottom-0 z-30 grid h-[calc(4rem+env(safe-area-inset-bottom))] auto-cols-fr grid-flow-col border-t border-neutral-900/10 bg-white pb-[env(safe-area-inset-bottom)] md:static md:flex md:h-auto md:gap-1 md:border-0 md:bg-transparent md:pb-0'
        >
          {tabs.map((tab) => (
            <TabLink key={tab.href} tab={tab} qrOpen={qrOpen} />
          ))}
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
          <TabLink tab={PROFILE_TAB} qrOpen={qrOpen} />
        </nav>
      </header>

      <main className='min-w-0 flex-1 overflow-x-clip pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0'>
        <div hidden={qrOpen}>{children}</div>
        {qrOpen && <MyQrScreen card={contactCard} />}
      </main>
    </div>
  );
}

function TabLink({
  tab: { href, label, icon: Icon },
  qrOpen,
}: {
  tab: (typeof MAIN_TABS)[number];
  qrOpen: boolean;
}) {
  const pathname = usePathname();
  const active = !qrOpen && isCurrent(href, pathname);
  return (
    <Link
      href={href}
      onClick={(event) => {
        // Volver del QR a la misma pantalla no necesita al servidor.
        if (!qrOpen || href !== pathname) return;
        event.preventDefault();
        closeMyQr(pathname);
      }}
      aria-current={active ? 'page' : undefined}
      className={cn(TAB_CLASS, active ? ACTIVE_CLASS : 'text-neutral-600')}
    >
      <Icon className='size-5' strokeWidth={1.5} />
      {label}
    </Link>
  );
}
