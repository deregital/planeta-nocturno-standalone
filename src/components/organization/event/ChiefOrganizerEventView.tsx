'use client';

import { useState } from 'react';

import { TicketTableWithTabs } from '@/components/event/individual/TicketTableWithTabs';
import { OrganizerCards } from '@/components/organization/event/OrganizerCards';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

interface ChiefOrganizerEventViewProps {
  event: NonNullable<RouterOutputs['events']['getBySlug']>;
  chiefOrganizerId: string;
}

export function ChiefOrganizerEventView({
  event,
  chiefOrganizerId,
}: ChiefOrganizerEventViewProps) {
  const [searchValue, setSearchValue] = useState<string | undefined>(undefined);
  const isInvitation = event.inviteCondition === 'INVITATION';
  const { data: codeShares } = trpc.organizer.getTeamCodeShares.useQuery(
    event.id,
    { enabled: isInvitation },
  );

  return (
    <>
      <OrganizerCards
        event={event}
        chiefOrganizerId={chiefOrganizerId}
        codeShares={isInvitation ? codeShares : undefined}
        onOrganizerClick={({ searchLabel }) => {
          setSearchValue(searchLabel);
        }}
      />
      <TicketTableWithTabs
        ticketTypes={event.ticketTypes}
        externalSearchValue={searchValue}
        userId={chiefOrganizerId}
        event={{
          slug: event.slug,
          inviteCondition: event.inviteCondition,
          hasSimpleInvitation: event.hasSimpleInvitation,
        }}
      />
    </>
  );
}
