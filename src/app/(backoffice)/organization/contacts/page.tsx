import { ContactsList } from '@/components/contacts/ContactsList';
import {
  loadMyContactCard,
  requireContactsPage,
} from '@/server/rbac/contacts-access';

export default async function ContactsPage() {
  const access = await requireContactsPage();
  return <ContactsList myCard={await loadMyContactCard(access.userId)} />;
}
