import { ContactsList } from '@/components/contacts/ContactsList';
import { requireContactsPage } from '@/server/rbac/contacts-access';

export default async function ContactsPage() {
  await requireContactsPage();
  return <ContactsList />;
}
