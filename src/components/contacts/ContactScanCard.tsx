'use client';

import { formatInTimeZone } from 'date-fns-tz';
import { useState } from 'react';

import {
  cardTakesNote,
  type ContactCard,
  type ContactCardStatus,
} from '@/components/contacts/contact-card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { CONTACT_NOTE_MAX_LENGTH } from '@/lib/contacts/contact-scan';
import { cn } from '@/lib/utils';

const HEADER_CLASS: Record<ContactCardStatus, string> = {
  created: 'bg-green-500 text-on-accent',
  queued: 'bg-green-500 text-on-accent',
  existing: 'bg-amber-400 text-amber-950',
  'queued-repeat': 'bg-amber-400 text-amber-950',
  error: 'bg-amber-400 text-amber-950',
  'not-allowed': 'bg-red-500 text-white',
  invalid: 'bg-red-500 text-white',
};

export function formatScanTime(at: number | string) {
  return formatInTimeZone(
    new Date(at),
    'America/Argentina/Buenos_Aires',
    'dd/MM HH:mm',
  );
}

/** Fecha y hora con año, para la lista y el Excel (quedan contactos de otros años). */
export function formatScanDate(at: number | string) {
  return formatInTimeZone(
    new Date(at),
    'America/Argentina/Buenos_Aires',
    'dd/MM/yyyy HH:mm',
  );
}

/**
 * Resultado del último escaneo de contacto, con la nota. La cámara sigue
 * lista: si se escanea a otro con la nota sin guardar, se guarda sola.
 * Se monta con `key={card.key}`: cada escaneo arranca con su nota.
 */
export function ContactScanCard({
  card,
  onSaveNote,
  onDraftChange,
  compact = false,
}: {
  card: ContactCard;
  onSaveNote?: (card: ContactCard, note: string) => Promise<void>;
  onDraftChange?: (key: string, draft: string) => void;
  /** En el historial: sin el campo de nota. */
  compact?: boolean;
}) {
  const [draft, setDraft] = useState(card.note ?? '');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const dirty = draft.trim() !== (card.note ?? '');
  const name = card.contact?.fullName ?? card.previewName;

  async function save() {
    if (!onSaveNote) return;
    setSaving(true);
    try {
      await onSaveNote(card, draft);
      setSavedAt(Date.now());
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='w-full min-w-0 overflow-hidden rounded-2xl border-2 border-stroke'>
      <div
        className={cn(
          'flex flex-wrap items-baseline justify-between gap-x-2 p-2 font-bold',
          HEADER_CLASS[card.status],
        )}
      >
        <p className='min-w-0 text-lg break-words'>
          {card.text}
          {name && `: ${name}`}
        </p>
        <span className='shrink-0 text-xs opacity-80'>
          {formatScanTime(card.at)}
        </span>
      </div>
      <div className='flex flex-col gap-2 p-2 text-sm text-accent-dark'>
        {card.contact?.eventName && (
          <p className='break-words'>
            <span className='font-bold'>Evento:</span> {card.contact.eventName}
          </p>
        )}
        {card.extraInfo && <p className='break-words'>{card.extraInfo}</p>}
        {compact && card.note && (
          <p className='break-words whitespace-pre-line'>
            <span className='font-bold'>Nota:</span> {card.note}
          </p>
        )}
        {!compact && onSaveNote && cardTakesNote(card) && (
          <form
            className='flex flex-col gap-2'
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label htmlFor={`note-${card.key}`} className='font-bold'>
              Agregar nota
            </label>
            <Textarea
              id={`note-${card.key}`}
              value={draft}
              maxLength={CONTACT_NOTE_MAX_LENGTH}
              placeholder='Opcional. Ej.: le interesa el stand de bebidas'
              className='min-h-16'
              onChange={(event) => {
                setDraft(event.target.value);
                setSavedAt(null);
                onDraftChange?.(card.key, event.target.value);
              }}
            />
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='submit'
                variant='accent'
                loading={saving}
                disabled={!dirty}
              >
                Guardar
              </Button>
              {!dirty && savedAt && (
                <span className='text-xs text-accent-dark/70'>
                  {card.notePending
                    ? 'Nota guardada en el celular: se sube cuando vuelva la señal'
                    : 'Nota guardada'}
                </span>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
