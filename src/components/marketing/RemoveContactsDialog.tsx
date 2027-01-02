'use client';

import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { plural } from '@/lib/marketing/workboard';
import { trpc } from '@/server/trpc/client';

/** Confirma y borra los contactos con sus notas. Sin ids, está cerrado. */
export function RemoveContactsDialog({
  ids,
  onClose,
  onRemoved,
}: {
  ids: readonly string[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  const utils = trpc.useUtils();
  const remove = trpc.marketing.remove.useMutation({
    onSuccess: async ({ removed }) => {
      toast.success(
        plural(removed, 'contacto eliminado', 'contactos eliminados'),
      );
      onRemoved();
      await Promise.all([
        utils.marketing.board.invalidate(),
        utils.marketing.archived.invalidate(),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <Dialog
      open={ids.length > 0}
      onOpenChange={(open) => !open && !remove.isPending && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            ¿Eliminar {plural(ids.length, 'contacto', 'contactos')}?
          </DialogTitle>
          <DialogDescription>
            Se borran sus notas y su historial, y no se puede deshacer. Siguen
            en la Base de Datos y sus tickets no cambian. Si sólo querés
            sacarlos del tablero, archivalos.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant='ghost' disabled={remove.isPending} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant='destructive'
            loading={remove.isPending}
            onClick={() => remove.mutate({ ids: [...ids] })}
          >
            Eliminar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
