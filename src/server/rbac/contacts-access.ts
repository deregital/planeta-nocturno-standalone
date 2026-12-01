import 'server-only';

import { redirect } from 'next/navigation';

import { getLandingPath } from '@/lib/rbac/navigation';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { requirePagePermission } from '@/server/rbac/guards';
import { hasContactsAccess } from '@/server/services/organizerContacts';

/**
 * Páginas de "Contactos": el permiso y, además, organizar algún evento con
 * agendar contactos (o tener contactos de antes). Si no, a su inicio.
 */
export async function requireContactsPage() {
  const access = await requirePagePermission('organizer:contacts');
  const { db } = await getCurrentRequestContext();
  if (!(await hasContactsAccess(db, access.userId))) {
    redirect(getLandingPath(access.permissions));
  }
  return access;
}
