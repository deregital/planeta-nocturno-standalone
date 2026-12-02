import { ContactScannerScreen } from '@/components/contacts/ContactScannerScreen';
import {
  loadMyContactCard,
  requireContactsPage,
} from '@/server/rbac/contacts-access';

export default async function ContactScanPage() {
  const access = await requireContactsPage();
  return (
    <ContactScannerScreen myCard={await loadMyContactCard(access.userId)} />
  );
}
