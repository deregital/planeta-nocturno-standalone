'use client';

import { format as formatPhoneNumber } from 'libphonenumber-js';
import { Download, Pencil, ScanLine, Search } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { type Route } from 'next';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { formatScanTime } from '@/components/contacts/ContactScanCard';
import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import {
  isNetworkError,
  useContactOutbox,
  withTimeout,
} from '@/components/contacts/useContactOutbox';
import { useNetwork } from '@/components/event/individual/scan/useNetwork';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { CONTACT_NOTE_MAX_LENGTH } from '@/lib/contacts/contact-scan';
import { exportTableToXlsx } from '@/lib/utils-client';
import { type RouterOutputs } from '@/server/routers/app';
import { trpc } from '@/server/trpc/client';

type Contact = RouterOutputs['contacts']['list'][number];

const ALL_EVENTS = 'ALL';

function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function displayPhone(phone: string) {
  try {
    return formatPhoneNumber(phone, 'INTERNATIONAL') || phone;
  } catch {
    return phone;
  }
}

function whatsappUrl(phone: string) {
  const digits = phone.replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
}

function instagramHandle(instagram: string | null) {
  const handle = (instagram ?? '').trim().replace(/^@/, '');
  return handle || null;
}

/**
 * "Mis contactos": los que agendó este organizador escaneando tickets, el más
 * nuevo primero, incluidos los de eventos que ya terminaron.
 */
export function ContactsList() {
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
    for (const contact of contacts)
      byId.set(contact.eventId, contact.eventName);
    return [...byId].map(([id, name]) => ({ id, name }));
  }, [contacts]);

  const filtered = useMemo(() => {
    const query = normalize(search);
    return contacts.filter(
      (contact) =>
        (eventId === ALL_EVENTS || contact.eventId === eventId) &&
        (!query || normalize(contact.fullName).includes(query)),
    );
  }, [contacts, eventId, search]);

  function exportContacts() {
    exportTableToXlsx(
      [
        'Nombre',
        'Mail',
        'Teléfono',
        'Instagram',
        'Edad',
        'Evento',
        'Escaneado',
        'Nota',
      ],
      filtered.map((contact) => [
        contact.fullName,
        contact.mail,
        displayPhone(contact.phoneNumber),
        instagramHandle(contact.instagram) ?? '',
        contact.age ?? '',
        contact.eventName,
        formatScanTime(contact.scannedAt),
        contact.note ?? '',
      ]),
      'contactos',
    );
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

  return (
    <div className='flex w-full min-w-0 flex-col gap-4 p-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-3xl font-bold text-accent'>Mis contactos</h1>
        <Button asChild variant='accent'>
          <Link href={'/organization/contacts/scan' as Route}>
            <ScanLine />
            Escanear
          </Link>
        </Button>
      </div>

      <ContactsStatusBar outbox={outbox} online={online} />

      <div className='grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'>
        <div className='relative min-w-0'>
          <Search className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-accent/60' />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder='Buscar por nombre'
            aria-label='Buscar por nombre'
            className='pl-9'
          />
        </div>
        <Select value={eventId} onValueChange={setEventId}>
          <SelectTrigger className='w-full min-w-0' aria-label='Evento'>
            <SelectValue placeholder='Todos los eventos' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_EVENTS}>Todos los eventos</SelectItem>
            {events.map((event) => (
              <SelectItem key={event.id} value={event.id}>
                {event.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant='outline'
          onClick={exportContacts}
          disabled={filtered.length === 0}
        >
          <Download />
          Exportar
        </Button>
      </div>

      {listQuery.isLoading ? (
        <p className='text-accent-dark'>Cargando contactos…</p>
      ) : listQuery.isError ? (
        <div className='flex flex-col items-start gap-2'>
          <p className='text-accent-dark'>
            {isNetworkError(listQuery.error)
              ? 'Sin señal: no se pudo traer la lista.'
              : listQuery.error.message}
          </p>
          <Button variant='accent' onClick={() => void listQuery.refetch()}>
            Reintentar
          </Button>
        </div>
      ) : contacts.length === 0 ? (
        <p className='text-accent-dark'>
          Todavía no agendaste a nadie. Tocá &quot;Escanear&quot; y escaneá el
          QR del ticket de la gente que pasa por tu stand.
        </p>
      ) : (
        <>
          <p className='text-sm text-accent-dark/70'>
            {filtered.length === contacts.length
              ? `${contacts.length} ${contacts.length === 1 ? 'contacto' : 'contactos'}`
              : `${filtered.length} de ${contacts.length} contactos`}
          </p>
          <ul className='flex flex-col gap-3'>
            {filtered.map((contact) => (
              <ContactItem
                key={contact.id}
                contact={contact}
                onSaveNote={saveNote}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ContactItem({
  contact,
  onSaveNote,
}: {
  contact: Contact;
  onSaveNote: (contact: Contact, note: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(contact.note ?? '');
  const [saving, setSaving] = useState(false);
  const whatsapp = whatsappUrl(contact.phoneNumber);
  const instagram = instagramHandle(contact.instagram);

  async function save() {
    setSaving(true);
    try {
      await onSaveNote(contact, draft);
      setEditing(false);
    } catch {
      // El aviso ya salió; queda abierto para reintentar.
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className='flex min-w-0 flex-col gap-2 rounded-xl border-2 border-stroke bg-white p-3 text-sm text-accent-dark'>
      <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
        <p className='min-w-0 text-base font-bold break-words'>
          {contact.fullName}
          {contact.age !== null && (
            <span className='font-normal text-accent-dark/70'>
              {' '}
              · {contact.age} años
            </span>
          )}
        </p>
        <span className='text-xs text-accent-dark/70'>
          {formatScanTime(contact.scannedAt)}
        </span>
      </div>
      <p className='min-w-0 break-words text-accent-dark/80'>
        {contact.eventName}
      </p>
      <div className='flex flex-wrap gap-x-4 gap-y-1'>
        <a
          href={`mailto:${contact.mail}`}
          className='min-w-0 break-all text-blue-600 underline'
        >
          {contact.mail}
        </a>
        {whatsapp && (
          <a
            href={whatsapp}
            target='_blank'
            rel='noopener noreferrer'
            className='text-blue-600 underline'
          >
            {displayPhone(contact.phoneNumber)}
          </a>
        )}
        {instagram && (
          <a
            href={`https://instagram.com/${encodeURIComponent(instagram)}`}
            target='_blank'
            rel='noopener noreferrer'
            className='min-w-0 break-all text-blue-600 underline'
          >
            @{instagram}
          </a>
        )}
      </div>
      {editing ? (
        <form
          className='flex flex-col gap-2'
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Textarea
            value={draft}
            maxLength={CONTACT_NOTE_MAX_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            aria-label={`Nota de ${contact.fullName}`}
            className='min-h-16'
            autoFocus
          />
          <div className='flex flex-wrap gap-2'>
            <Button type='submit' variant='accent' loading={saving}>
              Guardar
            </Button>
            <Button
              type='button'
              variant='ghost'
              onClick={() => {
                setDraft(contact.note ?? '');
                setEditing(false);
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : (
        <div className='flex flex-wrap items-start gap-2'>
          {contact.note && (
            <p className='min-w-0 flex-1 rounded-md bg-accent-ultra-light p-2 break-words whitespace-pre-line'>
              {contact.note}
            </p>
          )}
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => {
              setDraft(contact.note ?? '');
              setEditing(true);
            }}
          >
            <Pencil />
            {contact.note ? 'Editar nota' : 'Agregar nota'}
          </Button>
        </div>
      )}
    </li>
  );
}
