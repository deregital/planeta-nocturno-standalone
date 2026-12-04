import 'server-only';

import { eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';

import { user } from '@/drizzle/schema';
import { type ContactCardData } from '@/lib/contacts/vcard';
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

/** Datos del organizador para su QR de contacto (vCard). */
export async function loadMyContactCard(
  userId: string,
): Promise<ContactCardData> {
  const { db } = await getCurrentRequestContext();
  const [me] = await db
    .select({
      fullName: user.fullName,
      phoneNumber: user.phoneNumber,
      email: user.email,
      instagram: user.instagram,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return (
    me ?? { fullName: '', phoneNumber: null, email: null, instagram: null }
  );
}
