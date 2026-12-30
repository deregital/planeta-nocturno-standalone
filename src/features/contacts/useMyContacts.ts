'use client';

import { useSession } from 'next-auth/react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  isNetworkError,
  useContactOutbox,
  withTimeout,
} from '@/components/contacts/useContactOutbox';
import { useNetwork } from '@/components/event/individual/scan/useNetwork';
import { type Contact, normalize } from '@/features/contacts/contact-format';
import { trpc } from '@/server/trpc/client';

export const ALL_EVENTS = 'ALL';
/** Filtro de los agendados con un QR de contacto. */
export const NO_EVENT = 'NONE';

/**
 * Los contactos que agendó el usuario, con filtros, notas (también sin señal)
 * y borrado. Sin interfaz: cada edition le pone la suya.
 */
export function useMyContacts() {
  const { data: session } = useSession();
  const utils = trpc.useUtils();
  const { online } = useNetwork();
  const listQuery = trpc.contacts.list.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  // Al abrir con red se suben los escaneos que quedaron sin señal.
  const outbox = useContactOutbox(session?.user?.id ?? null, {
    onSynced: () => void utils.contacts.list.invalidate(),
  });

  const [eventId, setEventId] = useState(ALL_EVENTS);
  const [search, setSearch] = useState('');
  const contacts = useMemo(() => listQuery.data ?? [], [listQuery.data]);

  const events = useMemo(() => {
    const byId = new Map<string, string>();
    for (const contact of contacts) {
      if (contact.eventId) byId.set(contact.eventId, contact.eventName ?? '');
    }
    return [...byId].map(([id, name]) => ({ id, name }));
  }, [contacts]);
  const hasCardContacts = contacts.some((contact) => !contact.eventId);

  const filtered = useMemo(() => {
    const query = normalize(search);
    return contacts.filter(
      (contact) =>
        (eventId === ALL_EVENTS ||
          (eventId === NO_EVENT
            ? !contact.eventId
            : contact.eventId === eventId)) &&
        (!query || normalize(contact.fullName).includes(query)),
    );
  }, [contacts, eventId, search]);

  async function deleteContact(contact: Contact) {
    try {
      await withTimeout((signal) =>
        utils.client.contacts.delete.mutate({ id: contact.id }, { signal }),
      );
    } catch (error) {
      toast.error(
        isNetworkError(error)
          ? 'Necesitás señal para borrar un contacto.'
          : error instanceof Error
            ? error.message
            : 'No se pudo borrar',
      );
      throw error;
    }
    utils.contacts.list.setData(undefined, (prev) =>
      prev?.filter((item) => item.id !== contact.id),
    );
    toast.success(`${contact.fullName} ya no está en tus contactos`);
  }

  async function saveNote(contact: Contact, note: string) {
    const normalized = note.trim() === '' ? null : note.trim();
    const applyLocally = () =>
      utils.contacts.list.setData(undefined, (prev) =>
        prev?.map((item) =>
          item.id === contact.id ? { ...item, note: normalized } : item,
        ),
      );
    try {
      await withTimeout((signal) =>
        utils.client.contacts.updateNote.mutate(
          { id: contact.id, note: normalized },
          { signal },
        ),
      );
      applyLocally();
      toast.success('Nota guardada');
    } catch (error) {
      if (!isNetworkError(error)) {
        toast.error(
          error instanceof Error ? error.message : 'No se pudo guardar',
        );
        throw error;
      }
      await outbox.enqueueNote(contact.id, normalized);
      applyLocally();
      toast.success('Nota guardada en el celular: se sube cuando vuelva');
    }
  }

  return {
    listQuery,
    outbox,
    online,
    contacts,
    filtered,
    events,
    hasCardContacts,
    eventId,
    setEventId,
    search,
    setSearch,
    deleteContact,
    saveNote,
  };
}
