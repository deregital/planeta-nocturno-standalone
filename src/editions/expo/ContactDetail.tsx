'use client';

import { useState } from 'react';

import {
  DeleteContactDialog,
  EditNoteDialog,
} from '@/components/contacts/ContactDialogs';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  displayPhone,
  formatScanDate,
} from '@/features/contacts/contact-details';
import {
  type Contact,
  instagramHandle,
  SOURCE_LABEL,
  whatsappUrl,
} from '@/features/contacts/contact-format';

const LINK_CLASS = 'text-button underline underline-offset-2';

export default function ContactDetail({
  contact,
  onClose,
  onSaveNote,
  onDelete,
}: {
  contact: Contact;
  onClose: () => void;
  onSaveNote: (contact: Contact, note: string) => Promise<void>;
  onDelete: (contact: Contact) => Promise<void>;
}) {
  const [step, setStep] = useState<'detail' | 'note' | 'delete'>('detail');
  const whatsapp = whatsappUrl(contact.phoneNumber);
  const instagram = instagramHandle(contact.instagram);

  if (step === 'note') {
    return (
      <EditNoteDialog
        contact={contact}
        onClose={() => setStep('detail')}
        onSave={onSaveNote}
      />
    );
  }
  if (step === 'delete') {
    return (
      <DeleteContactDialog
        contact={contact}
        onClose={() => setStep('detail')}
        onConfirm={async (target) => {
          await onDelete(target);
          onClose();
        }}
      />
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle className='pr-6 break-words'>
            {contact.fullName}
          </DialogTitle>
          <DialogDescription className='break-words whitespace-pre-line'>
            {contact.note ?? 'Sin nota'}
          </DialogDescription>
        </DialogHeader>
        <dl className='ph-mask grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[15px] [&_dd]:break-words [&_dt]:text-neutral-600'>
          <dt>Teléfono</dt>
          <dd>
            {whatsapp ? (
              <a
                href={whatsapp}
                target='_blank'
                rel='noopener noreferrer'
                className={LINK_CLASS}
              >
                {displayPhone(contact.phoneNumber)}
              </a>
            ) : (
              '-'
            )}
          </dd>
          <dt>Mail</dt>
          <dd>
            {contact.mail ? (
              <a href={`mailto:${contact.mail}`} className={LINK_CLASS}>
                {contact.mail}
              </a>
            ) : (
              '-'
            )}
          </dd>
          <dt>Instagram</dt>
          <dd>
            {instagram ? (
              <a
                href={`https://instagram.com/${encodeURIComponent(instagram)}`}
                target='_blank'
                rel='noopener noreferrer'
                className={LINK_CLASS}
              >
                @{instagram}
              </a>
            ) : (
              '-'
            )}
          </dd>
          <dt>Edad</dt>
          <dd>{contact.age ?? '-'}</dd>
          <dt>Evento</dt>
          <dd>{contact.eventName ?? '-'}</dd>
          <dt>Origen</dt>
          <dd>{SOURCE_LABEL[contact.source]}</dd>
          <dt>Agendado</dt>
          <dd>{formatScanDate(contact.scannedAt)}</dd>
        </dl>
        <DialogFooter className='flex-wrap gap-2'>
          <Button variant='destructiveGhost' onClick={() => setStep('delete')}>
            Borrar
          </Button>
          <Button variant='accent' onClick={() => setStep('note')}>
            Editar nota
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
