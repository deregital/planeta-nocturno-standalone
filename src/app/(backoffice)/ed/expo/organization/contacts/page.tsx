import { ExpoContacts } from '@/editions/expo/ExpoContacts';
import { requireContactsPage } from '@/server/rbac/contacts-access';

export default async function ExpoContactsPage() {
  await requireContactsPage();
  return <ExpoContacts />;
}
