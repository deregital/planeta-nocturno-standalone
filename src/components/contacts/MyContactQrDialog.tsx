'use client';

import { type Route } from 'next';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  buildVCard,
  type ContactCardData,
  instagramUser,
} from '@/lib/contacts/vcard';

/**
 * QR con la tarjeta de contacto del organizador (vCard). La persona del stand
 * lo escanea con la cámara de su celular y lo agrega a sus contactos, sin
 * entrar al sistema. Se arma en el celular: funciona sin señal.
 */
export function MyContactQrDialog({
  card,
  trigger,
}: {
  card: ContactCardData;
  trigger: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className='sm:max-w-sm'>
        {open && <MyContactQr card={card} />}
      </DialogContent>
    </Dialog>
  );
}

export function MyContactQr({ card }: { card: ContactCardData }) {
  const vcard = useMemo(() => buildVCard(card), [card]);
  const [qr, setQr] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(vcard, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then((dataUrl) => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [vcard]);

  const instagram = instagramUser(card.instagram);
  const missing = [
    !card.phoneNumber?.trim() && 'teléfono',
    !instagram && 'Instagram',
  ].filter(Boolean);

  return (
    <div className='flex min-w-0 flex-col items-center gap-4'>
      <DialogHeader className='w-full'>
        <DialogTitle>Mi QR de contacto</DialogTitle>
        <DialogDescription>
          Que lo escaneen con la cámara del celular: les aparece &quot;Agregar a
          contactos&quot; con tus datos.
        </DialogDescription>
      </DialogHeader>

      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador
        <img
          src={qr}
          alt={`QR con el contacto de ${card.fullName}`}
          className='aspect-square w-full max-w-72 rounded-md border-2 border-stroke bg-white'
        />
      ) : (
        <div className='flex aspect-square w-full max-w-72 items-center justify-center rounded-md bg-accent-ultra-light text-sm text-accent-dark'>
          {failed ? 'No se pudo generar el QR' : 'Generando QR…'}
        </div>
      )}

      <dl className='grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm text-accent-dark'>
        <dt className='font-bold'>Nombre</dt>
        <dd className='break-words'>{card.fullName || '-'}</dd>
        <dt className='font-bold'>Teléfono</dt>
        <dd className='break-words'>{card.phoneNumber || '-'}</dd>
        <dt className='font-bold'>Mail</dt>
        <dd className='break-all'>{card.email || '-'}</dd>
        <dt className='font-bold'>Instagram</dt>
        <dd className='break-words'>{instagram ? `@${instagram}` : '-'}</dd>
      </dl>

      {missing.length > 0 && (
        <p className='w-full text-xs text-accent-dark/70'>
          Falta tu {missing.join(' y ')}. Lo podés cargar en{' '}
          <Link
            href={'/profile' as Route}
            className='text-accent underline underline-offset-2'
          >
            Mis Datos
          </Link>
          .
        </p>
      )}
    </div>
  );
}
