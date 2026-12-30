import ProfileClient from '@/app/(backoffice)/profile/client';
import { requirePagePermission } from '@/server/rbac/guards';
import { loadMyProfile } from '@/server/services/myProfile';

export default async function ProfilePage() {
  const access = await requirePagePermission('profile:read');

  return (
    <div className='flex flex-col gap-4'>
      <ProfileClient {...await loadMyProfile(access.userId)} />
    </div>
  );
}
