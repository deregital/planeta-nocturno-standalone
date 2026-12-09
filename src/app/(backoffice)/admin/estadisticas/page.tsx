import { NuqsAdapter } from 'nuqs/adapters/next/app';

import { NightSummary } from '@/components/admin/statistics/NightSummary';
import { requirePagePermission } from '@/server/rbac/guards';

export default async function StatisticsPage() {
  await requirePagePermission('statistics:read');
  return (
    <NuqsAdapter>
      <NightSummary />
    </NuqsAdapter>
  );
}
