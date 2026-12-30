import Client from '@/app/(backoffice)/organization/client';
import { requirePagePermission } from '@/server/rbac/guards';
import { loadMyEvents } from '@/server/services/organizerEvents';

export default async function OrganizationPage() {
  await requirePagePermission('organizer:act');
  return <Client {...await loadMyEvents()} />;
}
