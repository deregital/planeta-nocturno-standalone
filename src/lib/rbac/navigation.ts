import type { Route } from 'next';

import { WORKBOARD_NAME, WORKBOARD_PATH } from '@/lib/marketing/workboard';
import {
  hasAnyPermission,
  type TenantPermission,
} from '@/lib/rbac/permissions';

export const SETTINGS_PAGE_PERMISSIONS = [
  'users:read',
  'locations:read',
  'categories:read',
  'settings:read',
  'payments:manage',
] as const satisfies readonly TenantPermission[];

type BackofficeRoute = {
  href: Route<string>;
  title: string;
  /** Alcanza con tener uno de estos permisos para ver la ruta. */
  anyOf: readonly TenantPermission[];
  /** Además del permiso, hace falta este dato del usuario (ver `NavFlags`). */
  requires?: keyof NavFlags;
  /** No se muestra si el usuario tiene este dato. */
  hiddenBy?: keyof NavFlags;
};

/**
 * Datos del usuario, aparte de los permisos, que deciden si se ve una ruta.
 * - `contacts`: organiza algún evento con "agendar contactos" (o ya agendó).
 * - `databaseHidden`: es organizador en una edition que no le da "Base de datos".
 */
export type NavFlags = { contacts?: boolean; databaseHidden?: boolean };

/** Menú del backoffice, en orden: la primera ruta visible es la de inicio. */
export const BACKOFFICE_ROUTES: readonly BackofficeRoute[] = [
  {
    href: '/admin/event',
    title: 'Eventos',
    anyOf: ['events:read'],
  },
  {
    href: '/admin/estadisticas' as Route,
    title: 'Estadísticas',
    anyOf: ['statistics:read'],
  },
  {
    href: '/organization',
    title: 'Mis eventos',
    anyOf: ['organizer:act'],
  },
  {
    href: '/organization/contacts' as Route,
    title: 'Contactos',
    anyOf: ['organizer:contacts'],
    requires: 'contacts',
  },
  {
    href: '/admin/database',
    title: 'Base de Datos',
    anyOf: ['database:read'],
    hiddenBy: 'databaseHidden',
  },
  {
    href: WORKBOARD_PATH as Route,
    title: WORKBOARD_NAME,
    anyOf: ['marketing:read'],
  },
  // Arrepentimientos desactivado: por ahora el comprador pide el reembolso por
  // mail al contacto de la productora (ver /arrepentimiento).
  // {
  //   href: '/admin/arrepentimientos' as Route,
  //   title: 'Arrepentimientos',
  //   anyOf: ['withdrawals:manage'],
  // },
  {
    href: '/admin/users',
    title: 'Organizadores',
    anyOf: ['organizers:read'],
  },
  {
    href: '/admin/ticketing',
    title: 'Escanear',
    anyOf: ['scanner:use'],
  },
  {
    href: '/profile',
    title: 'Mis Datos',
    anyOf: ['profile:read'],
  },
  {
    href: '/admin/roles' as Route,
    title: 'Roles',
    anyOf: ['roles:read'],
  },
  {
    href: '/admin/settings',
    title: 'Configuración',
    anyOf: SETTINGS_PAGE_PERMISSIONS,
  },
];

export const NO_ACCESS_PATH = '/no-access' as Route;

export function getVisibleRoutes(
  permissions: readonly TenantPermission[],
  flags: NavFlags = {},
) {
  return BACKOFFICE_ROUTES.filter(
    (route) =>
      hasAnyPermission(permissions, route.anyOf) &&
      (!route.requires || flags[route.requires] === true) &&
      !(route.hiddenBy && flags[route.hiddenBy]),
  );
}

export function getLandingPath(
  permissions: readonly TenantPermission[],
): Route {
  return getVisibleRoutes(permissions)[0]?.href ?? NO_ACCESS_PATH;
}
