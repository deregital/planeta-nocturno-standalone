import { hasPermission } from '@/lib/rbac/permissions';
import { type NavFlags } from '@/lib/rbac/navigation';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { type getCurrentAccess } from '@/server/rbac/guards';
import { hasContactsAccess } from '@/server/services/organizerContacts';

/** Lo que, además de los permisos, decide qué rutas muestra el menú. */
export async function getNavFlags(
  access: Awaited<ReturnType<typeof getCurrentAccess>>,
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
