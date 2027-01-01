import {
  displayPhone,
  formatScanDate,
} from '@/features/contacts/contact-details';
import { instagramHandle } from '@/features/contacts/contact-format';
import { formatDateOnly } from '@/lib/date-only';
import { type Guest, type GuestStatus } from '@/lib/my-guests';
import { exportTableToXlsx } from '@/lib/utils-client';
import { type RouterOutputs } from '@/server/routers/app';

type Ticket = RouterOutputs['emittedTickets']['getByEventId'][number];

const STATUS: Record<GuestStatus, string> = {
  entered: 'Vino',
  pending: 'Falta',
  outsideWindow: 'Fuera de horario',
};

/** El Excel de los invitados que se ven en pantalla, con sus datos. */
export function exportGuestsToXlsx({
  guests,
  tickets,
  organizers,
  eventName,
}: {
  guests: Guest[];
  tickets: Ticket[];
  /** Quién invitó a cada uno; `null` si son todos de la misma persona. */
  organizers: Map<string, string> | null;
  eventName: string;
}) {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  exportTableToXlsx(
    [
      'Nombre',
      'DNI',
      'Teléfono',
      'Mail',
      'Instagram',
      'Nacimiento',
      'Tipo de ticket',
      'Código',
      ...(organizers ? ['Lo invitó'] : []),
      'Registrado',
      'Estado',
      'Ingreso',
    ],
    guests.map((guest) => {
      const ticket = byId.get(guest.id);
      return [
        guest.fullName,
        ticket?.dni ?? '',
        displayPhone(ticket?.phoneNumber ?? null),
        ticket?.mail ?? '',
        instagramHandle(ticket?.instagram ?? null) ?? '',
        ticket?.birthDate ? formatDateOnly(ticket.birthDate) : '',
        guest.ticketTypeName,
        guest.codeShortId === null ? '' : String(guest.codeShortId),
        ...(organizers ? [organizers.get(guest.organizerId) ?? ''] : []),
        ticket ? formatScanDate(ticket.createdAt) : '',
        STATUS[guest.status],
        guest.entryAt ? formatScanDate(guest.entryAt) : '',
      ];
    }),
    // Windows no acepta estos caracteres en el nombre de un archivo.
    `Invitados - ${eventName.replace(/[\\/:*?"<>|]/g, ' ')}`,
  );
}
