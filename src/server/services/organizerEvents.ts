import { isEventPast, isEventUpcoming } from '@/lib/event-dates';
import { trpc } from '@/server/trpc/server';

/** Los eventos de quien organiza: los próximos primero, y los pasados al revés. */
export async function loadMyEvents() {
  const myEvents = await trpc.organizer.getMyEvents();
  // Por fecha: venían en el orden en que se asignó al organizador.
  const byStart = (a: { startingDate: string | null }, b: typeof a) =>
    (a.startingDate ? new Date(a.startingDate).getTime() : Infinity) -
    (b.startingDate ? new Date(b.startingDate).getTime() : Infinity);
  const events = myEvents.map((relation) => relation.event);
  return {
    upcomingEvents: events
      .filter((event) => isEventUpcoming(event.endingDate))
      .sort(byStart),
    pastEvents: events
      .filter((event) => isEventPast(event.endingDate))
      .sort((a, b) => byStart(b, a)),
  };
}
