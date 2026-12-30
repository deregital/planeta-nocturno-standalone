import { ExpoScanner } from '@/editions/expo/ExpoScanner';
import { requireContactsPage } from '@/server/rbac/contacts-access';

export default async function ExpoContactScanPage() {
  await requireContactsPage();
  return <ExpoScanner />;
}
