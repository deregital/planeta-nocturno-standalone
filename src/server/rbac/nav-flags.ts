import { EDITIONS } from '@/editions/registry';
import { hasPermission } from '@/lib/rbac/permissions';
import { type NavFlags } from '@/lib/rbac/navigation';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { type UserAccess } from '@/server/rbac/access';
import { hasContactsAccess } from '@/server/services/organizerContacts';

/** Lo que, además de los permisos, decide qué rutas muestra el menú. */
export async function getNavFlags(
  access: UserAccess | null,
): Promise<NavFlags> {
  if (!access) return { contacts: false, databaseHidden: false };

  // "Contactos" sólo para quien organiza un evento con agendar contactos.
  const [contacts, databaseHidden] = await Promise.all([
    hasPermission(access.permissions, 'organizer:contacts')
      ? getCurrentRequestContext().then(({ db }) =>
          hasContactsAccess(db, access.userId),
        )
      : false,
    isDatabaseHidden(access),
  ]);
  return { contacts, databaseHidden };
}

/**
 * Hay ediciones donde el organizador no usa "Base de datos". Quien ve la de
 * toda la plataforma no es sólo organizador: la conserva.
 */
export async function isDatabaseHidden(access: UserAccess) {
  const { instance } = await getCurrentRequestContext();
  return (
    !EDITIONS[instance.edition].organizerDatabase &&
    hasPermission(access.permissions, 'organizer:act') &&
    !hasPermission(access.permissions, 'database:read_all')
  );
}
