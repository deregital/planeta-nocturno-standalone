'use client';

import { Check, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { GROUP_NAME_MAX_LENGTH } from '@/lib/marketing/workboard';
import { trpc } from '@/server/trpc/client';

type Group = { id: string; name: string };

function GroupRow({
  group,
  onDeleted,
}: {
  group: Group;
  onDeleted: (groupId: string) => void;
}) {
  const utils = trpc.useUtils();
  const [name, setName] = useState(group.name);
  const [sure, setSure] = useState(false);
  const refresh = () => utils.marketing.invalidate();

  const rename = trpc.marketing.renameGroup.useMutation({
    onSuccess: async () => {
      toast.success('Grupo actualizado');
      await refresh();
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = trpc.marketing.deleteGroup.useMutation({
    onSuccess: async () => {
      toast.success('Grupo eliminado');
      onDeleted(group.id);
      await refresh();
    },
    onError: (error) => toast.error(error.message),
  });

  const changed = name.trim() !== '' && name.trim() !== group.name;

  return (
    <li className='flex min-w-0 flex-wrap items-center gap-2'>
      <form
        className='flex min-w-0 flex-1 gap-2'
        onSubmit={(event) => {
          event.preventDefault();
          if (changed) rename.mutate({ id: group.id, name });
        }}
      >
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label={`Nombre del grupo ${group.name}`}
          maxLength={GROUP_NAME_MAX_LENGTH}
          className='min-w-0 flex-1'
        />
        {changed && (
          <Button
            type='submit'
            variant='ghost'
            size='icon'
            loading={rename.isPending}
            aria-label='Guardar nombre'
          >
            {!rename.isPending && <Check />}
          </Button>
        )}
      </form>
      <Button
        type='button'
        variant='destructiveGhost'
        size={sure ? 'sm' : 'icon'}
        loading={remove.isPending}
        aria-label={sure ? undefined : `Eliminar grupo ${group.name}`}
        onClick={() => (sure ? remove.mutate(group.id) : setSure(true))}
        onBlur={() => setSure(false)}
      >
        {sure ? '¿Eliminar?' : <Trash2 />}
      </Button>
    </li>
  );
}

export function GroupsDialog({
  open,
  onOpenChange,
  groups,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: Group[];
  onDeleted: (groupId: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Grupos</DialogTitle>
          <DialogDescription>
            Los ve todo el equipo. Eliminar un grupo no quita a sus contactos.
          </DialogDescription>
        </DialogHeader>
        {groups.length === 0 ? (
          <p className='text-sm text-gray-600'>
            Todavía no hay grupos. Creá el primero desde un contacto.
          </p>
        ) : (
          <ul className='flex min-w-0 flex-col gap-2'>
            {groups.map((group) => (
              <GroupRow key={group.id} group={group} onDeleted={onDeleted} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
