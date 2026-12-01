'use client';

import { type StrictColumnDef } from '@tanstack/react-table';
import { format as formatPhoneNumber } from 'libphonenumber-js';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Pencil,
  ScanLine,
  Share2,
  Trash2,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { type Route } from 'next';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { formatScanTime } from '@/components/contacts/ContactScanCard';
import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import {
  ShareContactsDialog,
  type ShareRequest,
} from '@/components/contacts/ShareContactsDialog';
import {
  isNetworkError,
  useContactOutbox,
  withTimeout,
} from '@/components/contacts/useContactOutbox';
import { DataTable } from '@/components/common/DataTable';
import { useNetwork } from '@/components/event/individual/scan/useNetwork';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  CONTACT_NOTE_MAX_LENGTH,
  MAX_SHARED_CONTACTS,
} from '@/lib/contacts/contact-scan';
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

/** Encabezado que ordena, igual que en las otras tablas del sistema. */
function SortableHeader({
  label,
  column,
}: {
  label: string;
  column: {
    getIsSorted: () => false | 'asc' | 'desc';
    toggleSorting: (desc?: boolean) => void;
  };
}) {
  const sorted = column.getIsSorted();
  return (
    <Button
      variant='ghost'
      onClick={() => column.toggleSorting(sorted === 'asc')}
      className='flex items-center gap-2 font-bold'
    >
      {label}
      {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
      {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
      {!sorted && <ArrowUpDown className='h-4 w-4' />}
    </Button>
  );
}

/** Columna de acciones: no va al Excel. */
const SHARE_COLUMN_ID = 'share';
const EXPORT_EXCLUDED = [SHARE_COLUMN_ID];

function contactColumns(
  onEditNote: (contact: Contact) => void,
  onShare: (contact: Contact) => void,
  onDelete: (contact: Contact) => void,
): StrictColumnDef<Contact>[] {
  return [
    {
      accessorKey: 'fullName',
      header: ({ column }) => <SortableHeader label='Nombre' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm font-medium'>{row.original.fullName}</p>
      ),
      meta: {
        exportValue: (row) => row.original.fullName,
        exportHeader: 'Nombre',
      },
    },
    {
      accessorKey: 'age',
      header: ({ column }) => <SortableHeader label='Edad' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{row.original.age ?? '-'}</p>
      ),
      meta: {
        exportValue: (row) =>
          row.original.age === null ? '' : String(row.original.age),
        exportHeader: 'Edad',
      },
    },
    {
      accessorKey: 'phoneNumber',
      header: 'Teléfono',
      cell: ({ row }) => {
        const url = whatsappUrl(row.original.phoneNumber);
        if (!url) return <p className='p-2 text-sm'>-</p>;
        return (
          <a
            href={url}
            target='_blank'
            rel='noopener noreferrer'
            className='p-2 text-sm text-blue-500 underline hover:text-blue-500/75'
          >
            {displayPhone(row.original.phoneNumber)}
          </a>
        );
      },
      meta: {
        exportValue: (row) => displayPhone(row.original.phoneNumber),
        exportHeader: 'Teléfono',
      },
      enableSorting: false,
    },
    {
      accessorKey: 'mail',
      header: ({ column }) => <SortableHeader label='Mail' column={column} />,
      cell: ({ row }) => (
        <a
          href={`mailto:${row.original.mail}`}
          className='p-2 text-sm text-blue-500 underline hover:text-blue-500/75'
        >
          {row.original.mail}
        </a>
      ),
      meta: {
        exportValue: (row) => row.original.mail,
        exportHeader: 'Mail',
      },
    },
    {
      accessorKey: 'instagram',
      header: 'Instagram',
      cell: ({ row }) => {
        const handle = instagramHandle(row.original.instagram);
        if (!handle) return <p className='p-2 text-sm'>-</p>;
        return (
          <a
            href={`https://instagram.com/${encodeURIComponent(handle)}`}
            target='_blank'
            rel='noopener noreferrer'
            className='p-2 text-sm text-blue-500 underline hover:text-blue-500/75'
          >
            @{handle}
          </a>
        );
      },
      meta: {
        exportValue: (row) => instagramHandle(row.original.instagram) ?? '',
        exportHeader: 'Instagram',
      },
      enableSorting: false,
    },
    {
      accessorKey: 'eventName',
      header: ({ column }) => <SortableHeader label='Evento' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{row.original.eventName}</p>
      ),
      meta: {
        exportValue: (row) => row.original.eventName,
        exportHeader: 'Evento',
      },
    },
    {
      accessorKey: 'scannedAt',
      header: ({ column }) => (
        <SortableHeader label='Escaneado' column={column} />
      ),
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{formatScanTime(row.original.scannedAt)}</p>
      ),
      meta: {
        exportValue: (row) => formatScanTime(row.original.scannedAt),
        exportHeader: 'Escaneado',
      },
      sortingFn: (a, b) =>
        Date.parse(a.original.scannedAt) - Date.parse(b.original.scannedAt),
    },
    {
      accessorKey: 'note',
      header: 'Nota',
      cell: ({ row }) => (
        <div className='flex min-w-48 items-start gap-1 p-2'>
          <p className='min-w-0 flex-1 text-sm whitespace-pre-line break-words'>
            {row.original.note ?? '-'}
          </p>
          <Button
            variant='ghost'
            size='icon'
            aria-label={`Editar la nota de ${row.original.fullName}`}
            onClick={(event) => {
              event.stopPropagation();
              onEditNote(row.original);
            }}
          >
            <Pencil />
          </Button>
        </div>
      ),
      meta: {
        exportValue: (row) => row.original.note ?? '',
        exportHeader: 'Nota',
      },
      enableSorting: false,
    },
    {
      accessorKey: 'sharedByName',
      header: 'Origen',
      cell: ({ row }) => (
        <p className='p-2 text-sm'>
          {row.original.sharedByName
            ? `Compartido por ${row.original.sharedByName}`
            : 'Escaneado'}
        </p>
      ),
      meta: {
        exportValue: (row) =>
          row.original.sharedByName
            ? `Compartido por ${row.original.sharedByName}`
            : 'Escaneado',
        exportHeader: 'Origen',
      },
      enableSorting: false,
    },
    {
      id: SHARE_COLUMN_ID,
      header: '',
      cell: ({ row }) => (
        <div className='flex items-center gap-1'>
          <Button
            variant='ghost'
            size='sm'
            onClick={(event) => {
              event.stopPropagation();
              onShare(row.original);
            }}
          >
            <Share2 />
            Compartir
          </Button>
          <Button
            variant='destructiveGhost'
            size='sm'
            onClick={(event) => {
              event.stopPropagation();
              onDelete(row.original);
            }}
          >
            <Trash2 />
            Borrar
          </Button>
        </div>
      ),
      meta: { exportValue: null, exportHeader: null },
      enableSorting: false,
    },
  ];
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
  const [editing, setEditing] = useState<Contact | null>(null);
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

  const [sharing, setSharing] = useState<ShareRequest | null>(null);
  const [deleting, setDeleting] = useState<Contact | null>(null);
  const columns = useMemo(
    () =>
      contactColumns(
        setEditing,
        (contact) =>
          setSharing({ contactIds: [contact.id], label: contact.fullName }),
        setDeleting,
      ),
    [],
  );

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
  const tooManyToShare = filtered.length > MAX_SHARED_CONTACTS;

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

  const filtering = search !== '' || eventId !== ALL_EVENTS;

  return (
    <div className='flex w-full min-w-0 flex-col gap-4 py-4'>
      <div className='flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between'>
        <h1 className='text-3xl font-bold text-accent'>Mis contactos</h1>
        {/* Función principal: en el celular ocupa todo el ancho y es alto
            para tocarlo con una mano en el stand. */}
        <Button
          asChild
          variant='accent'
          className='h-16 w-full gap-3 text-xl font-bold sm:h-10 sm:w-auto sm:gap-2 sm:text-base'
        >
          <Link href={'/organization/contacts/scan' as Route}>
            <ScanLine className='size-7 sm:size-5' />
            Escanear contacto
          </Link>
        </Button>
      </div>

      <div className='px-4'>
        <ContactsStatusBar outbox={outbox} online={online} />
      </div>

      <div className='flex flex-col gap-4 px-4 md:flex-row md:items-end'>
        <div className='w-full md:w-80'>
          <p className='text-sm text-accent'>Filtrar por nombre</p>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder='Nombre...'
            aria-label='Filtrar por nombre'
          />
        </div>
        <div className='w-full min-w-0 md:w-72'>
          <p className='text-sm text-accent'>Filtrar por evento</p>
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
        </div>
        <p className='text-sm text-accent md:pb-2'>
          {filtered.length} de {contacts.length} resultados
        </p>
        {filtering && (
          <Button
            variant='ghost'
            onClick={() => {
              setSearch('');
              setEventId(ALL_EVENTS);
            }}
            className='self-start px-3 py-2 text-sm text-gray-500 hover:text-gray-700 md:self-end'
          >
            Limpiar
          </Button>
        )}
      </div>

      {listQuery.isError ? (
        <div className='flex flex-col items-start gap-2 px-4'>
          <p className='text-accent-dark'>
            {isNetworkError(listQuery.error)
              ? 'Sin señal: no se pudo traer la lista.'
              : listQuery.error.message}
          </p>
          <Button variant='accent' onClick={() => void listQuery.refetch()}>
            Reintentar
          </Button>
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          isLoading={listQuery.isLoading}
          initialSortingColumn={{ id: 'scannedAt', desc: true }}
          exportFileName='Mis contactos'
          exportPermission='organizer:contacts'
          exportExcludeColumnIds={EXPORT_EXCLUDED}
          headerActions={
            filtered.length > 0 && (
              <div className='flex flex-col items-start gap-1'>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={tooManyToShare}
                  onClick={() =>
                    setSharing({
                      contactIds: filtered.map((contact) => contact.id),
                      label:
                        filtered.length === 1
                          ? filtered[0]!.fullName
                          : `${filtered.length} contactos`,
                    })
                  }
                >
                  <Share2 className='mr-2 size-4' />
                  Compartir {filtered.length === 1 ? 'contacto' : 'lista'}
                </Button>
                {tooManyToShare && (
                  <p className='text-xs text-accent-dark/70'>
                    Hasta {MAX_SHARED_CONTACTS} por QR: filtrá por evento o
                    nombre.
                  </p>
                )}
              </div>
            )
          }
          noResultsPlaceholder={
            contacts.length === 0
              ? 'Todavía no agendaste a nadie. Tocá "Escanear contacto" y escaneá el QR del ticket de la gente que pasa por tu stand.'
              : 'No hay contactos con esos filtros'
          }
        />
      )}

      <ShareContactsDialog request={sharing} onClose={() => setSharing(null)} />

      <DeleteContactDialog
        contact={deleting}
        onClose={() => setDeleting(null)}
        onConfirm={deleteContact}
      />

      <EditNoteDialog
        contact={editing}
        onClose={() => setEditing(null)}
        onSave={saveNote}
      />
    </div>
  );
}

function DeleteContactDialog({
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

function EditNoteDialog({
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
