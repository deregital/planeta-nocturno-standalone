import { type Route } from 'next';
import { redirect } from 'next/navigation';

import { EventAnswers } from '@/editions/expo/EventAnswers';
import { ExpoEvent } from '@/editions/expo/ExpoEvent';
import { formatZonedDateTime } from '@/lib/format-date';
import { organizerEventUrl } from '@/lib/organizer-link';
import { hasPermission, type TenantPermission } from '@/lib/rbac/permissions';
import { getCurrentRequestContext } from '@/server/instance/resolve-request-context';
import { canScanEvent, requirePagePermission } from '@/server/rbac/guards';
import { organizerScopeIds } from '@/server/services/eventTicketSummary';
import { loadMyEvents } from '@/server/services/organizerEvents';
import { getOrganizerLinkData } from '@/server/services/organizerInvite';
import { trpc } from '@/server/trpc/server';
import { ORGANIZER_TICKET_TYPE_NAME } from '@/server/utils/constants';

export default async function ExpoEventPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const access = await requirePagePermission('organizer:act');
  const can = (permission: TenantPermission) =>
    hasPermission(access.permissions, permission);
  const [{ slug }, { upcomingEvents, pastEvents }] = await Promise.all([
    params,
    loadMyEvents(),
  ]);
  const event = [...upcomingEvents, ...pastEvents].find(
    (item) => item.slug === slug,
  );
  if (!event) redirect('/organization');

  const isInvitation = event.inviteCondition === 'INVITATION';
  const isPast = pastEvents.includes(event);
  const { db, instance } = await getCurrentRequestContext();
  const [codes, linkData, canScan] = await Promise.all([
    isInvitation && can('organizer:invitation_codes')
      ? trpc.organizer.getMyCodes(event.id)
      : null,
    isInvitation || isPast
      ? null
      : getOrganizerLinkData(db, {
          eventId: event.id,
          organizerId: access.userId,
        }),
    canScanEvent(access, event.id),
  ]);

  // Quien tiene tipos asignados comparte sólo esos, como en su link.
  const assigned = linkData?.ticketTypeSlugs ?? [];
  const links = linkData
    ? event.ticketTypes
        .filter(
          (type) =>
            type.slug &&
            type.name.trim() !== ORGANIZER_TICKET_TYPE_NAME &&
            (assigned.length === 0 || assigned.includes(type.slug)),
        )
        .map((type) => ({
          name: type.name,
          url: organizerEventUrl({
            origin: instance.siteUrl,
            eventSlug: event.slug,
            code: linkData.code,
            ticketTypeSlugs: [type.slug],
          }),
        }))
    : [];

  return (
    <>
      <ExpoEvent
        event={{
          id: event.id,
          slug: event.slug,
          name: event.name,
          subtitle: [
            event.startingDate &&
              formatZonedDateTime(
                event.startingDate,
                'America/Argentina/Buenos_Aires',
                'dd/MM/yyyy HH:mm',
              ),
            event.location?.address,
          ]
            .filter(Boolean)
            .join(' · '),
        }}
        codes={codes}
        // Con un solo tipo, el link es el mismo de "Invitar".
        links={links.length > 1 ? links : []}
        isTeamLead={can('organizer:team')}
        canDistribute={isInvitation && can('organizers:distribute')}
        scanHref={
          canScan ? (`/admin/event/${event.slug}/scan` as Route) : undefined
        }
      />
      {can('tickets:answers') && <Answers slug={event.slug} />}
    </>
  );
}

/** Sólo para roles a medida: el expositor no trae "Ver respuestas". */
async function Answers({ slug }: { slug: string }) {
  const access = await requirePagePermission('tickets:answers');
  const { db } = await getCurrentRequestContext();
  const [event, scopeIds] = await Promise.all([
    trpc.events.getBySlug(slug),
    organizerScopeIds(
      db,
      access.userId,
      hasPermission(access.permissions, 'organizer:team'),
    ),
  ]);
  if (!event) return null;
  const visible = new Set<string>(scopeIds);
  const canSeeAll = hasPermission(access.permissions, 'tickets:read_all');
  return (
    <EventAnswers
      event={{
        ...event,
        ticketGroups: event.ticketGroups.filter(
          (group) =>
            !group.isOrganizerGroup &&
            (canSeeAll || visible.has(group.invitedById ?? '')),
        ),
      }}
    />
  );
}
