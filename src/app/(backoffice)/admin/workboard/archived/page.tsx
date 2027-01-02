import { ArchivedContacts } from '@/components/marketing/ArchivedContacts';
import { requirePagePermission } from '@/server/rbac/guards';
import { trpc } from '@/server/trpc/server';

export default async function Page() {
  await requirePagePermission('marketing:read');
  const [firstPage, options, whatsappMessage] = await Promise.all([
    trpc.marketing.archived({}),
    trpc.marketing.options(),
    trpc.marketing.whatsappMessage(),
  ]);
  return (
    <ArchivedContacts
      initialPage={firstPage}
      initialOptions={options}
      whatsappMessage={whatsappMessage}
    />
  );
}
