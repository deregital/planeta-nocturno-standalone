'use client';

import { useDraggable } from '@dnd-kit/core';
import { formatDistanceToNowStrict } from 'date-fns';
import { es } from 'date-fns/locale';
import { GripVertical } from 'lucide-react';

import { Instagram } from '@/components/icons/Instagram';
import { WhatsApp } from '@/components/icons/WhatsApp';
import { Checkbox } from '@/components/ui/checkbox';
import {
  fillWhatsappMessage,
  instagramUrl,
  whatsappUrl,
} from '@/lib/marketing/workboard';
import { cn } from '@/lib/utils';
import { type RouterOutputs } from '@/server/routers/app';

export type Board = RouterOutputs['marketing']['board'];
export type BoardContact = Board['contacts'][number];

/**
 * Dos renglones y nada más: con 100 contactos por etapa, lo que importa es ver
 * muchos de un vistazo. El resto está en la ficha.
 */
export function ContactCard({
  contact,
  groups,
  assigneeName,
  whatsappMessage,
  canUpdate,
  selected,
  onSelect,
  onOpen,
  overlay = false,
}: {
  contact: BoardContact;
  groups: Board['groups'];
  /** Sólo cuando se ven contactos de varias personas. */
  assigneeName?: string;
  /** El mensaje de quien mira, con el que se abre WhatsApp. */
  whatsappMessage: string;
  canUpdate: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onOpen: () => void;
  /** La copia que sigue al mouse mientras se arrastra. */
  overlay?: boolean;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: overlay ? `overlay-${contact.id}` : contact.id,
    disabled: overlay || !canUpdate,
  });
  const whatsapp = whatsappUrl(
    contact.phoneNumber,
    fillWhatsappMessage(whatsappMessage, contact.fullName),
  );
  const instagram = instagramUrl(contact.instagram);
  const details = [
    ...groups
      .filter((group) => contact.groupIds.includes(group.id))
      .map((group) => group.name),
    contact.lastNote,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <article
      ref={overlay ? undefined : setNodeRef}
      {...(overlay ? {} : listeners)}
      className={cn(
        // select-none y sin menú del link: apretar para arrastrar en el
        // celular seleccionaba el texto.
        'border-stroke/40 relative flex min-w-0 touch-manipulation items-center gap-1.5 rounded-md border bg-white px-1.5 py-1.5 shadow-sm transition select-none [-webkit-touch-callout:none]',
        canUpdate &&
          'hover:border-stroke cursor-grab hover:-translate-y-px hover:shadow-md active:cursor-grabbing',
        selected && 'border-accent bg-accent-ultra-light',
        isDragging && 'border-dashed opacity-40 shadow-none',
        overlay && 'border-accent rotate-2 cursor-grabbing shadow-xl',
      )}
    >
      {canUpdate && (
        <GripVertical
          aria-hidden
          className='text-accent/40 -mr-0.5 size-4 shrink-0'
        />
      )}
      {canUpdate && (
        <Checkbox
          checked={selected}
          onCheckedChange={(value) => onSelect(value === true)}
          aria-label={`Elegir a ${contact.fullName}`}
          // El ::before agranda la zona táctil sin agrandar el cuadrito.
          className='relative z-10 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[""]'
        />
      )}
      <div className='min-w-0 flex-1'>
        {/* El ::after estira el botón a toda la tarjeta. */}
        <button
          type='button'
          onClick={onOpen}
          title={contact.fullName}
          className={cn(
            'block w-full truncate text-left text-sm font-medium after:absolute after:inset-0 after:content-[""]',
            canUpdate ? 'cursor-[inherit]' : 'cursor-pointer',
          )}
        >
          {contact.fullName}
        </button>
        {/* El tiempo relativo puede cambiar entre el servidor y el celular. */}
        <p className='text-accent/70 truncate text-xs' suppressHydrationWarning>
          {assigneeName && `${assigneeName} · `}
          {formatDistanceToNowStrict(new Date(contact.stageChangedAt), {
            locale: es,
            addSuffix: true,
          })}
          {details && ` · ${details}`}
        </p>
      </div>
      <div className='relative z-10 flex shrink-0 items-center'>
        {instagram && (
          <a
            href={instagram}
            target='_blank'
            rel='noopener noreferrer'
            draggable={false}
            aria-label={`Instagram de ${contact.fullName}`}
            className='inline-flex size-8 items-center justify-center rounded-md text-[#DA00A4] transition hover:bg-[#DA00A4]/10 md:size-7 [&_svg]:size-5'
          >
            <Instagram />
          </a>
        )}
        {whatsapp && (
          <a
            href={whatsapp}
            target='_blank'
            rel='noopener noreferrer'
            draggable={false}
            aria-label={`Escribir a ${contact.fullName} por WhatsApp`}
            className='inline-flex size-8 items-center justify-center rounded-md transition md:size-7 [&_path]:fill-[#00C500] [&_svg]:size-5 hover:bg-[#00C500]/10'
          >
            <WhatsApp />
          </a>
        )}
      </div>
    </article>
  );
}
