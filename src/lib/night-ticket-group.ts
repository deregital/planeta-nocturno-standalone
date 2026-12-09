/**
 * Qué compras cuentan como entradas del evento, en el navegador: la misma
 * regla que `isNightTicketGroup` de nightMetrics.ts (en la base). Las de los
 * organizadores van aparte y una reserva sin pagar no cuenta, salvo el cobro
 * en el lugar.
 */
export function isNightTicket(group: {
  isOrganizerGroup: boolean;
  status: string;
  paymentMethod: string | null;
}) {
  if (group.isOrganizerGroup) return false;
  return group.status !== 'BOOKED' || group.paymentMethod === 'ON_SITE';
}
