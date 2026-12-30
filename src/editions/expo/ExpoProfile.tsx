'use client';

import { ChevronRight, LogOut, Pencil } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { type UserData } from '@/components/admin/config/UserForm';
import OrganizerLinks from '@/components/admin/organizer/OrganizerLinks';
import { useNavRoutes } from '@/components/admin/SideBar';
import { usePermissions } from '@/components/rbac/PermissionsProvider';
import { TAB_PATHS } from '@/editions/expo/tabs';
import {
  CARD_CLASS,
  ExpoPage,
  SECONDARY_BUTTON_CLASS,
} from '@/editions/expo/ui';
import { useSignOut } from '@/hooks/useSignOut';
import { instagramUser } from '@/lib/contacts/vcard';
import { type UserLinkView } from '@/lib/links/user-links';

const EditProfile = dynamic(() => import('@/editions/expo/EditProfile'), {
  loading: () => <p className='text-[13px] text-neutral-600'>Cargando…</p>,
});

type Profile = {
  initialData: Omit<UserData, 'password'>;
  links: { mercadopago?: string | null; links: UserLinkView[] };
};

/** Los datos propios, el resto de sus secciones (si tiene) y salir. */
export function ExpoProfile({ profile }: { profile: Profile | null }) {
  const { can } = usePermissions();
  const { signingOut, handleSignOut } = useSignOut();
  const others = useNavRoutes().filter((route) => !TAB_PATHS.has(route.href));

  // `?editar` viene de "Editar mis datos" en Mi QR.
  const editRequested = useSearchParams().has('editar');
  const [editing, setEditing] = useState(editRequested);
  useEffect(() => {
    if (editRequested) setEditing(true);
  }, [editRequested]);

  if (profile && editing && can('profile:update')) {
    return (
      <ExpoPage title='Mis datos'>
        <EditProfile
          initialData={profile.initialData}
          onClose={() => {
            // Sin `?editar`, para que recargar no vuelva a abrir el formulario.
            window.history.replaceState(null, '', window.location.pathname);
            setEditing(false);
            window.scrollTo(0, 0);
          }}
        />
      </ExpoPage>
    );
  }

  return (
    <ExpoPage title='Perfil'>
      {profile && (
        <section
          aria-label='Mis datos'
          className={`${CARD_CLASS} flex min-w-0 flex-col gap-4 p-4`}
        >
          <Summary data={profile.initialData} />
          {can('profile:update') && (
            <button
              type='button'
              onClick={() => {
                setEditing(true);
                window.scrollTo(0, 0);
              }}
              className={SECONDARY_BUTTON_CLASS}
            >
              <Pencil className='size-4' />
              Editar mis datos
            </button>
          )}
        </section>
      )}
      {profile && (
        <section
          className={`${CARD_CLASS} flex min-w-0 flex-wrap items-center justify-between gap-3 p-4`}
        >
          <h2 className='text-[15px] font-medium'>Mis enlaces</h2>
          <OrganizerLinks mode='self' {...profile.links} />
        </section>
      )}
      {others.length > 0 && (
        <nav
          aria-label='Otras secciones'
          className={`${CARD_CLASS} flex flex-col divide-y divide-neutral-900/10`}
        >
          {others.map((route) => (
            <Link
              key={route.href}
              href={route.href}
              className='flex min-h-12 items-center gap-3 px-4 text-[15px]'
            >
              {route.icon}
              <span className='min-w-0 flex-1'>{route.title}</span>
              <ChevronRight className='size-4 text-neutral-600' />
            </Link>
          ))}
        </nav>
      )}
      <button
        type='button'
        disabled={signingOut}
        onClick={() => void handleSignOut()}
        className={SECONDARY_BUTTON_CLASS}
      >
        <LogOut className='size-4' />
        Cerrar sesión
      </button>
    </ExpoPage>
  );
}

function Summary({ data }: { data: Profile['initialData'] }) {
  const instagram = instagramUser(data.instagram);
  const rows = [
    ['Usuario', data.name],
    ['Email', data.email],
    ['Teléfono', data.phoneNumber],
    ['Instagram', instagram && `@${instagram}`],
  ];
  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <p className='text-[17px] leading-6 font-medium break-words'>
        {data.fullName}
      </p>
      <dl className='flex flex-col gap-2 text-[15px]'>
        {rows.map(([label, value]) => (
          <div key={label} className='flex min-w-0 gap-3'>
            <dt className='w-20 shrink-0 text-neutral-600'>{label}</dt>
            <dd className='min-w-0 flex-1 break-words'>
              {value || 'Sin cargar'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
