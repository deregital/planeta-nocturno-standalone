import { NuqsAdapter } from 'nuqs/adapters/next/app';

import { StatisticsScreen } from '@/components/admin/statistics/StatisticsScreen';
import { requirePagePermission } from '@/server/rbac/guards';

export default async function StatisticsPage() {
  await requirePagePermission('statistics:read');
  return (
    <NuqsAdapter>
      <StatisticsScreen />
    </NuqsAdapter>
  );
}
