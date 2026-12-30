'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import {
  type InvitationCode,
  inviteUrl,
} from '@/features/invitations/useInvitationCodes';

/** Compartir un código: para quién es y el enlace, que sirve una sola vez. */
export function ShareCodeDrawer({
  code,
  eventName,
  eventSlug,
  onClose,
  onSaveName,
  onShared,
}: {
  code: InvitationCode | null;
  eventName: string;
  eventSlug: string;
  onClose: () => void;
  onSaveName: (code: InvitationCode, name: string) => void;
  onShared: (code: InvitationCode, copied: boolean) => void;
}) {
  const [name, setName] = useState('');
  // `navigator` sólo existe en el navegador: se lee al abrir, no al renderizar en el servidor.
  const [nativeShare, setNativeShare] = useState(false);

  useEffect(() => {
    setName(code?.sharedWith ?? '');
    setNativeShare(typeof navigator.share === 'function');
  }, [code]);

  function close() {
    if (code) onSaveName(code, name.trim());
    onClose();
  }

  function send() {
    if (!code) return;
    onSaveName(code, name.trim());
    const url = inviteUrl(eventSlug, code);
    // El portapapeles y el menú de compartir exigen el toque: se llaman ya.
    if (nativeShare) {
      navigator
        .share({ text: `Tu invitación para ${eventName}`, url })
        .then(() => {
          onShared(code, false);
          onClose();
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return;
          }
          toast.error('No se pudo compartir el enlace');
        });
      return;
    }
    navigator.clipboard
      .writeText(url)
      .then(() => {
        onShared(code, true);
        onClose();
      })
      .catch(() => toast.error('No se pudo copiar el enlace'));
  }

  return (
    <Drawer open={code !== null} onOpenChange={(open) => !open && close()}>
      <DrawerContent className='px-4 pb-6'>
        <form
          className='mx-auto flex w-full max-w-sm flex-col gap-4'
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <DrawerHeader className='px-0'>
            <DrawerTitle>Código #{code?.shortId}</DrawerTitle>
            <DrawerDescription>
              Cada enlace sirve para una sola persona.
            </DrawerDescription>
          </DrawerHeader>
          <Input
            value={name}
            maxLength={200}
            placeholder='¿Para quién es? (opcional)'
            aria-label='Para quién es'
            onChange={(event) => setName(event.target.value)}
          />
          <Button type='submit'>
            {nativeShare ? 'Compartir' : 'Copiar enlace'}
          </Button>
        </form>
      </DrawerContent>
    </Drawer>
  );
}
