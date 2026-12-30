'use client';

import { type StrictColumnDef } from '@tanstack/react-table';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Pencil,
  QrCode,
  ScanLine,
  Trash2,
} from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import {
  DeleteContactDialog,
  EditNoteDialog,
} from '@/components/contacts/ContactDialogs';
import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import { MyContactQrDialog } from '@/components/contacts/MyContactQrDialog';
import { isNetworkError } from '@/components/contacts/useContactOutbox';
import { DataTable } from '@/components/common/DataTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CONTACT_EXPORT,
  displayPhone,
  formatScanDate,
} from '@/features/contacts/contact-details';
import {
  type Contact,
  instagramHandle,
  SOURCE_LABEL,
  whatsappUrl,
} from '@/features/contacts/contact-format';
import {
  ALL_EVENTS,
  NO_EVENT,
  useMyContacts,
} from '@/features/contacts/useMyContacts';
import { type ContactCardData } from '@/lib/contacts/vcard';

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

function exportMeta(column: keyof typeof CONTACT_EXPORT) {
  const { header, value } = CONTACT_EXPORT[column];
  return {
    exportValue: (row: { original: Contact }) => value(row.original),
    exportHeader: header,
  };
}

/** Columna de acciones: no va al Excel. */
const ACTIONS_COLUMN_ID = 'actions';
const EXPORT_EXCLUDED = [ACTIONS_COLUMN_ID];

function contactColumns(
  onEditNote: (contact: Contact) => void,
  onDelete: (contact: Contact) => void,
): StrictColumnDef<Contact>[] {
  return [
    {
      accessorKey: 'fullName',
      header: ({ column }) => <SortableHeader label='Nombre' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm font-medium'>{row.original.fullName}</p>
      ),
      meta: exportMeta('fullName'),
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
      meta: exportMeta('note'),
      enableSorting: false,
    },
    {
      accessorKey: 'age',
      header: ({ column }) => <SortableHeader label='Edad' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{row.original.age ?? '-'}</p>
      ),
      meta: exportMeta('age'),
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
      meta: exportMeta('phoneNumber'),
      enableSorting: false,
    },
    {
      accessorKey: 'mail',
      header: ({ column }) => <SortableHeader label='Mail' column={column} />,
      cell: ({ row }) =>
        row.original.mail ? (
          <a
            href={`mailto:${row.original.mail}`}
            className='p-2 text-sm text-blue-500 underline hover:text-blue-500/75'
          >
            {row.original.mail}
          </a>
        ) : (
          <p className='p-2 text-sm'>-</p>
        ),
      meta: exportMeta('mail'),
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
      meta: exportMeta('instagram'),
      enableSorting: false,
    },
    {
      accessorKey: 'eventName',
      header: ({ column }) => <SortableHeader label='Evento' column={column} />,
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{row.original.eventName ?? '-'}</p>
      ),
      meta: exportMeta('eventName'),
    },
    {
      accessorKey: 'source',
      header: 'Origen',
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{SOURCE_LABEL[row.original.source]}</p>
      ),
      meta: exportMeta('source'),
      enableSorting: false,
    },
    {
      accessorKey: 'scannedAt',
      header: ({ column }) => (
        <SortableHeader label='Escaneado' column={column} />
      ),
      cell: ({ row }) => (
        <p className='p-2 text-sm'>{formatScanDate(row.original.scannedAt)}</p>
      ),
      meta: exportMeta('scannedAt'),
      sortingFn: (a, b) =>
        Date.parse(a.original.scannedAt) - Date.parse(b.original.scannedAt),
    },
    {
      id: ACTIONS_COLUMN_ID,
      header: '',
      cell: ({ row }) => (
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
export function ContactsList({ myCard }: { myCard: ContactCardData }) {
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
  const [editing, setEditing] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState<Contact | null>(null);
  const columns = useMemo(() => contactColumns(setEditing, setDeleting), []);

  const filtering = search !== '' || eventId !== ALL_EVENTS;

  return (
    <div className='flex w-full min-w-0 flex-col gap-4 py-4'>
      <div className='flex flex-col gap-3 px-4 sm:flex-row sm:items-center sm:justify-between'>
        <h1 className='text-3xl font-bold text-accent'>Mis contactos</h1>
        {/* Función principal: en el celular ocupa todo el ancho y es alto
            para tocarlo con una mano en el stand. */}
        <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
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
          <MyContactQrDialog
            card={myCard}
            trigger={
              <Button
                variant='outline'
                className='h-12 w-full gap-2 text-base sm:h-10 sm:w-auto'
              >
                <QrCode className='size-5' />
                Mi QR de contacto
              </Button>
            }
          />
        </div>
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
              {hasCardContacts && (
                <SelectItem value={NO_EVENT}>
                  Sin evento (QR de contacto)
                </SelectItem>
              )}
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
          noResultsPlaceholder={
            contacts.length === 0
              ? 'Todavía no agendaste a nadie. Tocá "Escanear contacto" y escaneá el QR del ticket de la gente que pasa por tu stand.'
              : 'No hay contactos con esos filtros'
          }
        />
      )}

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
