'use client';

import { SelectGroup } from '@radix-ui/react-select';
import { type StrictColumnDef } from '@tanstack/react-table';
import { format as formatPhoneNumber } from 'libphonenumber-js';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Cake,
  MoreHorizontal,
  SquareKanban,
  UserPlusIcon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Word } from '@/components/instance/Word';
import { CreateOrganizerForm } from '@/components/admin/users/CreateOrganizerForm';
import { DataTable } from '@/components/common/DataTable';
import { SendToWorkboardDialog } from '@/components/marketing/SendToWorkboardDialog';
import { useCan } from '@/components/rbac/PermissionsProvider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  BIRTH_MONTH_OPTIONS,
  formatDateOnly,
  tryDateOnlyToLocalDate,
} from '@/lib/date-only';
import {
  MAX_CONTACTS_PER_REQUEST,
  WORKBOARD_NAME,
} from '@/lib/marketing/workboard';
import { genderTranslation } from '@/lib/translations';
import { daysUntilBirthday } from '@/lib/utils';
import { type EmittedBuyerTable } from '@/server/schemas/emitted-tickets';

// Create a wrapper type that includes an id field for the DataTable
type EmittedBuyerTableWithId = EmittedBuyerTable & {
  id: string;
  buyerCode: string;
};

export const emittedBuyerColumns: StrictColumnDef<EmittedBuyerTableWithId>[] = [
  {
    accessorKey: 'buyerCode',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          ID
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      return <p className='text-sm p-2'>{row.original.buyerCode}</p>;
    },
    meta: {
      exportValue: (row) => row.original.buyerCode,
      exportHeader: 'ID',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = Number(rowA.getValue(columnId)) || 0;
      const b = Number(rowB.getValue(columnId)) || 0;
      return a - b;
    },
  },
  {
    accessorKey: 'fullName',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Nombre
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      const fullName = row.original.fullName;
      return <p className='text-sm p-2'>{fullName}</p>;
    },
    meta: {
      exportValue: (row) => row.original.fullName,
      exportHeader: 'Nombre',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = String(rowA.getValue(columnId) || '').toLowerCase();
      const b = String(rowB.getValue(columnId) || '').toLowerCase();
      return a.localeCompare(b);
    },
  },
  {
    accessorKey: 'birthDate',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Fecha de Nacimiento
          {sorted === 'asc' && (
            <>
              <Cake className='h-4 w-4' />
              <ArrowUp className='h-4 w-4' />
            </>
          )}
          {sorted === 'desc' && (
            <>
              <Cake className='h-4 w-4' />
              <ArrowDown className='h-4 w-4' />
            </>
          )}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    meta: {
      exportValue: (row) => formatDateOnly(row.original.birthDate),
      exportHeader: 'Fecha de Nacimiento',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = daysUntilBirthday(rowA.getValue(columnId) as string);
      const b = daysUntilBirthday(rowB.getValue(columnId) as string);
      return a - b; // el más cercano al cumple va primero
    },
    cell: ({ row }) => {
      const birthDate = row.original.birthDate;
      const parsed = tryDateOnlyToLocalDate(birthDate);
      return (
        <p
          className={parsed ? 'text-sm p-2' : 'text-sm p-2 text-amber-800'}
          title={parsed ? undefined : 'Fecha inválida'}
        >
          {formatDateOnly(birthDate)}
        </p>
      );
    },
  },
  {
    accessorKey: 'age',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Edad
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      const age = row.original.age;
      return <p className='text-sm p-2'>{age}</p>;
    },
    meta: {
      exportValue: (row) => String(row.original.age),
      exportHeader: 'Edad',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = Number(rowA.getValue(columnId)) || 0;
      const b = Number(rowB.getValue(columnId)) || 0;
      return a - b;
    },
  },
  {
    accessorKey: 'dni',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          DNI/Pasaporte
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      return <p className='text-sm p-2'>{row.original.dni}</p>;
    },
    meta: {
      exportValue: (row) => row.original.dni,
      exportHeader: 'DNI/Pasaporte',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = String(rowA.getValue(columnId) || '').toLowerCase();
      const b = String(rowB.getValue(columnId) || '').toLowerCase();
      return a.localeCompare(b);
    },
  },
  {
    accessorKey: 'gender',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Género
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    meta: {
      exportValue: (row) => {
        const gender = row.original.gender;
        return gender
          ? genderTranslation[gender as keyof typeof genderTranslation]
          : '-';
      },
      exportHeader: 'Género',
    },
    sortingFn: (rowA, rowB) => {
      const genderA = rowA.original.gender;
      const genderB = rowB.original.gender;
      const a = genderA
        ? genderTranslation[genderA as keyof typeof genderTranslation]
        : '-';
      const b = genderB
        ? genderTranslation[genderB as keyof typeof genderTranslation]
        : '-';
      return a.localeCompare(b);
    },
    cell: ({ row }) => {
      const gender = row.original.gender;
      return (
        <p className='text-sm p-2'>
          {gender
            ? genderTranslation[gender as keyof typeof genderTranslation]
            : '-'}
        </p>
      );
    },
  },
  {
    accessorKey: 'phoneNumber',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Teléfono
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      const phoneNumber = row.original.phoneNumber;
      if (!phoneNumber) return '-';
      return (
        <a
          href={`https://wa.me/${phoneNumber}`}
          target='_blank'
          rel='noopener noreferrer'
          onClick={(e) => e.stopPropagation()}
          className='text-sm p-2 underline text-blue-500 hover:text-blue-500/75'
        >
          {formatPhoneNumber(phoneNumber, 'INTERNATIONAL')}
        </a>
      );
    },
    meta: {
      exportValue: (row) =>
        formatPhoneNumber(row.original.phoneNumber, 'INTERNATIONAL') || '-',
      exportHeader: 'Teléfono',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = String(rowA.getValue(columnId) || '').toLowerCase();
      const b = String(rowB.getValue(columnId) || '').toLowerCase();
      return a.localeCompare(b);
    },
  },
  {
    accessorKey: 'mail',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Mail
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      const mail = row.original.mail;
      return <p className='text-sm p-2'>{mail}</p>;
    },
    meta: {
      exportValue: (row) => row.original.mail,
      exportHeader: 'Mail',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = String(rowA.getValue(columnId) || '').toLowerCase();
      const b = String(rowB.getValue(columnId) || '').toLowerCase();
      return a.localeCompare(b);
    },
  },
  {
    accessorKey: 'instagram',
    header: ({ column }) => {
      const sorted = column.getIsSorted();
      return (
        <Button
          variant='ghost'
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          className='flex items-center gap-2 font-bold'
        >
          Instagram
          {sorted === 'asc' && <ArrowUp className='h-4 w-4' />}
          {sorted === 'desc' && <ArrowDown className='h-4 w-4' />}
          {!sorted && <ArrowUpDown className='h-4 w-4' />}
        </Button>
      );
    },
    cell: ({ row }) => {
      const instagram = row.original.instagram;
      if (!instagram) return '-';
      return <p className='text-sm p-2'>{instagram}</p>;
    },
    meta: {
      exportValue: (row) => row.original.instagram || '-',
      exportHeader: 'Instagram',
    },
    sortingFn: (rowA, rowB, columnId) => {
      const a = String(rowA.getValue(columnId) || '').toLowerCase();
      const b = String(rowB.getValue(columnId) || '').toLowerCase();
      return a.localeCompare(b);
    },
  },
  {
    id: 'actions',
    accessorKey: 'actions',
    header: ({ column }) => {
      return <p className='text-sm p-2'></p>;
    },
    cell: ({ row }) => {
      const [open, setOpen] = useState(false); // eslint-disable-line react-hooks/rules-of-hooks
      const [createOrganizerOpen, setCreateOrganizerOpen] = useState(false); // eslint-disable-line react-hooks/rules-of-hooks
      return (
        <>
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant='ghost'
                className='h-8 w-8 p-0 hover:bg-gray-500/20'
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end'>
              <DropdownMenuLabel>Acciones</DropdownMenuLabel>
              <DropdownMenuItem
                className='flex cursor-pointer items-center justify-between'
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  setCreateOrganizerOpen(true);
                }}
              >
                <div className='flex justify-between gap-2 w-full cursor-pointer'>
                  <span>
                    Hacer <Word of='organizer' />
                  </span>
                  <UserPlusIcon />
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <CreateOrganizerForm
            open={createOrganizerOpen}
            onOpenChange={setCreateOrganizerOpen}
            initialData={{
              fullName: row.original.fullName,
              email: row.original.mail,
              birthDate: row.original.birthDate,
              dni: row.original.dni,
              gender: row.original.gender,
              phoneNumber: row.original.phoneNumber ?? '',
              instagram: row.original.instagram ?? '',
            }}
          />
        </>
      );
    },
    meta: {
      exportValue: (row) => '-',
      exportHeader: 'Acciones',
    },
  },
];

const SELECT_COLUMN_ID = 'select';
const EXPORT_EXCLUDED = [SELECT_COLUMN_ID];

/** Casilla para mandar gente a la Mesa de Trabajo. */
function selectColumn({
  selected,
  allSelected,
  onSelect,
  onSelectAll,
}: {
  selected: ReadonlySet<string>;
  allSelected: boolean;
  onSelect: (dni: string, value: boolean) => void;
  onSelectAll: (value: boolean) => void;
}): StrictColumnDef<EmittedBuyerTableWithId> {
  // La celda entera es la zona táctil: errarle a la casilla abría la ficha.
  const cellClassName =
    'flex min-h-10 min-w-10 cursor-pointer items-center justify-center';
  return {
    id: SELECT_COLUMN_ID,
    size: 40,
    header: () => (
      <label className={cellClassName}>
        <Checkbox
          checked={allSelected}
          onCheckedChange={(value) => onSelectAll(value === true)}
          aria-label='Elegir a todos los resultados'
        />
      </label>
    ),
    cell: ({ row }) => (
      <label
        className={cellClassName}
        onClick={(event) => event.stopPropagation()}
      >
        <Checkbox
          checked={selected.has(row.original.dni)}
          onCheckedChange={(value) =>
            onSelect(row.original.dni, value === true)
          }
          aria-label={`Elegir a ${row.original.fullName}`}
        />
      </label>
    ),
    meta: { exportValue: () => '', exportHeader: '' },
  };
}

interface TicketsTableProps {
  columns: StrictColumnDef<EmittedBuyerTableWithId, unknown>[];
  data: (EmittedBuyerTable & { buyerCode: string })[];
  clickableRow?: boolean;
  onClickRow?: (id: string) => void;
}

export function DatabaseTable({
  columns,
  data,
  clickableRow = true,
  onClickRow,
}: TicketsTableProps) {
  const router = useRouter();

  const [globalFilter, setGlobalFilter] = useState('');
  const [selectedMonth, setSelectedMonth] = useState<string>('0');

  const dataWithId: EmittedBuyerTableWithId[] = data.map((item) => ({
    ...item,
    id: item.dni,
    buyerCode: item.buyerCode,
  }));

  // Filter by month of birth
  const dataWithIdFilteredByMonth = useMemo(() => {
    return selectedMonth !== '0'
      ? dataWithId.filter((p) => {
          const birthDate = tryDateOnlyToLocalDate(p.birthDate);
          if (!birthDate) return false;
          return birthDate.getMonth() + 1 === Number(selectedMonth);
        })
      : dataWithId;
  }, [dataWithId, selectedMonth]);

  // Filter data based on global filter
  const filteredData = useMemo(() => {
    return dataWithIdFilteredByMonth.filter((item) => {
      if (!globalFilter) return true;

      const searchValue = globalFilter
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

      const searchableFields = [
        item.dni,
        item.fullName,
        item.phoneNumber,
        item.mail,
        item.instagram,
      ].filter(Boolean);

      return searchableFields.some((field) => {
        const normalizedField = String(field)
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return normalizedField.includes(searchValue);
      });
    });
  }, [dataWithIdFilteredByMonth, globalFilter]);

  const canSendToBoard = useCan('marketing:update');
  // Se conserva al cambiar el filtro: se puede juntar gente de varias búsquedas.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [sendOpen, setSendOpen] = useState(false);

  const tableColumns = useMemo(() => {
    if (!canSendToBoard) return columns;
    return [
      selectColumn({
        selected,
        allSelected:
          filteredData.length > 0 &&
          filteredData.every((item) => selected.has(item.dni)),
        onSelect: (dni, value) =>
          setSelected((current) => {
            const next = new Set(current);
            if (value) next.add(dni);
            else next.delete(dni);
            return next;
          }),
        onSelectAll: (value) =>
          setSelected((current) => {
            const next = new Set(current);
            for (const { dni } of filteredData) {
              if (value) next.add(dni);
              else next.delete(dni);
            }
            return next;
          }),
      }),
      ...columns,
    ];
  }, [canSendToBoard, columns, filteredData, selected]);

  const handleRowClick = (id: string) => {
    if (onClickRow) {
      onClickRow(id);
    } else {
      router.push(`/admin/database/${id}`);
    }
  };

  return (
    <div className='space-y-4'>
      {/* Filter and Actions */}
      <div className='flex items-center justify-between px-4'>
        <div className='flex md:items-center justify-start w-full gap-4 flex-col md:flex-row'>
          <div className='md:w-80 w-full'>
            <p className='text-sm text-accent'>
              Filtrar por nombre, DNI, teléfono, mail o Instagram
            </p>
            <Input
              placeholder='Nombre, DNI, mail...'
              value={globalFilter}
              onChange={(event) => setGlobalFilter(event.target.value)}
              className='max-full self-end'
            />
          </div>
          <div className='flex flex-col'>
            <p className='text-sm text-accent'>Filtrar por mes de nacimiento</p>
            <Select value={selectedMonth} onValueChange={setSelectedMonth}>
              <SelectTrigger className='w-full'>
                <SelectValue placeholder='Filtrar por mes de nacimiento' />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Mes de nacimiento</SelectLabel>
                  {BIRTH_MONTH_OPTIONS.map((m, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          {/* Results count */}
          <p className='text-sm text-accent pt-4'>
            {filteredData.length} de {data.length} resultados
          </p>
          {(globalFilter || selectedMonth !== '0') && (
            <Button
              variant={'ghost'}
              onClick={() => {
                setGlobalFilter('');
                setSelectedMonth('0');
              }}
              className='px-3 py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors self-end'
            >
              Limpiar
            </Button>
          )}
        </div>
      </div>

      <DataTable
        columns={tableColumns}
        data={filteredData}
        onClickRow={clickableRow ? handleRowClick : undefined}
        initialSortingColumn={{
          id: 'buyerCode',
          desc: false,
        }}
        exportFileName={'Base de Datos'}
        requirePasswordForExport={true}
        exportPermission='exports:database'
        exportExcludeColumnIds={EXPORT_EXCLUDED}
      />

      {canSendToBoard && selected.size > 0 && (
        <div
          role='region'
          aria-label='Personas elegidas'
          className='border-stroke sticky bottom-2 z-30 mx-4 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-white p-3 shadow-lg'
        >
          <p className='text-accent-dark flex-1 text-sm font-semibold'>
            {selected.size.toLocaleString('es-AR')}{' '}
            {selected.size === 1 ? 'elegida' : 'elegidas'}
            {selected.size > MAX_CONTACTS_PER_REQUEST &&
              ` (hasta ${MAX_CONTACTS_PER_REQUEST.toLocaleString('es-AR')} por envío)`}
          </p>
          <Button variant='ghost' onClick={() => setSelected(new Set())}>
            Limpiar
          </Button>
          <Button
            className='w-full sm:w-auto'
            disabled={selected.size > MAX_CONTACTS_PER_REQUEST}
            onClick={() => setSendOpen(true)}
          >
            <SquareKanban /> Enviar a {WORKBOARD_NAME}
          </Button>
        </div>
      )}
      {canSendToBoard && (
        <SendToWorkboardDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          dnis={[...selected]}
          onSent={() => setSelected(new Set())}
        />
      )}
    </div>
  );
}
