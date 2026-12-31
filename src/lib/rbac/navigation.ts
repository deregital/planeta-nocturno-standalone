import type { Route } from 'next';

import { capitalize, DEFAULT_WORDS, type Vocabulary } from '@/editions/words';
import { WORKBOARD_NAME, WORKBOARD_PATH } from '@/lib/marketing/workboard';
import {
  hasAnyPermission,
  hasPermission,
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
  title:
    | string
    | ((words: Vocabulary, permissions: readonly TenantPermission[]) => string);
  /** Alcanza con tener uno de estos permisos para ver la ruta. */
  anyOf: readonly TenantPermission[];
  /** Además del permiso, hace falta este dato del usuario (ver `NavFlags`). */
  requires?: keyof NavFlags;
};

/**
 * Datos del usuario, aparte de los permisos, que deciden si se ve una ruta.
 * - `contacts`: organiza algún evento con "agendar contactos" (o ya agendó).
 */
export type NavFlags = { contacts?: boolean };

/** Quien ve a todos ve la lista; un jefe, sólo a los suyos. */
export function organizersTitle(
  words: Vocabulary,
  permissions: readonly TenantPermission[],
) {
  return capitalize(
    hasPermission(permissions, 'organizers:read_all')
      ? words.organizers
      : words.team,
  );
}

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
    title: organizersTitle,
    anyOf: ['organizers:read'],
  },
  {
    href: '/admin/ticketing',
    title: (words) => capitalize(words.doorScan),
    anyOf: ['scanner:use'],
  },
  {
    href: '/profile',
    title: (words) => capitalize(words.profile),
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
  words: Vocabulary = DEFAULT_WORDS,
) {
  return BACKOFFICE_ROUTES.filter(
    (route) =>
      hasAnyPermission(permissions, route.anyOf) &&
      (!route.requires || flags[route.requires] === true),
  ).map(({ href, title }) => ({
    href,
    title: typeof title === 'string' ? title : title(words, permissions),
  }));
}

export function getLandingPath(
  permissions: readonly TenantPermission[],
): Route {
  return getVisibleRoutes(permissions)[0]?.href ?? NO_ACCESS_PATH;
}
