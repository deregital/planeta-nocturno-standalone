'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { type Contact } from '@/features/contacts/contact-format';
import { CONTACT_NOTE_MAX_LENGTH } from '@/lib/contacts/contact-scan';

export function DeleteContactDialog({
  contact,
  onClose,
  onConfirm,
}: {
  contact: Contact | null;
  onClose: () => void;
  onConfirm: (contact: Contact) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);

  return (
    <Dialog open={!!contact} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md'>
        {contact && (
          <div className='flex min-w-0 flex-col gap-4'>
            <DialogHeader>
              <DialogTitle className='break-words'>
                ¿Borrar a {contact.fullName} de tus contactos?
              </DialogTitle>
              <DialogDescription>
                Se borra también tu nota. El ticket no cambia: puede entrar
                igual, y si lo volvés a escanear se agenda de nuevo.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className='flex-wrap gap-2'>
              <Button type='button' variant='ghost' onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type='button'
                variant='destructive'
                loading={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await onConfirm(contact);
                    onClose();
                  } catch {
                    // El aviso ya salió; queda abierto para reintentar.
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                Borrar
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditNoteDialog({
  contact,
  onClose,
  onSave,
}: {
  contact: Contact | null;
  onClose: () => void;
  onSave: (contact: Contact, note: string) => Promise<void>;
}) {
  return (
    <Dialog open={!!contact} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-md'>
        {contact && (
          <EditNoteForm
            key={contact.id}
            contact={contact}
            onClose={onClose}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditNoteForm({
  contact,
  onClose,
  onSave,
}: {
  contact: Contact;
  onClose: () => void;
  onSave: (contact: Contact, note: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(contact.note ?? '');
  const [saving, setSaving] = useState(false);

  return (
    <form
      className='flex min-w-0 flex-col gap-4'
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
          await onSave(contact, draft);
          onClose();
        } catch {
          // El aviso ya salió; queda abierto para reintentar.
        } finally {
          setSaving(false);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle className='break-words'>
          Nota de {contact.fullName}
        </DialogTitle>
        <DialogDescription>{contact.eventName}</DialogDescription>
      </DialogHeader>
      <Textarea
        value={draft}
        maxLength={CONTACT_NOTE_MAX_LENGTH}
        onChange={(event) => setDraft(event.target.value)}
        aria-label={`Nota de ${contact.fullName}`}
        placeholder='Ej.: le interesa el stand de bebidas'
        autoFocus
      />
      <DialogFooter className='flex-wrap gap-2'>
        <Button type='button' variant='ghost' onClick={onClose}>
          Cancelar
        </Button>
        <Button type='submit' variant='accent' loading={saving}>
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}
