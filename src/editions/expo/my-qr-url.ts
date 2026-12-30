'use client';

import { useSearchParams } from 'next/navigation';

/**
 * "Mi QR" se abre sobre la pantalla en la que estés, cambiando sólo la URL en
 * el celular: no le pide nada al servidor, así anda sin señal. La pantalla de
 * abajo queda montada (el escáner no pierde lo que venías agendando).
 */
const MY_QR_PARAM = 'mi-qr';

export function useMyQrOpen() {
  return useSearchParams().has(MY_QR_PARAM);
}

export function openMyQr() {
  window.history.pushState(null, '', `?${MY_QR_PARAM}`);
  window.scrollTo(0, 0);
}

export function closeMyQr(pathname: string) {
  window.history.pushState(null, '', pathname);
  window.scrollTo(0, 0);
}
