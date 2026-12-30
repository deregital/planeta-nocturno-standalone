'use client';

import { CircleCheck, CircleX, ScanLine, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  cardTakesNote,
  type ContactCard,
  type ContactCardStatus,
} from '@/components/contacts/contact-card';
import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import { QRCodeScanner } from '@/components/event/individual/scan/QRCodeScanner';
import { ScanNotices } from '@/components/event/individual/scan/ScanNotices';
import { useMyQrOpen } from '@/editions/expo/my-qr-url';
import {
  CARD_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '@/editions/expo/ui';
import { useContactScanner } from '@/features/contacts/useContactScanner';
import { CONTACT_NOTE_MAX_LENGTH } from '@/lib/contacts/contact-scan';
import { cn } from '@/lib/utils';

const TONE: Record<
  ContactCardStatus,
  { icon: typeof CircleCheck; className: string }
> = {
  created: { icon: CircleCheck, className: 'text-green-700' },
  queued: { icon: CircleCheck, className: 'text-green-700' },
  existing: { icon: CircleCheck, className: 'text-amber-700' },
  'queued-repeat': { icon: CircleCheck, className: 'text-amber-700' },
  error: { icon: TriangleAlert, className: 'text-amber-700' },
  'not-allowed': { icon: CircleX, className: 'text-red-700' },
  invalid: { icon: CircleX, className: 'text-red-700' },
};

const cardName = (card: ContactCard) =>
  card.contact?.fullName ?? card.previewName ?? null;

/** Escanear: la cámara grande y, al agendar a alguien, su ficha con la nota. */
export function ExpoScanner() {
  const scanner = useContactScanner();
  const { cards, events, eventsError, eventsLoading } = scanner;
  const qrOpen = useMyQrOpen();
  /** Ficha que ya se cerró con "escanear otro": vuelve la cámara grande. */
  const [closedKey, setClosedKey] = useState<string | null>(null);
  const last = cards[0];
  const current = last && last.key !== closedKey ? last : null;

  // Si se va a otra pantalla con la nota escrita y sin guardar, no se pierde.
  const saveDraftRef = useRef(scanner.saveCurrentDraft);
  saveDraftRef.current = scanner.saveCurrentDraft;
  useEffect(() => () => saveDraftRef.current(), []);

  return (
    <div className='mx-auto flex w-full max-w-md min-w-0 flex-col gap-3 px-4 py-4 md:py-6'>
      <h1 className='sr-only'>Escanear</h1>
      <div className='overflow-hidden rounded-2xl bg-accent-dark'>
        <div className={cn('mx-auto', current ? 'w-36' : 'w-full')}>
          {/* Con "Mi QR" en pantalla la cámara se apaga. */}
          {!qrOpen && (
            <QRCodeScanner
              isLoading={scanner.scanInFlight}
              mode='contacts'
              scanEvent='contact_scan_completed'
              getHealthExtra={scanner.getHealthExtra}
              onScanSuccessAction={scanner.onScan}
            />
          )}
        </div>
      </div>

      <ContactsStatusBar outbox={scanner.outbox} online={scanner.online} />
      <ScanNotices
        notices={scanner.notices}
        onDismiss={scanner.dismissNotice}
      />

      {current ? (
        <ScanResult
          key={current.key}
          card={current}
          onDraftChange={scanner.setDraft}
          onSaveNote={scanner.saveNote}
          onNext={() => {
            setClosedKey(current.key);
            window.scrollTo(0, 0);
          }}
        />
      ) : (
        <>
          <div className='flex flex-col items-center gap-1 text-center'>
            <p className='text-[15px] font-medium'>
              Apuntá al QR del ticket o de contacto
            </p>
            <p className='w-full text-[13px] break-words text-neutral-600'>
              {events.length > 0
                ? `Agendás para ${events.map((event) => event.name).join(', ')}. No registra el ingreso.`
                : eventsLoading && !eventsError
                  ? 'Buscando tus eventos…'
                  : (eventsError ??
                    'Sin eventos activos: por ahora sólo QR de contacto. Los tickets se agendan desde 12 horas antes del evento hasta que termina.')}
            </p>
            {eventsError && (
              <button
                type='button'
                className={SECONDARY_BUTTON_CLASS}
                onClick={() => void scanner.refetchEvents()}
              >
                Reintentar
              </button>
            )}
          </div>
          {cards.length > 0 && <Recent cards={cards} />}
        </>
      )}
    </div>
  );
}

function ScanStatus({ card }: { card: ContactCard }) {
  const { icon: Icon, className } = TONE[card.status];
  return (
    <p
      className={cn(
        'flex min-w-0 items-center gap-2 text-[15px] leading-5 font-medium',
        className,
      )}
    >
      <Icon className='size-[18px] shrink-0' strokeWidth={1.5} />
      <span className='min-w-0 break-words'>{card.text}</span>
    </p>
  );
}

function ScanResult({
  card,
  onDraftChange,
  onSaveNote,
  onNext,
}: {
  card: ContactCard;
  onDraftChange: (key: string, draft: string) => void;
  onSaveNote: (card: ContactCard, note: string) => Promise<void>;
  onNext: () => void;
}) {
  const [draft, setDraft] = useState(card.note ?? '');
  const [saving, setSaving] = useState(false);
  const takesNote = cardTakesNote(card);
  const dirty = takesNote && draft.trim() !== (card.note ?? '');
  const name = cardName(card);
  const details = [card.contact?.mail, card.contact?.phoneNumber]
    .filter(Boolean)
    .join(' · ');

  async function next() {
    if (dirty) {
      setSaving(true);
      try {
        await onSaveNote(card, draft);
      } catch {
        // El aviso ya salió: la nota sigue en pantalla para reintentar.
        setSaving(false);
        return;
      }
    }
    onNext();
  }

  return (
    <form
      className='flex min-w-0 flex-col gap-3'
      onSubmit={(event) => {
        event.preventDefault();
        void next();
      }}
    >
      <section
        role='status'
        className={cn(CARD_CLASS, 'ph-mask flex min-w-0 flex-col gap-2 p-4')}
      >
        <ScanStatus card={card} />
        {name && (
          <h2 className='text-[22px] leading-7 font-medium break-words'>
            {name}
          </h2>
        )}
        {details && (
          <p className='text-[13px] leading-4 break-words text-neutral-600'>
            {details}
          </p>
        )}
        {card.contact?.eventName && (
          <p className='text-[13px] leading-4 break-words text-neutral-600'>
            {card.contact.eventName}
          </p>
        )}
        {card.extraInfo && (
          <p className='text-[13px] leading-4 break-words text-neutral-600'>
            {card.extraInfo}
          </p>
        )}
      </section>
      {takesNote && (
        <label className='flex flex-col gap-1'>
          <span className='text-[13px] font-medium text-neutral-600'>Nota</span>
          <textarea
            value={draft}
            maxLength={CONTACT_NOTE_MAX_LENGTH}
            placeholder='Opcional. Ej.: quiere el catálogo'
            onChange={(event) => {
              setDraft(event.target.value);
              onDraftChange(card.key, event.target.value);
            }}
            className='field-sizing-content max-h-60 min-h-12 w-full min-w-0 resize-none rounded-[10px] border border-neutral-900/15 bg-white p-3 text-[17px] leading-6 outline-none focus:border-button'
          />
        </label>
      )}
      <button type='submit' disabled={saving} className={PRIMARY_BUTTON_CLASS}>
        <ScanLine className='size-[18px] shrink-0' strokeWidth={1.5} />
        {dirty ? 'Guardar y escanear otro' : 'Escanear otro'}
      </button>
    </form>
  );
}

function Recent({ cards }: { cards: ContactCard[] }) {
  return (
    <section className='flex min-w-0 flex-col gap-2'>
      <h2 className='text-[15px] font-medium'>Recién escaneados</h2>
      <ul className={cn(CARD_CLASS, 'ph-mask overflow-hidden')}>
        {cards.map((card) => (
          <li
            key={card.key}
            className='flex min-w-0 flex-col gap-1 border-t border-neutral-900/10 px-4 py-3 first:border-t-0'
          >
            {cardName(card) && (
              <span className='truncate text-[15px] leading-5 font-medium'>
                {cardName(card)}
              </span>
            )}
            <ScanStatus card={card} />
            {card.note && (
              <span className='truncate text-[13px] leading-4 text-neutral-600'>
                {card.note}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
