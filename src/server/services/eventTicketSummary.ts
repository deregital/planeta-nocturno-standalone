import { eq } from 'drizzle-orm';

import type { Db } from '@/drizzle';

import { user } from '@/drizzle/schema';
import {
  getNightMetrics,
  type NightMetricsScope,
} from '@/server/services/nightMetrics';

/**
 * La línea de "Tickets emitidos / Ingresaron" de la página del evento (del
 * admin y del organizador), con las mismas cuentas que Estadísticas,
 * /control y Pluto (nightMetrics):
 * - `valid`: las entradas del evento, sin las de organizadores ni las
 *   reservas sin pagar;
 * - `entered`: las que ingresaron, con el primer escaneo dentro del horario;
 * - `scannedOutsideWindow`: las escaneadas fuera de ese horario (pruebas),
 *   que no cuentan como ingreso;
 * - `organizers`: las entradas de los organizadores, aparte.
 */
export type EventTicketSummary = {
  valid: number;
  entered: number;
  scannedOutsideWindow: number;
  organizers: { valid: number; entered: number };
};

export async function getEventTicketSummary(
  db: Db,
  eventId: string,
  scope: NightMetricsScope,
): Promise<EventTicketSummary | null> {
  const [metrics] = await getNightMetrics(db, [eventId], scope, {
    byOrganizer: false,
    entriesPerMinute: false,
  });
  if (!metrics) return null;
  return {
    valid: metrics.tickets.valid,
    entered: metrics.tickets.entered,
    scannedOutsideWindow: metrics.tickets.scannedOutsideWindow,
    organizers: { ...metrics.organizers },
  };
}

/**
 * Los usuarios cuyas ventas e invitaciones ve un organizador en sus
 * pantallas: él y, si lidera un equipo, sus organizadores (como "Mis
 * invitados" y la ficha del organizador).
 */
export async function organizerScopeIds(
  db: Db,
  viewerId: string,
  isTeamLead: boolean,
) {
  if (!isTeamLead) return [viewerId];
  const team = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.chiefOrganizerId, viewerId));
  return [viewerId, ...team.map((member) => member.id)];
}
