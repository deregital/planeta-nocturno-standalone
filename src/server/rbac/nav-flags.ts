import { type NavFlags } from '@/lib/rbac/navigation';
import { hasPermission } from '@/lib/rbac/permissions';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { type UserAccess } from '@/server/rbac/access';
import { hasContactsAccess } from '@/server/services/organizerContacts';

/** Lo que, además de los permisos, decide qué rutas muestra el menú. */
export async function getNavFlags(
  access: UserAccess | null,
): Promise<NavFlags> {
  // "Contactos" sólo para quien organiza un evento con agendar contactos.
  const contacts =
    !!access && hasPermission(access.permissions, 'organizer:contacts')
      ? await hasContactsAccess(
          (await getCurrentRequestContext()).db,
          access.userId,
        )
      : false;
  return { contacts };
}

/**
 * Quién usa el armazón propio de la edition: el organizador. Quien además
 * maneja los eventos sigue con el panel, salvo que agende contactos.
 */
export function usesOrganizerShell(access: UserAccess, { contacts }: NavFlags) {
  return (
    hasPermission(access.permissions, 'organizer:act') &&
    (contacts === true || !hasPermission(access.permissions, 'events:read'))
  );
}
