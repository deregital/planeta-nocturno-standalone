'use client';

import { Loader2, Ticket } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { useWords } from '@/components/instance/Word';
import { EventOrganizersContent } from '@/components/event/create/inviteCondition/EventOrganizers';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useStandaloneEventOrganizersState } from '@/hooks/organizers/useEventOrganizersState';
import {
  getChiefCapacityOrganizers,
  getChiefDistributableTicketPool,
  getEventTicketTypeRefs,
  mapEventOrganizersForChief,
} from '@/lib/chief-organizer-event';
import { mapEventOrganizersToSchema } from '@/lib/event-organizers';
import { type RouterOutputs } from '@/server/routers/app';
import { type OrganizerSchema } from '@/server/schemas/organizer';
import { trpc } from '@/server/trpc/client';
import { type InviteCondition } from '@/server/types';

type EventForDistribution = RouterOutputs['events']['getBySlug'];

function useChiefOrganizerId() {
  const { data: session } = useSession();
  const isTeamLead = useCan('organizer:team');
  return isTeamLead ? session?.user?.id : undefined;
}

function OrganizerDistributionSaveButton({
  event,
  organizers,
  sendOrganizerTicketEmail,
  onSuccess,
}: {
  event: NonNullable<EventForDistribution>;
  organizers: OrganizerSchema[];
  sendOrganizerTicketEmail: boolean;
  onSuccess: () => void;
}) {
  const chiefOrganizerId = useChiefOrganizerId();
  const router = useRouter();
  const words = useWords();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const updateChiefDistribution =
    trpc.events.updateChiefOrganizerTicketDistribution.useMutation({
      onSuccess: () => {
        toast.success(`Tickets para ${words.organizers} actualizados`);
        router.refresh();
        onSuccess();
        setIsSubmitting(false);
      },
      onError: (error) => {
        toast.error(
          error.message ||
            `Error al actualizar los tickets para ${words.organizers}. Por favor, intente nuevamente.`,
        );
        setIsSubmitting(false);
      },
    });

  const updateEvent = trpc.events.update.useMutation({
    onSuccess: () => {
      toast.success(`Tickets para ${words.organizers} actualizados`);
      router.refresh();
      onSuccess();
      setIsSubmitting(false);
    },
    onError: (error) => {
      toast.error(
        error.message ||
          `Error al actualizar los tickets para ${words.organizers}. Por favor, intente nuevamente.`,
      );
      setIsSubmitting(false);
    },
  });

  function handleSave() {
    if (event.inviteCondition === 'INVITATION' && organizers.length === 0) {
      toast.error('Debe agregar al menos un organizador para el evento.');
      return;
    }

    setIsSubmitting(true);

    if (chiefOrganizerId) {
      updateChiefDistribution.mutate({
        eventId: event.id,
        organizersInput: organizers.filter((o) => o.type === 'INVITATION'),
      });
      return;
    }

    updateEvent.mutate({
      event: {
        id: event.id,
        name: event.name,
        description: event.description,
        coverImageUrl: event.coverImageUrl,
        videoUrl: event.videoUrl,
        startingDate: event.startingDate ? new Date(event.startingDate) : null,
        endingDate: event.endingDate ? new Date(event.endingDate) : null,
        minAge: event.minAge,
        isActive: event.isActive,
        slug: event.slug,
        locationId: event.locationId,
        categoryId: event.categoryId,
        extraTicketData: event.extraTicketData,
        serviceFee: event.serviceFee,
        emailNotification: event.emailNotification,
        ticketSlugVisibleInPdf: event.ticketSlugVisibleInPdf,
        hasSimpleInvitation: event.hasSimpleInvitation,
        allowContactScan: event.allowContactScan,
        descriptionTitleVisible: event.descriptionTitleVisible,
        inviteCondition: event.inviteCondition as InviteCondition,
        authorizedUsers: event.eventXUsers.map((e) => ({
          id: e.user.id,
          name: e.user.name,
        })),
      },
      ticketTypes: event.ticketTypes.map((t) => ({
        ...t,
        startingDate: t.startingDate ? new Date(t.startingDate) : null,
        maxSellDate: t.maxSellDate ? new Date(t.maxSellDate) : null,
        scanLimit: t.scanLimit ? new Date(t.scanLimit) : null,
        allowMultipleScans: t.allowMultipleScans ?? false,
        organizers:
          'ticketTypeXOrganizers' in t && t.ticketTypeXOrganizers
            ? t.ticketTypeXOrganizers.map((rel) => rel.b)
            : null,
      })),
      organizersInput: organizers,
      sendOrganizerTicketEmail,
    });
  }

  return (
    <Button onClick={handleSave} disabled={isSubmitting}>
      {isSubmitting ? <Loader2 className='size-4 animate-spin' /> : 'Guardar'}
    </Button>
  );
}

function OrganizerDistributionDialogBody({
  event,
  onSuccess,
}: {
  event: NonNullable<EventForDistribution>;
  onSuccess: () => void;
}) {
  const chiefOrganizerId = useChiefOrganizerId();

  const allEventOrganizers = useMemo(
    () =>
      mapEventOrganizersToSchema(
        event.eventXorganizers,
        event.inviteCondition as InviteCondition,
      ),
    [event.eventXorganizers, event.inviteCondition],
  );

  const initialOrganizers = useMemo(
    () =>
      chiefOrganizerId
        ? mapEventOrganizersForChief(event, chiefOrganizerId)
        : allEventOrganizers,
    [allEventOrganizers, chiefOrganizerId, event],
  );

  const ticketTypes = useMemo(() => getEventTicketTypeRefs(event), [event]);

  const chiefTicketPool = useMemo(
    () =>
      chiefOrganizerId
        ? getChiefDistributableTicketPool(event, chiefOrganizerId)
        : undefined,
    [chiefOrganizerId, event],
  );

  const organizersState = useStandaloneEventOrganizersState({
    initialOrganizers,
    locationId: event.locationId,
    ticketTypes,
    eventId: event.id,
    chiefOrganizerId,
    chiefInvitationPool: chiefTicketPool,
  });

  const capacityOrganizers = useMemo(
    () =>
      chiefOrganizerId
        ? getChiefCapacityOrganizers(
            event,
            chiefOrganizerId,
            organizersState.organizers,
          )
        : organizersState.organizers,
    [chiefOrganizerId, event, organizersState.organizers],
  );

  return (
    <>
      <EventOrganizersContent
        type='INVITATION'
        showSendEmailOption={false}
        capacityOrganizers={capacityOrganizers}
        ticketPool={chiefTicketPool}
        chiefOrganizerId={chiefOrganizerId}
        redistributeAssignedTickets
        {...organizersState}
      />
      <DialogFooter className='mt-4'>
        <OrganizerDistributionSaveButton
          event={event}
          organizers={organizersState.organizers}
          sendOrganizerTicketEmail={organizersState.sendOrganizerTicketEmail}
          onSuccess={onSuccess}
        />
      </DialogFooter>
    </>
  );
}

export function OrganizerDistribution({
  event,
  onClose,
}: {
  event: NonNullable<EventForDistribution>;
  /** Con esto se abre solo, sin botón: lo muestra la pantalla que lo pide. */
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(onClose !== undefined);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) onClose?.();
  }

  if (event.inviteCondition !== 'INVITATION') {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {!onClose && (
        <DialogTrigger asChild>
          <Button variant='outline'>
            Redistribuir tickets <Ticket />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className='flex flex-col sm:max-w-2xl md:max-w-3xl lg:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>Redistribuir tickets</DialogTitle>
        </DialogHeader>
        {open && (
          <OrganizerDistributionDialogBody
            event={event}
            onSuccess={() => changeOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
