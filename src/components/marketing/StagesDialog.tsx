'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { STAGE_COLOR_CLASSES } from '@/components/marketing/stage-colors';
import { StageSelect } from '@/components/marketing/StageSelect';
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
  MAX_STAGES,
  STAGE_COLORS,
  STAGE_NAME_MAX_LENGTH,
  type StageColor,
} from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';
import { trpc } from '@/server/trpc/client';

type Stage = { id: string; name: string; color: StageColor };
type Draft = { key: string; id?: string; name: string; color: StageColor };

function StagesForm({
  stages,
  onClose,
}: {
  stages: Stage[];
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    stages.map((stage) => ({ ...stage, key: stage.id })),
  );
  const [deleted, setDeleted] = useState<Stage[]>([]);
  const [destination, setDestination] = useState('');

  const save = trpc.marketing.saveStages.useMutation({
    onSuccess: async () => {
      toast.success('Etapas guardadas');
      await utils.marketing.invalidate();
      onClose();
    },
    onError: (error) => toast.error(error.message),
  });

  const update = (key: string, change: Partial<Draft>) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.key === key ? { ...draft, ...change } : draft,
      ),
    );
  const swap = (index: number, other: number) =>
    setDrafts((current) => {
      const next = [...current];
      [next[index], next[other]] = [next[other]!, next[index]!];
      return next;
    });
  const remove = (draft: Draft) => {
    setDrafts((current) => current.filter((item) => item.key !== draft.key));
    const original = stages.find((stage) => stage.id === draft.id);
    if (original) setDeleted((current) => [...current, original]);
    if (destination === draft.id) setDestination('');
  };

  // Los contactos sólo pueden pasar a una etapa que ya existe.
  const kept = drafts.flatMap((draft) =>
    draft.id ? [{ id: draft.id, name: draft.name, color: draft.color }] : [],
  );
  const target = destination || kept[0]?.id || '';

  return (
    <form
      className='flex min-w-0 flex-col gap-4'
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          stages: drafts.map(({ id, name, color }) => ({ id, name, color })),
          deleted: deleted.map(({ id }) => ({ id, moveToStageId: target })),
        });
      }}
    >
      <ol className='flex min-w-0 flex-col gap-3'>
        {drafts.map((draft, index) => (
          <li
            key={draft.key}
            className='border-stroke/60 flex min-w-0 flex-col gap-2 rounded-md border p-2'
          >
            <div className='flex min-w-0 items-center gap-1'>
              <Input
                value={draft.name}
                onChange={(event) =>
                  update(draft.key, { name: event.target.value })
                }
                aria-label={`Nombre de la etapa ${index + 1}`}
                placeholder='Nombre de la etapa'
                maxLength={STAGE_NAME_MAX_LENGTH}
                className='min-w-0 flex-1'
              />
              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={index === 0}
                onClick={() => swap(index, index - 1)}
                aria-label={`Subir ${draft.name || 'etapa'}`}
              >
                <ArrowUp />
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={index === drafts.length - 1}
                onClick={() => swap(index, index + 1)}
                aria-label={`Bajar ${draft.name || 'etapa'}`}
              >
                <ArrowDown />
              </Button>
              <Button
                type='button'
                variant='destructiveGhost'
                size='icon'
                // La última que ya existe no se elimina: recibe los contactos.
                disabled={!!draft.id && kept.length === 1}
                onClick={() => remove(draft)}
                aria-label={`Eliminar ${draft.name || 'etapa'}`}
              >
                <Trash2 />
              </Button>
            </div>
            <div
              role='radiogroup'
              aria-label='Color'
              className='flex flex-wrap gap-1'
            >
              {STAGE_COLORS.map((color) => (
                <button
                  key={color}
                  type='button'
                  role='radio'
                  aria-checked={draft.color === color}
                  aria-label={STAGE_COLOR_CLASSES[color].label}
                  title={STAGE_COLOR_CLASSES[color].label}
                  onClick={() => update(draft.key, { color })}
                  className={cn(
                    'flex size-8 cursor-pointer items-center justify-center rounded-full border-2',
                    draft.color === color
                      ? 'border-accent-dark'
                      : 'border-transparent',
                  )}
                >
                  <span
                    className={cn(
                      'size-5 rounded-full',
                      STAGE_COLOR_CLASSES[color].dot,
                    )}
                  />
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>

      {drafts.length < MAX_STAGES && (
        <Button
          type='button'
          variant='outline'
          onClick={() =>
            setDrafts((current) => [
              ...current,
              { key: crypto.randomUUID(), name: '', color: 'slate' },
            ])
          }
        >
          <Plus /> Agregar etapa
        </Button>
      )}

      {deleted.length > 0 && (
        <div className='flex min-w-0 flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm'>
          <p className='break-words'>
            Al guardar, los contactos de{' '}
            <strong>{deleted.map((stage) => stage.name).join(', ')}</strong>{' '}
            pasan a:
          </p>
          <StageSelect
            stages={kept}
            value={target}
            onChange={setDestination}
            label='Etapa a la que pasan los contactos'
          />
        </div>
      )}

      <DialogFooter>
        <Button type='button' variant='ghost' onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type='submit'
          loading={save.isPending}
          disabled={drafts.some((draft) => !draft.name.trim())}
        >
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}

export function StagesDialog({
  open,
  onOpenChange,
  stages,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stages: Stage[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar etapas</DialogTitle>
          <DialogDescription>
            Son las columnas del tablero, en orden. Las ve todo el equipo.
          </DialogDescription>
        </DialogHeader>
        {/* Se monta al abrir: cada vez arranca de las etapas guardadas. */}
        <StagesForm stages={stages} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
