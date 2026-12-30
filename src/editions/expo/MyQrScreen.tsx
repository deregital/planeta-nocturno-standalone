'use client';

import { type Route } from 'next';
import Link from 'next/link';
import { useMemo } from 'react';

import {
  CARD_CLASS,
  ExpoPage,
  SECONDARY_BUTTON_CLASS,
} from '@/editions/expo/ui';
import { useQrDataUrl } from '@/hooks/useQrDataUrl';
import {
  buildVCard,
  type ContactCardData,
  instagramUser,
} from '@/lib/contacts/vcard';

export default function MyQrScreen({ card }: { card: ContactCardData }) {
  const { qr, failed } = useQrDataUrl(useMemo(() => buildVCard(card), [card]));
  const instagram = instagramUser(card.instagram);
  const missing = [
    !card.phoneNumber?.trim() && 'teléfono',
    !instagram && 'Instagram',
  ].filter(Boolean);

  return (
    <ExpoPage
      title='Mi QR'
      subtitle='Tu tarjeta: quien la escanea con la cámara del celular te agenda'
      className='max-w-md'
    >
      <section
        className={`${CARD_CLASS} flex flex-col items-center gap-4 p-4 text-center`}
      >
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador
          <img
            src={qr}
            alt={`QR con el contacto de ${card.fullName}`}
            className='aspect-square w-full max-w-72 rounded-xl border border-neutral-900/10'
          />
        ) : (
          <div className='flex aspect-square w-full max-w-72 items-center justify-center rounded-xl bg-neutral-100 text-[13px] text-neutral-600'>
            {failed ? 'No se pudo generar el QR' : 'Generando QR…'}
          </div>
        )}
        <div className='flex w-full min-w-0 flex-col gap-1 text-[13px] leading-4 text-neutral-600'>
          <p className='text-[17px] leading-6 font-medium break-words text-neutral-900'>
            {card.fullName}
          </p>
          {card.phoneNumber && (
            <p className='break-words'>{card.phoneNumber}</p>
          )}
          {card.email && <p className='break-all'>{card.email}</p>}
          {instagram && <p className='break-words'>@{instagram}</p>}
        </div>
      </section>
      {missing.length > 0 && (
        <p className='text-[13px] text-neutral-600'>
          Falta tu {missing.join(' y ')}: sin eso no aparece en tu tarjeta.
        </p>
      )}
      {/* Sin precarga: esta pantalla se abre muchas veces sin señal. */}
      <Link
        href={'/profile?editar' as Route}
        prefetch={false}
        className={SECONDARY_BUTTON_CLASS}
      >
        Editar mis datos
      </Link>
    </ExpoPage>
  );
}
