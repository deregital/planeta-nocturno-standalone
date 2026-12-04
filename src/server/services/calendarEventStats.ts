import type { Db } from '@/drizzle';

import {
  attendanceRate,
  getNightMetrics,
  type NightMetrics,
} from '@/server/services/nightMetrics';

/**
 * Lo que muestra el calendario de /control. Sale de las métricas de la noche,
 * así que cuenta igual que el resto de las pantallas: sin las entradas de los
 * organizadores ni las reservas sin pagar, y como escaneadas sólo las que
 * ingresaron en el horario de la noche (no las pruebas de días antes).
 */
export function calendarStatsFromMetrics(metrics: NightMetrics | undefined) {
  const ticketsIssued = metrics?.tickets.valid ?? 0;
  const ticketsScanned = metrics?.tickets.entered ?? 0;

  return {
    ticketsSold: metrics?.tickets.sold ?? 0,
    ticketsIssued,
    ticketsScanned,
    attendanceRate: attendanceRate({
      valid: ticketsIssued,
      entered: ticketsScanned,
    }),
    totalRaised: metrics?.raised ?? 0,
  };
}

export async function getCalendarStatsByEventId(db: Db, eventId: string) {
  const [metrics] = await getNightMetrics(
    db,
    [eventId],
    { kind: 'all' },
    { byOrganizer: false, entriesPerMinute: false },
  );
  return calendarStatsFromMetrics(metrics);
}
