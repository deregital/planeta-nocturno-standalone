import 'server-only';

import type { CalendarTenant } from '@/server/control/calendar-tenants';

import { getInstanceDb } from '@/server/instance/get-instance-db';
import { getCalendarEventById } from '@/server/services/calendarEvents';
import { getCalendarStatsByEventId } from '@/server/services/calendarEventStats';

export async function getTenantEventDetail(
  tenant: CalendarTenant,
  eventId: string,
) {
  const db = await getInstanceDb({ name: tenant.databaseName });
  const event = await getCalendarEventById(db, eventId);
  if (!event) return null;

  return { event, stats: await getCalendarStatsByEventId(db, event.id) };
}
