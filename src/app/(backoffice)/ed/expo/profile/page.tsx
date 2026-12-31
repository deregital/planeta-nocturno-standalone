import { ClassicProfile } from '@/editions/expo/ClassicProfile';
import { ExpoProfile } from '@/editions/expo/ExpoProfile';
import { hasPermission } from '@/lib/rbac/permissions';
import { requireAccess, requirePagePermission } from '@/server/rbac/guards';
import { getNavFlags, usesOrganizerShell } from '@/server/rbac/nav-flags';
import { loadMyProfile } from '@/server/services/myProfile';

export default async function ExpoProfilePage() {
  const access = await requireAccess();
  // Con el armazón de siempre va también la pantalla de siempre.
  if (!usesOrganizerShell(access, await getNavFlags(access))) {
    await requirePagePermission('profile:read');
    return <ClassicProfile {...await loadMyProfile(access.userId)} />;
  }

  // Sin permiso para ver sus datos entra igual: acá se cierra la sesión.
  const profile = hasPermission(access.permissions, 'profile:read')
    ? await loadMyProfile(access.userId)
    : null;
  return <ExpoProfile profile={profile} />;
}
