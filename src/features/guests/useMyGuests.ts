import { isEntryWindowLive } from '@/lib/my-guests';
import { trpc } from '@/server/trpc/client';

const REFRESH_MS = 30_000;

/** Los invitados de quien mira (o de su equipo) en un evento. */
export function useMyGuests(eventId: string) {
  return trpc.organizer.getMyGuests.useQuery(eventId, {
    // Durante el evento se actualiza solo; antes y después no cambia.
    refetchInterval: (query) =>
      query.state.data && isEntryWindowLive(query.state.data.entryWindow)
        ? REFRESH_MS
        : false,
  });
}
