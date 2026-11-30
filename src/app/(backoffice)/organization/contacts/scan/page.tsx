import { ContactScannerScreen } from '@/components/contacts/ContactScannerScreen';
import { requireContactsPage } from '@/server/rbac/contacts-access';

export default async function ContactScanPage() {
  await requireContactsPage();
  return <ContactScannerScreen />;
}
