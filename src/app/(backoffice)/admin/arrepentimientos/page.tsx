import { notFound } from 'next/navigation';

// Arrepentimientos desactivado: por ahora el comprador pide el reembolso por
// mail al contacto de la productora (ver /arrepentimiento). Para reactivarlo,
// volver a esta versión y al ítem de src/lib/rbac/navigation.ts.
//
// import { WithdrawalsClient } from '@/app/(backoffice)/admin/arrepentimientos/client';
// import { requirePagePermission } from '@/server/rbac/guards';
//
// export default async function WithdrawalsPage() {
//   await requirePagePermission('withdrawals:manage');
//   return <WithdrawalsClient />;
// }

export default function WithdrawalsPage() {
  notFound();
}
