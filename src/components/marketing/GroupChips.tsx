'use client';

import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GROUP_NAME_MAX_LENGTH } from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

/** Grupos para prender y apagar, con el alta de uno nuevo en el mismo lugar. */
export function GroupChips({
  groups,
  selectedIds,
  onToggle,
  disabled = false,
}: {
  groups: { id: string; name: string }[];
  selectedIds: readonly string[];
  onToggle: (groupId: string, assigned: boolean) => void;
  disabled?: boolean;
}) {
  const utils = trpc.useUtils();
  const [name, setName] = useState('');

  const createGroup = trpc.marketing.createGroup.useMutation({
    onSuccess: async (group) => {
      setName('');
      await Promise.all([
        utils.marketing.options.invalidate(),
        utils.marketing.board.invalidate(),
      ]);
      onToggle(group.id, true);
    },
    onError: (error) => toast.error(error.message),
  });

  const create = () => {
    if (name.trim() && !createGroup.isPending) createGroup.mutate(name);
  };

  return (
    <div className='flex min-w-0 flex-col gap-2'>
      {groups.length > 0 && (
        <div className='flex flex-wrap gap-2'>
          {groups.map((group) => {
            const selected = selectedIds.includes(group.id);
            return (
              <button
                key={group.id}
                type='button'
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => onToggle(group.id, !selected)}
                className={cn(
                  'inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-sm transition disabled:opacity-60',
                  selected
                    ? 'border-accent bg-accent text-on-accent'
                    : 'border-stroke text-accent-dark hover:bg-accent-ultra-light bg-white',
                )}
              >
                {selected && <Check className='size-3.5 shrink-0' />}
                <span className='min-w-0 break-words'>{group.name}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className='flex min-w-0 gap-2'>
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            create();
          }}
          placeholder='Nuevo grupo'
          aria-label='Nombre del nuevo grupo'
          maxLength={GROUP_NAME_MAX_LENGTH}
          className='min-w-0 flex-1'
        />
        <Button
          type='button'
          variant='outline'
          onClick={create}
          loading={createGroup.isPending}
          disabled={disabled || !name.trim()}
        >
          {!createGroup.isPending && <Plus />} Crear
        </Button>
      </div>
    </div>
  );
}
