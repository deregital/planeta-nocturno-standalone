import 'server-only';

import { redirect } from 'next/navigation';

import { getLandingPath } from '@/lib/rbac/navigation';
import { requirePagePermission } from '@/server/rbac/guards';
import { isDatabaseHidden } from '@/server/rbac/nav-flags';

/** Páginas de "Base de datos": el permiso y que la edition se la muestre. */
export async function requireDatabasePage() {
  const access = await requirePagePermission('database:read');
  // Lo oculto es sólo para organizadores, y su inicio va antes en el menú.
  if (await isDatabaseHidden(access)) {
    redirect(getLandingPath(access.permissions));
  }
  return access;
}
