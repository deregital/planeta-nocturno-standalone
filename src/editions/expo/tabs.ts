import { BookUser, CircleUser, ScanLine, Send } from 'lucide-react';
import { type Route } from 'next';

/**
 * La barra de Expo. Con `contacts`, sólo para quien agenda contactos.
 * "Mi QR" va entre estas dos listas y no es una ruta.
 */
export const MAIN_TABS = [
  {
    href: '/organization/contacts' as Route,
    label: 'Contactos',
    icon: BookUser,
    contacts: true,
  },
  {
    href: '/organization/contacts/scan' as Route,
    label: 'Escanear',
    icon: ScanLine,
    contacts: true,
  },
  {
    href: '/organization' as Route,
    label: 'Invitar',
    icon: Send,
    contacts: false,
  },
];

export const PROFILE_TAB = {
  href: '/profile' as Route,
  label: 'Perfil',
  icon: CircleUser,
  contacts: false,
};

export const TAB_PATHS = new Set<string>(
  [...MAIN_TABS, PROFILE_TAB].map((tab) => tab.href),
);
