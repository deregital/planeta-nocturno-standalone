import { Workboard } from '@/components/marketing/Workboard';
import { requirePagePermission } from '@/server/rbac/guards';
import { trpc } from '@/server/trpc/server';

export default async function Page() {
  const { userId } = await requirePagePermission('marketing:read');
  // Cada uno arranca en los suyos; quien no tiene ninguno ve todo el tablero.
  const [mine, whatsappMessage] = await Promise.all([
    trpc.marketing.board({ assignee: userId }),
    trpc.marketing.whatsappMessage(),
  ]);
  const hasOwn = mine.contacts.length > 0;
  return (
    <Workboard
      initialBoard={hasOwn ? mine : await trpc.marketing.board({})}
      initialAssignee={hasOwn ? userId : null}
      initialWhatsappMessage={whatsappMessage}
    />
  );
}
