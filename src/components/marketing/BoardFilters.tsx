'use client';

import { type ReactNode } from 'react';

import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { NO_ASSIGNEE } from '@/lib/marketing/workboard';
import { type RouterOutputs } from '@/server/routers/app';

const ALL = 'all';
type Options = RouterOutputs['marketing']['options'];

/** Filtros del tablero y de los archivados. */
export function BoardFilters({
  searchText,
  onSearchTextChange,
  assignee,
  onAssigneeChange,
  groupId,
  onGroupChange,
  members,
  groups,
  children,
}: {
  searchText: string;
  onSearchTextChange: (text: string) => void;
  assignee: string | null;
  onAssigneeChange: (assignee: string | null) => void;
  groupId: string | null;
  onGroupChange: (groupId: string | null) => void;
  members: Options['members'];
  groups: Options['groups'];
  /** La cuenta de resultados. */
  children: ReactNode;
}) {
  return (
    // En el celular, sin títulos: cada campo ya dice qué filtra.
    <div className='flex min-w-0 flex-wrap items-end gap-2 px-4 md:gap-4'>
      <div className='min-w-0 basis-full md:w-80 md:basis-auto'>
        <p className='text-accent hidden truncate text-sm md:block'>
          Filtrar por nombre, DNI, teléfono, mail o Instagram
        </p>
        <Input
          value={searchText}
          onChange={(event) => onSearchTextChange(event.target.value)}
          aria-label='Buscar contactos'
          placeholder='Nombre, DNI, mail...'
        />
      </div>
      <div className='min-w-0 flex-1 md:w-48 md:flex-none'>
        <p className='text-accent hidden truncate text-sm md:block'>
          Filtrar por responsable
        </p>
        <Select
          value={assignee ?? ALL}
          onValueChange={(value) =>
            onAssigneeChange(value === ALL ? null : value)
          }
        >
          <SelectTrigger
            aria-label='Filtrar por responsable'
            className='w-full min-w-0'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Todo el equipo</SelectItem>
            {members.map((member) => (
              <SelectItem key={member.id} value={member.id}>
                {member.isMe ? 'Mis contactos' : member.name}
              </SelectItem>
            ))}
            <SelectItem value={NO_ASSIGNEE}>Sin responsable</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {groups.length > 0 && (
        <div className='min-w-0 flex-1 md:w-48 md:flex-none'>
          <p className='text-accent hidden truncate text-sm md:block'>
            Filtrar por grupo
          </p>
          <Select
            value={groupId ?? ALL}
            onValueChange={(value) =>
              onGroupChange(value === ALL ? null : value)
            }
          >
            <SelectTrigger
              aria-label='Filtrar por grupo'
              className='w-full min-w-0'
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos los grupos</SelectItem>
              {groups.map((group) => (
                <SelectItem key={group.id} value={group.id}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {children}
    </div>
  );
}
