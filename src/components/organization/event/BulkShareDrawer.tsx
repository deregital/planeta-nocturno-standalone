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

/** Compartir varios códigos en un solo mensaje. */
export function BulkShareDrawer({
  codes,
  eventName,
  eventSlug,
  onClose,
  onShared,
}: {
  codes: InvitationCode[] | null;
  eventName: string;
  eventSlug: string;
  onClose: () => void;
  onShared: (codes: InvitationCode[], name: string, copied: boolean) => void;
}) {
  const [name, setName] = useState('');
  const [nativeShare, setNativeShare] = useState(false);

  useEffect(() => {
    setName('');
    setNativeShare(typeof navigator.share === 'function');
  }, [codes]);

  function send() {
    if (!codes) return;
    const links = codes
      .map((code, index) => `${index + 1}. ${inviteUrl(eventSlug, code)}`)
      .join('\n');
    const text = `Tus invitaciones para ${eventName}. Cada enlace es para una sola persona:\n\n${links}`;
    // El portapapeles y el menú de compartir exigen el toque: se llaman ya.
    if (nativeShare) {
      navigator
        .share({ text })
        .then(() => {
          onShared(codes, name.trim(), false);
          onClose();
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return;
          }
          toast.error('No se pudieron compartir los enlaces');
        });
      return;
    }
    navigator.clipboard
      .writeText(text)
      .then(() => {
        onShared(codes, name.trim(), true);
        onClose();
      })
      .catch(() => toast.error('No se pudieron copiar los enlaces'));
  }

  return (
    <Drawer open={codes !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent className='px-4 pb-6'>
        <form
          className='mx-auto flex w-full max-w-sm flex-col gap-4'
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <DrawerHeader className='px-0'>
            <DrawerTitle>{codes?.length} códigos</DrawerTitle>
            <DrawerDescription className='break-words'>
              {codes?.map((code) => `#${code.shortId}`).join(', ')}. Van en un
              solo mensaje; cada enlace sirve para una sola persona.
            </DrawerDescription>
          </DrawerHeader>
          <Input
            value={name}
            maxLength={200}
            placeholder='¿Para quién son? (opcional)'
            aria-label='Para quién son'
            onChange={(event) => setName(event.target.value)}
          />
          <Button type='submit'>
            {nativeShare
              ? `Compartir ${codes?.length ?? ''} enlaces`
              : `Copiar ${codes?.length ?? ''} enlaces`}
          </Button>
        </form>
      </DrawerContent>
    </Drawer>
  );
}
