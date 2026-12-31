'use client';

import { ArrowLeft, History, QrCode } from 'lucide-react';
import { type Route } from 'next';
import Link from 'next/link';

import { useWords } from '@/components/instance/Word';
import { type ContactCard } from '@/components/contacts/contact-card';
import { ContactScanCard } from '@/components/contacts/ContactScanCard';
import { ContactsStatusBar } from '@/components/contacts/ContactsStatusBar';
import { MyContactQrDialog } from '@/components/contacts/MyContactQrDialog';
import { QRCodeScanner } from '@/components/event/individual/scan/QRCodeScanner';
import { ScanNotices } from '@/components/event/individual/scan/ScanNotices';
import { Button } from '@/components/ui/button';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { useContactScanner } from '@/features/contacts/useContactScanner';
import { type ContactCardData } from '@/lib/contacts/vcard';

const BACK_LINK_CLASS =
  'flex items-center gap-1 text-white bg-accent/25 hover:bg-accent/40 transition-colors rounded-md px-3 py-2 text-sm font-medium';

/**
 * Escáner de "agendar contactos": la misma cámara, sonido y avisos que la
 * puerta, pero cada QR agenda a la persona como contacto del organizador.
 * No registra el ingreso. Toma solos los eventos del organizador con la
 * opción prendida que están pasando; no hay que elegir nada.
 */
export function ContactScannerScreen({ myCard }: { myCard: ContactCardData }) {
  const words = useWords();
  const {
    online,
    events,
    eventsLoading,
    eventsError,
    refetchEvents,
    cards,
    scanInFlight,
    notices,
    dismissNotice,
    outbox,
    saveNote,
    setDraft,
    onScan,
    getHealthExtra,
  } = useContactScanner();

  const backLink = (
    <Link href={'/organization/contacts' as Route} className={BACK_LINK_CLASS}>
      <ArrowLeft className='size-4' />
      Mis contactos
    </Link>
  );

  const lastCard = cards[0];

  return (
    <div className='relative'>
      <div className='absolute top-2 left-2 z-10'>{backLink}</div>
      <div className='absolute top-2 right-2 z-10'>
        <ContactScansHistory cards={cards} />
      </div>
      <QRCodeScanner
        isLoading={scanInFlight}
        mode='contacts'
        scanEvent='contact_scan_completed'
        getHealthExtra={getHealthExtra}
        onScanSuccessAction={onScan}
      />
      <div className='flex w-full flex-col gap-3 p-4'>
        {events.length > 0 ? (
          <ul aria-label='Eventos del escáner' className='flex flex-wrap gap-2'>
            {events.map((event) => (
              <li
                key={event.id}
                className='max-w-full min-w-0 truncate rounded-full border border-accent bg-accent-ultra-light px-3 py-1 text-xs font-medium text-accent-dark'
              >
                {event.name}
              </li>
            ))}
          </ul>
        ) : (
          <EventsNotice
            loading={eventsLoading}
            error={eventsError}
            onRetry={() => void refetchEvents()}
          />
        )}
        <MyContactQrDialog
          card={myCard}
          trigger={
            <Button variant='outline' className='h-11 w-full gap-2 text-base'>
              <QrCode className='size-5' />
              Mostrar mi QR de contacto
            </Button>
          }
        />
        <ContactsStatusBar outbox={outbox} online={online} />
        <ScanNotices notices={notices} onDismiss={dismissNotice} />
        {lastCard ? (
          <ContactScanCard
            key={lastCard.key}
            card={lastCard}
            onSaveNote={saveNote}
            onDraftChange={setDraft}
          />
        ) : (
          <p className='text-sm text-accent-dark/70'>
            {events.length > 0
              ? 'Escaneá el QR del ticket de la persona para agendarla (no registra el ingreso: entra por la puerta igual) o un QR de contacto.'
              : `Escaneá un QR de contacto: el "Mi QR de contacto" de otro ${words.organizer} o la tarjeta que comparte cualquier celular.`}
          </p>
        )}
      </div>
    </div>
  );
}

/** Arriba del escáner cuando no hay eventos activos (o no se sabe). */
function EventsNotice({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (loading) {
    return <p className='text-sm text-accent-dark/70'>Buscando tus eventos…</p>;
  }
  if (error) {
    return (
      <div className='flex flex-wrap items-center gap-2 rounded-xl bg-amber-100 px-3 py-2 text-sm text-amber-900'>
        <p className='min-w-0 flex-1 break-words'>{error}</p>
        <Button variant='ghost' size='sm' onClick={onRetry}>
          Reintentar
        </Button>
      </div>
    );
  }
  return (
    <p className='rounded-xl bg-accent-ultra-light px-3 py-2 text-sm text-accent-dark'>
      Sin eventos activos: podés escanear QR de contacto. Los tickets se agendan
      desde 12 horas antes de que empiece un evento con agendar contactos hasta
      que termina.
    </p>
  );
}

function ContactScansHistory({ cards }: { cards: ContactCard[] }) {
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button
          variant='ghost'
          className='bg-accent/25'
          aria-label='Historial de escaneos'
        >
          <History className='size-6 text-white' />
        </Button>
      </DrawerTrigger>
      <DrawerContent className='px-4'>
        <DrawerHeader>
          <DrawerTitle>Historial de escaneos</DrawerTitle>
        </DrawerHeader>
        <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-4'>
          {cards.length === 0 ? (
            <p className='text-sm text-accent-dark/70'>
              Todavía no escaneaste a nadie.
            </p>
          ) : (
            cards.map((card) => (
              <ContactScanCard key={card.key} card={card} compact />
            ))
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
