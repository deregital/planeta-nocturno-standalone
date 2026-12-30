import { BookUser, CircleUser, ScanLine, Send } from 'lucide-react';
import { type Route } from 'next';

/** La barra de Expo. "Mi QR" va entre estas dos listas y no es una ruta. */
export const MAIN_TABS = [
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

export const PROFILE_TAB = {
  href: '/profile' as Route,
  label: 'Perfil',
  icon: CircleUser,
};

export const TAB_PATHS = new Set<string>(
  [...MAIN_TABS, PROFILE_TAB].map((tab) => tab.href),
);
