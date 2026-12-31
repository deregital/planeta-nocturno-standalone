import { createStore } from 'zustand/vanilla';

import {
  applyAddInvitationOrganizersStealingTickets,
  type InvitationOrganizerCapacityOptions,
} from '@/lib/event-organizers';
import {
  type CreateEventSchema,
  type EventQuestionSchema,
} from '@/server/schemas/event';
import {
  type OrganizerBaseSchema,
  type OrganizerSchema,
} from '@/server/schemas/organizer';
import {
  type CreateTicketTypeSchema,
  type TicketTypeSchema,
} from '@/server/schemas/ticket-type';
import { type InviteCondition } from '@/server/types';
import { ORGANIZER_TICKET_TYPE_NAME } from '@/server/utils/constants';

/** Sólo los campos del formulario: nada de relaciones (ver `pickEventFormFields`). */
export type EventFormState = Omit<CreateEventSchema, 'inviteCondition'> & {
  inviteCondition: InviteCondition | null;
  /** Sólo al editar: con él los organizadores consultan lo ya entregado. */
  id?: string;
};

export type EventState = {
  event: EventFormState;
  ticketTypes: (
    (CreateTicketTypeSchema & { id: string | null }) | TicketTypeSchema
  )[];
  organizers: OrganizerSchema[];
  sendOrganizerTicketEmail: boolean;
  questions: EventQuestionSchema[];
};
type EventActions = {
  addTicketType: (ticketType: CreateTicketTypeSchema) => void;
  updateTicketType: (id: string, ticketType: CreateTicketTypeSchema) => void;
  deleteTicketType: (id: string) => void;
  setTicketTypes: (ticketTypes: TicketTypeSchema[]) => void;
  setEvent: (event: Partial<EventFormState>) => void;
  setEventDates: (
    dates: Partial<Pick<CreateEventSchema, 'startingDate' | 'endingDate'>>,
  ) => void;
  setSendOrganizerTicketEmail: (value: boolean) => void;
  resetOrganizers: () => void;
  addOrganizer: (
    organizer: OrganizerBaseSchema,
    number: number,
    type: InviteCondition,
  ) => void;
  addInvitationOrganizersStealingTickets: (
    organizers: OrganizerBaseSchema[],
    capacity: InvitationOrganizerCapacityOptions,
  ) => boolean;
  editOrganizer: (
    organizer: OrganizerBaseSchema,
    number: number,
    type: InviteCondition,
  ) => void;
  setOrganizers: (organizers: OrganizerSchema[]) => void;
  deleteOrganizer: (organizer: OrganizerBaseSchema) => void;
  updateAllOrganizerNumber: (number: number, type: InviteCondition) => void;
  updateOrganizerNumber: (
    organizer: OrganizerBaseSchema,
    number: number,
    type: InviteCondition,
  ) => void;
  addOrganizerTicketType: () => void;
  updateOrganizerTicketType: () => void;
  reorderTicketTypes: (activeId: string, overId: string) => void;
  setQuestions: (questions: EventQuestionSchema[]) => void;
  addQuestion: () => void;
  removeQuestion: (index: number) => void;
  updateQuestion: (
    index: number,
    data: Partial<Omit<EventQuestionSchema, 'id'>>,
  ) => void;
};

export type CreateEventStore = EventState & EventActions;

function moveItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return items;
  }

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);

  if (!moved) {
    return items;
  }

  next.splice(toIndex, 0, moved);
  return next;
}

/** Mueve `date` lo mismo que se movió la fecha del evento de `from` a `to`. */
function shiftDate(
  date: Date | null,
  from: Date | null | undefined,
  to: Date | null | undefined,
): Date | null {
  if (!date || !from || !to) return date;
  return new Date(date.getTime() + (to.getTime() - from.getTime()));
}

const initialStartingDate = new Date();
const initialEndingDate = new Date(initialStartingDate);
initialEndingDate.setHours(initialEndingDate.getHours() + 4);

const initialState: EventState = {
  event: {
    name: '',
    description: '',
    coverImageUrl: '',
    videoUrl: null,
    startingDate: initialStartingDate,
    endingDate: initialEndingDate,
    categoryId: null,
    isActive: false,
    locationId: null,
    minAge: null,
    authorizedUsers: [],
    inviteCondition: null,
    extraTicketData: false,
    serviceFee: null,
    emailNotification: null,
    ticketSlugVisibleInPdf: false,
    hasSimpleInvitation: false,
    allowContactScan: false,
    descriptionTitleVisible: true,
  },
  ticketTypes: [],
  organizers: [],
  sendOrganizerTicketEmail: false,
  questions: [],
};

function calculateOrganizerMaxAvailable(
  organizers: OrganizerSchema[],
  inviteCondition: InviteCondition | null,
): number {
  if (inviteCondition === 'INVITATION') {
    return organizers.reduce((acc, organizer) => {
      if ('ticketAmount' in organizer && organizer.ticketAmount !== null) {
        return acc + organizer.ticketAmount;
      }
      return acc;
    }, 0);
  }
  return organizers.length;
}

function sameInstant(
  left: Date | null | undefined,
  right: Date | null | undefined,
) {
  if (left == null || right == null) return left == null && right == null;
  return left.getTime() === right.getTime();
}

/** El ticket único de invitación copia la fecha de inicio del evento. */
function syncInvitationTicketStartingDate(
  ticketTypes: EventState['ticketTypes'],
  startingDate: Date | null,
): EventState['ticketTypes'] {
  return ticketTypes.map((ticketType) =>
    ticketType.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim()
      ? ticketType
      : { ...ticketType, startingDate },
  );
}

function updateOrganizerTicketTypeMaxAvailable(
  ticketTypes: EventState['ticketTypes'],
  maxAvailable: number,
): EventState['ticketTypes'] {
  const organizerTicketType = ticketTypes.find(
    (t) => t.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
  );

  if (!organizerTicketType?.id) {
    return ticketTypes;
  }

  if (maxAvailable === 0) {
    return ticketTypes.filter((t) => t.id !== organizerTicketType.id);
  }

  return ticketTypes.map((t) =>
    t.id === organizerTicketType.id ? { ...t, maxAvailable } : t,
  );
}

export const createEventStore = (
  newEvent: Partial<EventState['event']> = {},
) => {
  return createStore<CreateEventStore>((set, get) => ({
    ...initialState,
    event: { ...initialState.event, ...newEvent },
    setEvent: (event) => {
      set((state) => {
        const nextEvent = { ...state.event, ...event };
        const startingDateChanged =
          'startingDate' in event &&
          !sameInstant(event.startingDate, state.event.startingDate);

        return {
          event: nextEvent,
          ticketTypes:
            nextEvent.inviteCondition === 'INVITATION' && startingDateChanged
              ? syncInvitationTicketStartingDate(
                  state.ticketTypes,
                  event.startingDate ?? null,
                )
              : state.ticketTypes,
        };
      });
    },
    // Las fechas de los ticket types se inicializan con las del evento; si el
    // evento se mueve, se mueven con él para no quedar desfasadas.
    setEventDates: (dates) => {
      set((state) => ({
        event: { ...state.event, ...dates },
        ticketTypes: state.ticketTypes.map((t) => ({
          ...t,
          startingDate: shiftDate(
            t.startingDate,
            state.event.startingDate,
            dates.startingDate,
          ),
          scanLimit: shiftDate(
            t.scanLimit,
            state.event.endingDate,
            dates.endingDate,
          ),
          maxSellDate: shiftDate(
            t.maxSellDate,
            state.event.endingDate,
            dates.endingDate,
          ),
        })),
      }));
    },
    setSendOrganizerTicketEmail: (sendOrganizerTicketEmail) => {
      set(() => ({ sendOrganizerTicketEmail }));
    },
    setTicketTypes: (ticketTypes) => {
      set(() => ({
        ticketTypes,
      }));
    },
    setOrganizers: (organizers) => {
      set((state) => {
        const maxAvailable = calculateOrganizerMaxAvailable(
          organizers,
          state.event.inviteCondition,
        );

        const organizerTicketType = state.ticketTypes.find(
          (t) => t.name.trim() === ORGANIZER_TICKET_TYPE_NAME.trim(),
        );

        // Si no existe el ticket type de organizador y hay organizadores, crearlo
        if (!organizerTicketType && organizers.length > 0) {
          return {
            organizers,
            ticketTypes: [
              ...state.ticketTypes,
              {
                id: crypto.randomUUID(),
                name: ORGANIZER_TICKET_TYPE_NAME,
                description: 'Tickets para los organizadores',
                price: 0,
                maxAvailable,
                maxPerPurchase: 1,
                category: 'FREE',
                startingDate: state.event.startingDate ?? null,
                lowStockThreshold: null,
                imageUrl: null,
                maxSellDate: null,
                scanLimit: null,
                visibleInWeb: false,
                organizers: [],
                allowMultipleScans: false,
              },
            ],
          };
        }

        // Si existe, actualizarlo
        return {
          organizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    resetOrganizers: () => {
      set((state) => ({
        organizers: [],
        ticketTypes: updateOrganizerTicketTypeMaxAvailable(
          state.ticketTypes,
          0,
        ),
      }));
    },
    addOrganizer: (organizer, number, type) => {
      set((state) => {
        const newOrganizer =
          type === 'TRADITIONAL'
            ? ({
                ...organizer,
                type: 'TRADITIONAL' as const,
                discountPercentage: number,
              } as const)
            : ({
                ...organizer,
                type: 'INVITATION' as const,
                ticketAmount: number,
              } as const);

        const newOrganizers = [...state.organizers, newOrganizer];
        const maxAvailable = calculateOrganizerMaxAvailable(
          newOrganizers,
          state.event.inviteCondition,
        );

        return {
          organizers: newOrganizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    addInvitationOrganizersStealingTickets: (organizersToAdd, capacity) => {
      const state = get();
      const result = applyAddInvitationOrganizersStealingTickets(
        state.organizers,
        organizersToAdd,
        capacity,
      );

      if ('error' in result) {
        return false;
      }

      const maxAvailable = calculateOrganizerMaxAvailable(
        result.organizers,
        state.event.inviteCondition,
      );

      set({
        organizers: result.organizers,
        ticketTypes: updateOrganizerTicketTypeMaxAvailable(
          state.ticketTypes,
          maxAvailable,
        ),
      });

      return true;
    },
    editOrganizer: (organizer, number, type) => {
      set((state) => {
        const newOrganizers = state.organizers.map((o) =>
          o.id === organizer.id
            ? type === 'TRADITIONAL'
              ? { ...o, discountPercentage: number }
              : { ...o, ticketAmount: number }
            : o,
        );

        const maxAvailable = calculateOrganizerMaxAvailable(
          newOrganizers,
          state.event.inviteCondition,
        );

        return {
          organizers: newOrganizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    deleteOrganizer: (organizer: OrganizerBaseSchema) => {
      set((state) => {
        const newOrganizers = state.organizers.filter(
          (o) => o.id !== organizer.id,
        );

        const maxAvailable = calculateOrganizerMaxAvailable(
          newOrganizers,
          state.event.inviteCondition,
        );

        return {
          organizers: newOrganizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    updateAllOrganizerNumber: (number: number, type: InviteCondition) => {
      set((state) => {
        const newOrganizers = state.organizers.map((o) =>
          type === 'TRADITIONAL'
            ? { ...o, discountPercentage: number }
            : { ...o, ticketAmount: number },
        );

        const maxAvailable = calculateOrganizerMaxAvailable(
          newOrganizers,
          state.event.inviteCondition,
        );

        return {
          organizers: newOrganizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    updateOrganizerNumber: (organizer, number, type) => {
      set((state) => {
        const newOrganizers = state.organizers.map((o) =>
          o.id === organizer.id
            ? type === 'TRADITIONAL'
              ? { ...o, discountPercentage: number }
              : { ...o, ticketAmount: number }
            : o,
        );

        const maxAvailable = calculateOrganizerMaxAvailable(
          newOrganizers,
          state.event.inviteCondition,
        );

        return {
          organizers: newOrganizers,
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    addTicketType: (ticketType) => {
      const newID = crypto.randomUUID();
      set((state) => ({
        ticketTypes: [...state.ticketTypes, { ...ticketType, id: newID }],
      }));
    },
    updateTicketType: (
      id: string,
      updatedTicketType: CreateTicketTypeSchema,
    ) => {
      set((state) => ({
        ticketTypes: state.ticketTypes.map((t) =>
          t.id === id ? { ...t, ...updatedTicketType } : t,
        ),
      }));
    },
    deleteTicketType: (id: string) => {
      set((state) => ({
        ticketTypes: state.ticketTypes.filter((t) => t.id !== id),
      }));
    },
    addOrganizerTicketType: () => {
      set((state) => {
        const maxAvailable = calculateOrganizerMaxAvailable(
          state.organizers,
          state.event.inviteCondition,
        );

        return {
          ticketTypes: [
            ...state.ticketTypes,
            {
              id: crypto.randomUUID(),
              name: ORGANIZER_TICKET_TYPE_NAME,
              description: 'Tickets para los organizadores',
              price: 0,
              maxAvailable,
              maxPerPurchase: 1,
              category: 'FREE',
              startingDate: state.event.startingDate ?? null,
              lowStockThreshold: null,
              imageUrl: null,
              maxSellDate: null,
              scanLimit: null,
              visibleInWeb: false,
              organizers: [],
              allowMultipleScans: false,
            },
          ],
        };
      });
    },
    updateOrganizerTicketType: () => {
      set((state) => {
        const maxAvailable = calculateOrganizerMaxAvailable(
          state.organizers,
          state.event.inviteCondition,
        );

        return {
          ticketTypes: updateOrganizerTicketTypeMaxAvailable(
            state.ticketTypes,
            maxAvailable,
          ),
        };
      });
    },
    reorderTicketTypes: (activeId, overId) => {
      set((state) => {
        const fromIndex = state.ticketTypes.findIndex((t) => t.id === activeId);
        const toIndex = state.ticketTypes.findIndex((t) => t.id === overId);

        return {
          ticketTypes: moveItem(state.ticketTypes, fromIndex, toIndex),
        };
      });
    },
    setQuestions: (questions) => {
      set(() => ({ questions }));
    },
    addQuestion: () => {
      set((state) => ({
        questions: [...state.questions, { text: '', isRequired: false }],
      }));
    },
    removeQuestion: (index) => {
      set((state) => ({
        questions: state.questions.filter((_, i) => i !== index),
      }));
    },
    updateQuestion: (index, data) => {
      set((state) => ({
        questions: state.questions.map((question, i) =>
          i === index ? { ...question, ...data } : question,
        ),
      }));
    },
  }));
};
// https://zustand.docs.pmnd.rs/guides/nextjs
