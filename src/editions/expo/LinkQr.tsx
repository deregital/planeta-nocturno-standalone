'use client';

import { useQrDataUrl } from '@/hooks/useQrDataUrl';

export default function LinkQr({
  link,
  eventName,
}: {
  link: string;
  eventName: string;
}) {
  const { qr, failed } = useQrDataUrl(link, 416);
  if (!qr) {
    return (
      <div className='flex size-52 max-w-full items-center justify-center text-center text-[13px] text-neutral-600'>
        {failed && 'No se pudo generar el QR'}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador
    <img
      src={qr}
      alt={`QR para sacar el ticket de ${eventName}`}
      className='size-52 max-w-full rounded-xl border border-neutral-900/10'
    />
  );
}
