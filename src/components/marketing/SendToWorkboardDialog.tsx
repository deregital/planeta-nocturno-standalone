'use client';

import { Loader2 } from 'lucide-react';
import { type Route } from 'next';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { AssigneeSelect } from '@/components/marketing/AssigneeSelect';
import { GroupChips } from '@/components/marketing/GroupChips';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  NOTE_MAX_LENGTH,
  WORKBOARD_NAME,
  WORKBOARD_PATH,
} from '@/lib/marketing/workboard';
import { trpc } from '@/server/trpc/client';

function SendForm({
  dnis,
  onClose,
  onSent,
}: {
  dnis: string[];
  onClose: () => void;
  onSent?: () => void;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { data: options, error } = trpc.marketing.options.useQuery();
  const [stageId, setStageId] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [assigneeId, setAssigneeId] = useState<string | null>();
  // Quien los manda se ocupa, salvo que elija a otra persona.
  const responsible =
    assigneeId === undefined
      ? (options?.members.find((member) => member.isMe && member.active)?.id ??
        null)
      : assigneeId;

  const send = trpc.marketing.addContacts.useMutation({
    onSuccess: async ({ added, restored, alreadyInBoard, stageName }) => {
      const entered = added + restored;
      const back =
        restored > 0
          ? `${restored.toLocaleString('es-AR')} ${restored === 1 ? 'estaba archivado y volvió' : 'estaban archivados y volvieron'}.`
          : '';
      const already =
        alreadyInBoard > 0
          ? `${alreadyInBoard.toLocaleString('es-AR')} ya ${alreadyInBoard === 1 ? 'estaba y sigue en su etapa' : 'estaban y siguen en su etapa'}.`
          : '';
      toast.success(
        entered > 0
          ? `${entered.toLocaleString('es-AR')} ${entered === 1 ? 'contacto entró' : 'contactos entraron'} en ${stageName}`
          : `Ya ${alreadyInBoard === 1 ? 'estaba' : 'estaban'} en la ${WORKBOARD_NAME}`,
        {
          description:
            entered > 0
              ? [back, already].filter(Boolean).join(' ') || undefined
              : undefined,
          action: {
            label: 'Ver',
            onClick: () => router.push(WORKBOARD_PATH as Route),
          },
        },
      );
      onSent?.();
      onClose();
      await utils.marketing.invalidate();
    },
    onError: (sendError) => toast.error(sendError.message),
  });

  if (error) return <p className='text-sm text-red-600'>{error.message}</p>;
  if (!options) return <Loader2 className='mx-auto size-6 animate-spin' />;

  return (
    <form
      className='flex min-w-0 flex-col gap-4'
      onSubmit={(event) => {
        event.preventDefault();
        send.mutate({
          dnis,
          stageId: stageId || undefined,
          groupIds,
          note,
          assigneeId: responsible,
        });
      }}
    >
      <div className='flex min-w-0 flex-col gap-2'>
        <Label>Etapa</Label>
        <StageSelect
          stages={options.stages}
          value={stageId || (options.stages[0]?.id ?? '')}
          onChange={setStageId}
          label='Etapa'
        />
      </div>
      <div className='flex min-w-0 flex-col gap-2'>
        <Label>Responsable</Label>
        <AssigneeSelect
          members={options.members}
          value={responsible}
          onChange={setAssigneeId}
          label='Responsable'
        />
      </div>
      <div className='flex min-w-0 flex-col gap-2'>
        <Label>Grupos (opcional)</Label>
        <GroupChips
          groups={options.groups}
          selectedIds={groupIds}
          onToggle={(id, assigned) =>
            setGroupIds((current) =>
              assigned
                ? [...current, id]
                : current.filter((groupId) => groupId !== id),
            )
          }
        />
      </div>
      <div className='flex min-w-0 flex-col gap-2'>
        <Label htmlFor='workboard-note'>Nota (opcional)</Label>
        <Textarea
          id='workboard-note'
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder='De dónde salen, para qué los vamos a contactar…'
          maxLength={NOTE_MAX_LENGTH}
          className='min-h-16'
        />
      </div>
      <DialogFooter>
        <Button type='button' variant='ghost' onClick={onClose}>
          Cancelar
        </Button>
        <Button type='submit' loading={send.isPending}>
          Enviar
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Manda personas de la base de datos a la Mesa de Trabajo. */
export function SendToWorkboardDialog({
  open,
  onOpenChange,
  dnis,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dnis: string[];
  onSent?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar a {WORKBOARD_NAME}</DialogTitle>
          <DialogDescription>
            {dnis.length === 1
              ? '1 persona de la base de datos.'
              : `${dnis.length.toLocaleString('es-AR')} personas de la base de datos.`}
          </DialogDescription>
        </DialogHeader>
        <SendForm
          dnis={dnis}
          onClose={() => onOpenChange(false)}
          onSent={onSent}
        />
      </DialogContent>
    </Dialog>
  );
}
