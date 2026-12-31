import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { useWords, Word } from '@/components/instance/Word';
import { useCreateEventStore } from '@/app/(backoffice)/admin/event/create/provider';
import { EventGeneralInformation } from '@/components/event/create/EventGeneralInformation';
import { OrganizerTableWithAction } from '@/components/event/create/inviteCondition/OrganizerTableWithAction';
import { SendOrganizerTicketEmailOption } from '@/components/event/create/inviteCondition/SendOrganizerTicketEmailOption';
import TicketTypeList from '@/components/event/create/ticketType/TicketTypeList';
import { Button } from '@/components/ui/button';
import { trpc } from '@/server/trpc/client';
import { type InviteCondition } from '@/server/types';
import { ORGANIZER_TICKET_TYPE_NAME } from '@/server/utils/constants';

export default function PreviewEvent({ back }: { back: () => void }) {
  const words = useWords();
  const ticketTypes = useCreateEventStore((state) => state.ticketTypes);
  const event = useCreateEventStore((state) => state.event);
  const sendOrganizerTicketEmail = useCreateEventStore(
    (state) => state.sendOrganizerTicketEmail,
  );
  const questions = useCreateEventStore((state) => state.questions);
  const organizers = useCreateEventStore((state) => state.organizers).map(
    (organizer) => ({
      id: organizer.id,
      fullName: organizer.fullName,
      phoneNumber: organizer.phoneNumber,
      ...(organizer.type === 'TRADITIONAL'
        ? {
            type: 'TRADITIONAL' as const,
            discountPercentage: organizer.discountPercentage,
          }
        : {
            type: 'INVITATION' as const,
            ticketAmount: organizer.ticketAmount,
          }),
      number:
        organizer.type === 'TRADITIONAL'
          ? (organizer.discountPercentage ?? 0)
          : (organizer.ticketAmount ?? 0),
      dni: organizer.dni,
      role: organizer.role,
    }),
  );

  const createEvent = trpc.events.create.useMutation();

  const router = useRouter();
  const [activeButton, setActiveButton] = useState<'draft' | 'publish' | null>(
    null,
  );

  const handleSubmit = async ({ isActive }: { isActive: boolean }) => {
    if (!event.inviteCondition) {
      toast.error('Elegí el tipo de evento antes de continuar.');
      return;
    }

    let ticketTypesForSubmit = ticketTypes;

    if (event.inviteCondition === 'INVITATION') {
      const totalInvitationTickets = organizers.reduce(
        (total, organizer) =>
          total +
          (organizer.type === 'INVITATION' ? (organizer.ticketAmount ?? 0) : 0),
        0,
      );

      if (totalInvitationTickets < 1) {
        toast.error(
          `Debes asignar al menos un ticket entre los ${words.organizers}.`,
        );
        return;
      }

      ticketTypesForSubmit = ticketTypes.map((ticketType) => ({
        ...ticketType,
        maxAvailable:
          ticketType.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim()
            ? organizers.length
            : totalInvitationTickets,
      }));
    }

    const buttonType = isActive ? 'publish' : 'draft';
    setActiveButton(buttonType);
    try {
      await createEvent.mutateAsync({
        event: {
          ...event,
          isActive,
          inviteCondition: event.inviteCondition,
        },
        ticketTypes: ticketTypesForSubmit,
        organizersInput: organizers,
        sendOrganizerTicketEmail,
        questions: questions.filter((question) => question.text.trim() !== ''),
      });
      toast('¡Evento creado con éxito!');
      router.push('/admin/event');
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.message
          : 'Error desconocido, vuelva a intentarlo.';
      toast(`Error al crear el evento: ${msg}`);
      setActiveButton(null);
    }
  };

  return (
    <div className='w-full  [&>section]:flex [&>section]:flex-col [&>section]:gap-4 [&>section]:my-6 [&>section]:p-4 [&>section]:border-2 [&_section]:border-stroke [&_section]:bg-accent-ultra-light [&>section]:rounded-md [&>section]:w-full'>
      <Button className='self-baseline' onClick={back} variant={'outline'}>
        Volver
      </Button>
      <h2 className='text-2xl text-center'>Previsualización del evento</h2>
      <EventGeneralInformation action='PREVIEW' />
      {organizers.length > 0 && (
        <section>
          <h3 className='text-2xl'>
            <Word of='organizers' capital />
          </h3>
          <OrganizerTableWithAction
            data={organizers}
            numberTitle={
              event.inviteCondition === 'TRADITIONAL'
                ? 'Porcentaje de descuento'
                : 'Cantidad de tickets'
            }
            type={(event.inviteCondition ?? 'TRADITIONAL') as InviteCondition}
            disableActions
            maxNumber={100}
            updateOrganizerNumber={() => {}}
            deleteOrganizer={() => {}}
            eventId={
              'id' in event && typeof event.id === 'string'
                ? event.id
                : undefined
            }
          >
            <></>
          </OrganizerTableWithAction>
          <SendOrganizerTicketEmailOption
            checked={sendOrganizerTicketEmail}
            onCheckedChange={() => {}}
            disabled
          />
        </section>
      )}
      <section>
        <h3 className='text-2xl'>Tickets</h3>
        <TicketTypeList
          action='PREVIEW'
          ticketTypes={ticketTypes}
          maxAvailableLeft={0}
        />
      </section>
      <div className='flex gap-4 [&_button]:flex-1'>
        <Button
          onClick={() =>
            handleSubmit({
              isActive: false,
            })
          }
          variant={'outline'}
          disabled={createEvent.isPending}
        >
          {activeButton === 'draft' && createEvent.isPending ? (
            <Loader2 className='size-4 animate-spin' />
          ) : (
            'Crear sin publicar'
          )}
        </Button>
        {(event.inviteCondition === 'TRADITIONAL' ||
          event.inviteCondition === 'SIMPLE') && (
          <Button
            variant={'accent'}
            onClick={() =>
              handleSubmit({
                isActive: true,
              })
            }
            disabled={createEvent.isPending}
          >
            {activeButton === 'publish' && createEvent.isPending ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              'Crear y publicar'
            )}
          </Button>
        )}
      </div>
    </div>
  );
}
