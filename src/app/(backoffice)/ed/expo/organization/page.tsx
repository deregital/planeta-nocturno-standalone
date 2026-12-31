import { ClassicMyEvents } from '@/editions/expo/ClassicMyEvents';
import { ExpoInvite } from '@/editions/expo/ExpoInvite';
import { organizerEventUrl } from '@/lib/organizer-link';
import { hasPermission } from '@/lib/rbac/permissions';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { requirePagePermission } from '@/server/rbac/guards';
import { getNavFlags, usesOrganizerShell } from '@/server/rbac/nav-flags';
import { loadMyEvents } from '@/server/services/organizerEvents';
import { getOrganizerLinkData } from '@/server/services/organizerInvite';
import { trpc } from '@/server/trpc/server';

export default async function ExpoInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ evento?: string | string[] }>;
}) {
  const access = await requirePagePermission('organizer:act');
  const [{ upcomingEvents, pastEvents }, navFlags] = await Promise.all([
    loadMyEvents(),
    getNavFlags(access),
  ]);
  // Con el armazón de siempre va también el inicio de siempre.
  if (!usesOrganizerShell(access, navFlags)) {
    return (
      <ClassicMyEvents
        upcomingEvents={upcomingEvents}
        pastEvents={pastEvents}
      />
    );
  }

  const { evento } = await searchParams;
  const events = [...upcomingEvents, ...pastEvents];
  const event = events.find((item) => item.slug === evento) ?? events[0];
  if (!event) return <ExpoInvite events={[]} event={null} />;

  const canUseCodes =
    event.inviteCondition === 'INVITATION' &&
    hasPermission(access.permissions, 'organizer:invitation_codes');
  const { db, instance } = await getCurrentRequestContext();
  const [linkData, codes] = await Promise.all([
    event.inviteCondition === 'TRADITIONAL'
      ? getOrganizerLinkData(db, {
          eventId: event.id,
          organizerId: access.userId,
        })
      : null,
    canUseCodes ? trpc.organizer.getMyCodes(event.id) : null,
  ]);

  return (
    <ExpoInvite
      // Al cambiar de evento arranca de cero.
      key={event.id}
      events={events.map(({ slug, name }) => ({ slug, name }))}
      event={{
        id: event.id,
        slug: event.slug,
        name: event.name,
        isPast: pastEvents.includes(event),
        link:
          linkData &&
          organizerEventUrl({
            origin: instance.siteUrl,
            eventSlug: event.slug,
            ...linkData,
          }),
        codes,
      }}
    />
  );
}
