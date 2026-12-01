'use client';

import { CloudOff, Loader2, TriangleAlert, WifiOff } from 'lucide-react';

import { type ContactOutbox } from '@/components/contacts/useContactOutbox';
import { cn } from '@/lib/utils';

function contactsCount(count: number) {
  return `${count} ${count === 1 ? 'contacto' : 'contactos'}`;
}

/**
 * Cuántos contactos quedaron en el celular sin subir y si hay señal. No
 * aparece con red y sin pendientes.
 */
export function ContactsStatusBar({
  outbox,
  online,
}: {
  outbox: ContactOutbox;
  online: boolean;
}) {
  const { pending, syncing, persistent } = outbox;
  let tone: 'info' | 'warn' = 'warn';
  let icon = <WifiOff className='mt-0.5 size-4 shrink-0' />;
  let text: string;

  if (!online) {
    text =
      pending > 0
        ? `Sin señal · ${contactsCount(pending)} en el celular: se suben solos cuando vuelva`
        : 'Sin señal · lo que escanees se guarda en el celular y se sube después';
  } else if (pending > 0) {
    tone = 'info';
    icon = syncing ? (
      <Loader2 className='mt-0.5 size-4 shrink-0 animate-spin' />
    ) : (
      <CloudOff className='mt-0.5 size-4 shrink-0' />
    );
    text = syncing
      ? `Subiendo ${contactsCount(pending)} guardados sin señal…`
      : `${contactsCount(pending)} sin subir · se reintenta solo`;
  } else if (!persistent) {
    icon = <TriangleAlert className='mt-0.5 size-4 shrink-0' />;
    text =
      'Este navegador no guarda en el celular (modo privado): sin señal, no cierres la pestaña';
  } else {
    return null;
  }

  return (
    <div
      role='status'
      className={cn(
        'flex items-start gap-2 rounded-xl px-3 py-2 text-sm font-medium',
        tone === 'info' && 'bg-accent-ultra-light text-accent-dark',
        tone === 'warn' && 'bg-amber-100 text-amber-900',
      )}
    >
      {icon}
      <span className='min-w-0 break-words'>{text}</span>
    </div>
  );
}
