'use client';

import { Download, Mail, Search } from 'lucide-react';
import dynamic from 'next/dynamic';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import { isNetworkError } from '@/components/contacts/useContactOutbox';
import { WhatsApp } from '@/components/icons/WhatsApp';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { type Contact, whatsappUrl } from '@/features/contacts/contact-format';
import {
  ALL_EVENTS,
  NO_EVENT,
  useMyContacts,
} from '@/features/contacts/useMyContacts';

const loadDetail = () => import('@/editions/expo/ContactDetail');
const ContactDetail = dynamic(loadDetail, { ssr: false });

/** Filas por tanda: una feria puede dejar miles de contactos. */
const PAGE_SIZE = 50;

export function ExpoContacts() {
  const {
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
  } = useMyContacts();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [exporting, setExporting] = useState(false);
  const eventOptions = events.length + (hasCardContacts ? 1 : 0);

  // El detalle tiene que abrir sin señal: se baja después de la lista.
  useEffect(() => {
    const timer = setTimeout(() => void loadDetail().catch(() => {}), 2_000);
    return () => clearTimeout(timer);
  }, []);

  async function exportContacts() {
    setExporting(true);
    try {
      // La librería de Excel pesa: se baja recién al usarla.
      const { exportContactsToXlsx } =
        await import('@/features/contacts/export-contacts');
      exportContactsToXlsx(filtered);
    } catch {
      toast.error('No se pudo armar el Excel. Probá cuando tengas señal.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className='mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 px-4 py-6'>
      <div className='flex flex-col gap-1'>
        <h1 className='text-[28px] leading-[34px] font-medium'>Contactos</h1>
        {contacts.length > 0 && (
          <p className='text-[13px] text-neutral-600'>
            {filtered.length === contacts.length
              ? `${contacts.length} en total`
              : `${filtered.length} de ${contacts.length}`}
          </p>
        )}
      </div>

      <ContactsStatusBar outbox={outbox} online={online} />

      <div className='flex flex-col gap-2 sm:flex-row'>
        <div className='flex min-w-0 flex-1 items-center gap-2'>
          <label className='flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-neutral-900/15 bg-white px-3 text-neutral-600 focus-within:border-button'>
            <Search className='size-[18px] shrink-0' strokeWidth={1.5} />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setVisible(PAGE_SIZE);
              }}
              placeholder='Buscar'
              aria-label='Buscar por nombre'
              className='min-w-0 flex-1 bg-transparent text-[17px] text-neutral-900 outline-none'
            />
          </label>
          <button
            type='button'
            aria-label='Descargar Excel'
            disabled={exporting || filtered.length === 0}
            onClick={() => void exportContacts()}
            className='flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-neutral-900/15 bg-white text-neutral-600 disabled:opacity-50'
          >
            <Download className='size-[18px]' strokeWidth={1.5} />
          </button>
        </div>
        {eventOptions > 1 && (
          <Select
            value={eventId}
            onValueChange={(value) => {
              setEventId(value);
              setVisible(PAGE_SIZE);
            }}
          >
            <SelectTrigger
              aria-label='Evento'
              className='h-11! w-full min-w-0 rounded-[10px] border-neutral-900/15 bg-white sm:w-64'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_EVENTS}>Todos los eventos</SelectItem>
              {events.map((event) => (
                <SelectItem key={event.id} value={event.id}>
                  {event.name}
                </SelectItem>
              ))}
              {hasCardContacts && (
                <SelectItem value={NO_EVENT}>
                  Sin evento (QR de contacto)
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        )}
      </div>

      {listQuery.isError ? (
        <Notice>
          {isNetworkError(listQuery.error)
            ? 'Sin señal: no se pudo traer la lista.'
            : listQuery.error.message}
          <Button variant='accent' onClick={() => void listQuery.refetch()}>
            Reintentar
          </Button>
        </Notice>
      ) : listQuery.isLoading ? (
        <Notice>Cargando tus contactos…</Notice>
      ) : filtered.length === 0 ? (
        <Notice>
          {contacts.length === 0
            ? 'Todavía no agendaste a nadie. Tocá "Escanear" y apuntá al QR del ticket de quien pasa por tu stand.'
            : 'No hay contactos con esa búsqueda.'}
        </Notice>
      ) : (
        <>
          {/* ph-mask: son datos personales, no van a los replays de PostHog. */}
          <ul className='ph-mask overflow-hidden rounded-2xl border border-neutral-900/10 bg-white'>
            {filtered.slice(0, visible).map((contact) => (
              <ContactRow
                key={contact.id}
                contact={contact}
                onSelect={setSelected}
              />
            ))}
          </ul>
          {filtered.length > visible && (
            <button
              type='button'
              onClick={() => setVisible((count) => count + PAGE_SIZE)}
              className='h-11 cursor-pointer rounded-[10px] border border-neutral-900/15 bg-white text-[15px] font-medium'
            >
              Mostrar más
            </button>
          )}
        </>
      )}

      {selected && (
        <ContactDetail
          contact={
            contacts.find((contact) => contact.id === selected.id) ?? selected
          }
          onClose={() => setSelected(null)}
          onSaveNote={saveNote}
          onDelete={deleteContact}
        />
      )}
    </div>
  );
}

const ACTION_CLASS =
  'flex size-11 shrink-0 items-center justify-center rounded-[10px] border border-neutral-900/15 bg-white text-neutral-600 hover:bg-neutral-100';

function ContactRow({
  contact,
  onSelect,
}: {
  contact: Contact;
  onSelect: (contact: Contact) => void;
}) {
  const whatsapp = whatsappUrl(contact.phoneNumber);
  return (
    <li className='flex items-center gap-2 border-t border-neutral-900/10 pr-4 first:border-t-0'>
      <button
        type='button'
        onClick={() => onSelect(contact)}
        className='flex min-w-0 flex-1 cursor-pointer flex-col gap-1 py-3 pl-4 text-left'
      >
        <span className='w-full truncate text-[15px] leading-5 font-medium'>
          {contact.fullName}
        </span>
        <span className='w-full truncate text-[13px] leading-4 text-neutral-600'>
          {contact.note ?? 'Sin nota'}
        </span>
      </button>
      {whatsapp && (
        <a
          href={whatsapp}
          target='_blank'
          rel='noopener noreferrer'
          aria-label={`WhatsApp a ${contact.fullName}`}
          className={ACTION_CLASS}
        >
          <WhatsApp color='currentColor' />
        </a>
      )}
      {contact.mail && (
        <a
          href={`mailto:${contact.mail}`}
          aria-label={`Mail a ${contact.fullName}`}
          className={ACTION_CLASS}
        >
          <Mail className='size-[18px]' strokeWidth={1.5} />
        </a>
      )}
    </li>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className='flex flex-col items-center gap-3 rounded-2xl border border-neutral-900/10 bg-white px-4 py-10 text-center text-[15px] text-neutral-600'>
      {children}
    </div>
  );
}
