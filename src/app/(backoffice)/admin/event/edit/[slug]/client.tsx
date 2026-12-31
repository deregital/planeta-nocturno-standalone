'use client';
import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import posthog from 'posthog-js';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { useWords, Word } from '@/components/instance/Word';
import { useCreateEventStore } from '@/app/(backoffice)/admin/event/create/provider';
import GoBack from '@/components/common/GoBack';
import { EventGeneralInformation } from '@/components/event/create/EventGeneralInformation';
import { EventOrganizers } from '@/components/event/create/inviteCondition/EventOrganizers';
import TicketTypeAction from '@/components/event/create/ticketType/TicketTypeAction';
import { Button } from '@/components/ui/button';
import {
  pickEventFormFields,
  pickTicketTypeFields,
  validateGeneralInformation,
} from '@/lib/event-form';
import { mapEventOrganizersToSchema } from '@/lib/event-organizers';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';
import { type InviteCondition } from '@/server/types';

export default function Client({
  event,
}: {
  event: RouterOutputs['events']['getBySlug'];
}) {
  const words = useWords();
  const router = useRouter();

  const [isSubmitting, setIsSubmitting] = useState(false);

  const updateEvent = trpc.events.update.useMutation({
    onSuccess: () => {
      posthog.capture('event_updated', {
        event_id: event?.id,
        invite_condition: event?.inviteCondition,
        ticket_type_count: ticketTypesState.length,
        organizer_count: organizers.length,
        question_count: questions.filter(
          (question) => question.text.trim() !== '',
        ).length,
      });
      toast.success('¡Evento editado con éxito!');
      router.push('/admin/event');
      setIsSubmitting(false);
    },
    onError: (error) => {
      toast.error(
        error.message ||
          'Error al actualizar el evento. Por favor, intente nuevamente.',
      );
      setError({
        general:
          error.message ||
          'Error al actualizar el evento. Por favor, intente nuevamente.',
      });
      setIsSubmitting(false);
    },
  });

  const ticketTypesState = useCreateEventStore((state) => state.ticketTypes);
  const eventState = useCreateEventStore((state) => state.event);
  const organizers = useCreateEventStore((state) => state.organizers);
  const sendOrganizerTicketEmail = useCreateEventStore(
    (state) => state.sendOrganizerTicketEmail,
  );
  const setEvent = useCreateEventStore((state) => state.setEvent);
  const setTicketTypes = useCreateEventStore((state) => state.setTicketTypes);
  const setOrganizers = useCreateEventStore((state) => state.setOrganizers);
  const setQuestions = useCreateEventStore((state) => state.setQuestions);
  const questions = useCreateEventStore((state) => state.questions);

  const [error, setError] = useState<{
    [key: string]: string;
  }>({});

  useEffect(() => {
    if (event) {
      // Sin `...event`: traía ticketGroups con cada entrada emitida y con eso
      // un evento grande no se podía guardar (body de más de 1 MB).
      setEvent({
        ...pickEventFormFields({
          ...event,
          startingDate: event.startingDate
            ? new Date(event.startingDate)
            : null,
          endingDate: event.endingDate ? new Date(event.endingDate) : null,
          authorizedUsers: event.eventXUsers.map((e) => ({
            id: e.user.id,
            name: e.user.name,
          })),
        }),
        id: event.id,
        inviteCondition: event.inviteCondition,
      });
      setOrganizers(
        event.inviteCondition === 'SIMPLE'
          ? []
          : mapEventOrganizersToSchema(
              event.eventXorganizers,
              event.inviteCondition as InviteCondition,
            ),
      );
      setTicketTypes(
        event.ticketTypes.map((t) =>
          pickTicketTypeFields({
            ...t,
            startingDate: t.startingDate ? new Date(t.startingDate) : null,
            maxSellDate: t.maxSellDate ? new Date(t.maxSellDate) : null,
            scanLimit: t.scanLimit ? new Date(t.scanLimit) : null,
            allowMultipleScans: t.allowMultipleScans ?? false,
            organizers:
              'ticketTypeXOrganizers' in t && t.ticketTypeXOrganizers
                ? t.ticketTypeXOrganizers.map((rel) => rel.b)
                : null,
          }),
        ),
      );
      setQuestions(
        event.eventQuestions
          .filter((question) => !question.isDeleted)
          .map((question) => ({
            id: question.id,
            text: question.text,
            isRequired: question.isRequired,
          })),
      );
    }
  }, [event, setEvent, setOrganizers, setTicketTypes, setQuestions]);

  // Un error antes de la mutación (que tiene su propio onError) dejaba el
  // botón cargando para siempre y sin ningún aviso.
  function handleSubmit() {
    setIsSubmitting(true);
    try {
      submit();
    } catch (error) {
      posthog.captureException(error, {
        source: 'admin_event_edit_submit',
        event_id: event?.id,
      });
      const message =
        'No se pudo guardar el evento. Por favor, intente nuevamente.';
      toast.error(message);
      setError({ general: message });
      setIsSubmitting(false);
    }
  }

  function submit() {
    const validatedEvent = validateGeneralInformation(eventState);

    if (!validatedEvent.success) {
      const keyAndError = Object.entries(validatedEvent.error ?? {});
      setError(
        keyAndError.reduce(
          (acc, [key, value]) => {
            acc[key] = value.errors[0];
            return acc;
          },
          {} as { [key: string]: string },
        ),
      );
      toast.error(
        'Error al actualizar el evento. Asegúrese de que los campos no contengan errores.',
      );
      setIsSubmitting(false);
      return;
    }

    if (!event) {
      setError({
        general: 'Hubo un error al actualizar el evento. Intente nuevamente.',
      });
      setIsSubmitting(false);
      return;
    }

    if (event.inviteCondition === 'INVITATION' && organizers.length === 0) {
      setError({
        general: `Debe agregar al menos un ${words.organizer} para el evento.`,
      });
      setIsSubmitting(false);
      return;
    }

    // El PDF del mail es una foto del momento de la compra: cambiar la fecha o
    // un nombre no le avisaba a nadie y el mail quedaba contradiciendo a la web.
    const emittedTickets = event.ticketGroups
      .filter((group) => group.status !== 'BOOKED' && !group.isOrganizerGroup)
      .reduce((count, group) => count + group.emittedTickets.length, 0);
    const sameInstant = (a: Date | string | null, b: Date | string | null) =>
      (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
    const changedWhatTheTicketShows =
      eventState.name !== event.name ||
      !sameInstant(eventState.startingDate, event.startingDate) ||
      ticketTypesState.some((type) => {
        const previous = event.ticketTypes.find((t) => t.id === type.id);
        return previous !== undefined && previous.name !== type.name;
      });
    if (
      emittedTickets > 0 &&
      changedWhatTheTicketShows &&
      !window.confirm(
        `Ya hay ${emittedTickets} entradas emitidas. Los PDF que recibieron por mail van a seguir mostrando el nombre y la fecha anteriores (la web y la puerta usan los nuevos). Podés reenviarlas desde la lista de ventas. ¿Guardar igual?`,
      )
    ) {
      setIsSubmitting(false);
      return;
    }

    updateEvent.mutate({
      event: {
        ...pickEventFormFields(eventState),
        id: event.id,
        slug: event.slug,
        inviteCondition: event.inviteCondition as InviteCondition,
      },
      ticketTypes: ticketTypesState.map(pickTicketTypeFields),
      organizersInput: event.inviteCondition === 'SIMPLE' ? [] : organizers,
      sendOrganizerTicketEmail,
      questions: questions.filter((question) => question.text.trim() !== ''),
      expectedVersion: event.version,
    });
  }

  if (!event) return null;

  return (
    <div className='w-full min-w-0 p-4 [&_section]:flex [&_section]:flex-col [&_section]:gap-4 [&_section]:p-4 [&_section]:border-2 [&_section]:bg-accent-ultra-light [&_section]:border-stroke [&_section]:rounded-md [&_section]:w-full [&_section]:min-w-0'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <GoBack className='self-baseline' route='/admin/event' />
        <h1 className='text-4xl font-bold'>Editar Evento</h1>
      </div>
      <EventGeneralInformation action='EDIT' externalErrors={error} />
      {event.inviteCondition !== 'SIMPLE' && (
        <section className='my-4'>
          <h3 className='text-2xl text-accent font-bold'>
            <Word of='organizers' capital />
          </h3>
          <EventOrganizers type={event.inviteCondition} />
        </section>
      )}
      <section className='my-4' id='ticket-types'>
        <h3 className='text-2xl text-accent font-bold'>Tickets</h3>
        <TicketTypeAction action='EDIT' />
      </section>
      {error.general && (
        <p className='text-red-500 font-bold'>{error.general}</p>
      )}
      <Button
        onClick={() => handleSubmit()}
        variant={'accent'}
        className='w-full justify-self-end'
        disabled={isSubmitting}
      >
        {isSubmitting ? (
          <Loader2 className='size-6 animate-spin' />
        ) : (
          'Actualizar'
        )}
      </Button>
    </div>
  );
}
