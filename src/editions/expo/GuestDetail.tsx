'use client';

import { Download, Send } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { WhatsApp } from '@/components/icons/WhatsApp';
import { useCan } from '@/components/rbac/PermissionsProvider';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '@/editions/expo/ui';
import {
  displayPhone,
  formatScanDate,
} from '@/features/contacts/contact-details';
import {
  instagramHandle,
  whatsappUrl,
} from '@/features/contacts/contact-format';
import { downloadTicketPdf } from '@/features/tickets/download-ticket-pdf';
import { formatDateOnly } from '@/lib/date-only';
import { type Guest } from '@/lib/my-guests';
import { trpc } from '@/server/trpc/client';

const LINK_CLASS = 'text-button underline underline-offset-2';

/** Los datos de un invitado y lo que se puede hacer con su ticket. */
export default function GuestDetail({
  eventId,
  guest,
  organizer,
  onClose,
}: {
  eventId: string;
  guest: Guest;
  /** Quién lo invitó, si la lista es de un equipo. */
  organizer?: string;
  onClose: () => void;
}) {
  const canResend = useCan('tickets:resend');
  const canDownload = useCan('tickets:download');
  const [downloading, setDownloading] = useState(false);
  // La lista sólo trae nombres: los datos se piden al abrir el primero.
  const { data: tickets, isError } = trpc.emittedTickets.getByEventId.useQuery(
    { eventId },
    { staleTime: 60_000 },
  );
  const resend = trpc.emittedTickets.send.useMutation({
    onSuccess: () => toast.success('Ticket enviado'),
    onError: (error) => toast.error(error.message),
  });
  const ticket = tickets?.find((item) => item.id === guest.id);
  const whatsapp = whatsappUrl(ticket?.phoneNumber ?? null);
  const instagram = instagramHandle(ticket?.instagram ?? null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle className='ph-mask pr-6 break-words'>
            {guest.fullName}
          </DialogTitle>
          <DialogDescription>
            {guest.status === 'pending' || !guest.entryAt
              ? 'Todavía no vino'
              : `${guest.status === 'entered' ? 'Vino' : 'Se escaneó fuera de horario'} el ${formatScanDate(guest.entryAt)}`}
          </DialogDescription>
        </DialogHeader>

        {ticket ? (
          <dl className='ph-mask grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[15px] [&_dd]:break-words [&_dt]:text-neutral-600'>
            <dt>Teléfono</dt>
            <dd>{displayPhone(ticket.phoneNumber) || '-'}</dd>
            <dt>Mail</dt>
            <dd>
              {ticket.mail ? (
                <a href={`mailto:${ticket.mail}`} className={LINK_CLASS}>
                  {ticket.mail}
                </a>
              ) : (
                '-'
              )}
            </dd>
            {instagram && (
              <>
                <dt>Instagram</dt>
                <dd>
                  <a
                    href={`https://instagram.com/${encodeURIComponent(instagram)}`}
                    target='_blank'
                    rel='noopener noreferrer'
                    className={LINK_CLASS}
                  >
                    @{instagram}
                  </a>
                </dd>
              </>
            )}
            <dt>DNI</dt>
            <dd>{ticket.dni || '-'}</dd>
            {ticket.birthDate && (
              <>
                <dt>Nacimiento</dt>
                <dd>{formatDateOnly(ticket.birthDate)}</dd>
              </>
            )}
            <dt>Ticket</dt>
            <dd>{guest.ticketTypeName}</dd>
            {organizer && (
              <>
                <dt>Lo invitó</dt>
                <dd>{organizer}</dd>
              </>
            )}
            <dt>Registrado</dt>
            <dd>{formatScanDate(ticket.createdAt)}</dd>
          </dl>
        ) : (
          <p className='py-6 text-center text-[15px] text-neutral-600'>
            {isError || tickets
              ? 'No pudimos cargar sus datos.'
              : 'Cargando sus datos…'}
          </p>
        )}

        {ticket && (
          <div className='flex flex-col gap-2'>
            {whatsapp && (
              <a
                href={whatsapp}
                target='_blank'
                rel='noopener noreferrer'
                className={PRIMARY_BUTTON_CLASS}
              >
                <WhatsApp color='currentColor' />
                Escribirle por WhatsApp
              </a>
            )}
            {canResend && (
              <button
                type='button'
                disabled={resend.isPending}
                onClick={() => resend.mutate({ ticketId: guest.id })}
                className={SECONDARY_BUTTON_CLASS}
              >
                <Send className='size-[18px] shrink-0' strokeWidth={1.5} />
                {resend.isPending ? 'Enviando…' : 'Reenviarle el ticket'}
              </button>
            )}
            {canDownload && (
              <button
                type='button'
                disabled={downloading}
                onClick={async () => {
                  setDownloading(true);
                  await downloadTicketPdf(guest);
                  setDownloading(false);
                }}
                className={SECONDARY_BUTTON_CLASS}
              >
                <Download className='size-[18px] shrink-0' strokeWidth={1.5} />
                Descargar el ticket
              </button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
