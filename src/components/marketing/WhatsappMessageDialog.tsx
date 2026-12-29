'use client';

import { useRef, useState } from 'react';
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
import { Textarea } from '@/components/ui/textarea';
import {
  fillWhatsappMessage,
  NAME_PLACEHOLDER,
  WHATSAPP_MESSAGE_MAX_LENGTH,
} from '@/lib/marketing/workboard';
import { trpc } from '@/server/trpc/client';

function MessageForm({
  message,
  onClose,
}: {
  message: string;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(message);
  const save = trpc.marketing.saveWhatsappMessage.useMutation({
    onSuccess: async (saved) => {
      await utils.marketing.whatsappMessage.cancel();
      utils.marketing.whatsappMessage.setData(undefined, saved);
      toast.success(saved ? 'Mensaje guardado' : 'Mensaje quitado');
      onClose();
    },
    onError: (error) => toast.error(error.message),
  });

  const insertName = () => {
    const field = textarea.current;
    if (!field) return;
    const start = field.selectionStart;
    const next =
      text.slice(0, start) + NAME_PLACEHOLDER + text.slice(field.selectionEnd);
    if (next.length > WHATSAPP_MESSAGE_MAX_LENGTH) return;
    setText(next);
    // Después de que React escriba el texto nuevo, que si no manda el cursor al final.
    requestAnimationFrame(() => {
      const cursor = start + NAME_PLACEHOLDER.length;
      field.focus();
      field.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <form
      className='flex min-w-0 flex-col gap-4'
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(text);
      }}
    >
      <div className='flex min-w-0 flex-col items-start gap-2'>
        <Textarea
          ref={textarea}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label='Mensaje de WhatsApp'
          placeholder={`Hola ${NAME_PLACEHOLDER}, ¿cómo estás?`}
          maxLength={WHATSAPP_MESSAGE_MAX_LENGTH}
        />
        <Button type='button' variant='outline' size='sm' onClick={insertName}>
          Insertar nombre
        </Button>
      </div>
      {text.trim() && (
        <div className='min-w-0'>
          <p className='text-accent text-sm'>Así le llega a María</p>
          <p className='bg-accent-ultra-light mt-1 rounded-md p-3 text-sm break-words whitespace-pre-wrap'>
            {fillWhatsappMessage(text, 'María')}
          </p>
        </div>
      )}
      <DialogFooter>
        <Button type='button' variant='ghost' onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type='submit'
          loading={save.isPending}
          disabled={text.trim() === message}
        >
          Guardar
        </Button>
      </DialogFooter>
    </form>
  );
}

export function WhatsappMessageDialog({
  open,
  onOpenChange,
  message,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mi mensaje de WhatsApp</DialogTitle>
          <DialogDescription>
            Aparece ya escrito al contactar a alguien desde esta pantalla, y lo
            podés cambiar antes de mandarlo. Es sólo tuyo: cada persona del
            equipo tiene el suyo.
          </DialogDescription>
        </DialogHeader>
        <MessageForm message={message} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
