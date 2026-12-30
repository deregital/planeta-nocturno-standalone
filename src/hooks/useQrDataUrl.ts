'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** Arma el QR en el navegador: funciona sin señal. */
export function useQrDataUrl(text: string, width = 360) {
  const [qr, setQr] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(text, { width, margin: 2, errorCorrectionLevel: 'M' })
      .then((dataUrl) => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [text, width]);

  return { qr, failed };
}
