import {
  CONTACT_OFFLINE_EXTRA,
  CONTACT_OFFLINE_TEXT,
  CONTACT_SCAN_TEXTS,
  type ContactScanOutcome,
} from '@/lib/contacts/contact-scan';
import { type RouterOutputs } from '@/server/routers/app';

export type ContactView = NonNullable<
  RouterOutputs['contacts']['scan']['contact']
>;

/**
 * Tarjeta de un escaneo de contacto:
 * - `created` / `existing` / `not-allowed` / `invalid`: lo que dijo el servidor.
 * - `queued`: guardado en el celular sin señal (verde: ya no se pierde).
 * - `queued-repeat`: el mismo QR otra vez sin señal (amarillo, edita la misma nota).
 * - `error`: el servidor respondió con un error (sesión, permisos).
 */
export type ContactCardStatus =
  | ContactScanOutcome
  | 'queued'
  | 'queued-repeat'
  | 'error';

export type ContactCard = {
  /** clientScanId del escaneo. */
  key: string;
  at: number;
  status: ContactCardStatus;
  text: string;
  extraInfo?: string;
  contact: ContactView | null;
  /** Contacto ya agendado en el servidor: la nota se guarda por su id. */
  contactId: string | null;
  /** Escaneo que sigue en la cola del celular: la nota se guarda ahí. */
  queuedId: string | null;
  /** Última nota guardada. */
  note: string | null;
  /** La nota quedó en el celular, falta subirla. */
  notePending?: boolean;
  /** QR de contacto guardado sin señal: el nombre que leyó el celular. */
  previewName?: string | null;
};

export function serverCard(
  key: string,
  outcome: ContactScanOutcome,
  contact: ContactView | null,
): ContactCard {
  return {
    key,
    at: Date.now(),
    status: outcome,
    text: CONTACT_SCAN_TEXTS[outcome],
    contact,
    contactId: contact?.id ?? null,
    queuedId: null,
    note: contact?.note ?? null,
  };
}

export function queuedCard(
  key: string,
  queuedId: string,
  note: string | null,
  repeat: boolean,
  previewName: string | null = null,
): ContactCard {
  return {
    key,
    at: Date.now(),
    status: repeat ? 'queued-repeat' : 'queued',
    text: repeat ? 'Ya lo escaneaste sin señal' : CONTACT_OFFLINE_TEXT,
    extraInfo: CONTACT_OFFLINE_EXTRA,
    contact: null,
    contactId: null,
    queuedId,
    note,
    previewName,
  };
}

export function errorCard(key: string, message: string): ContactCard {
  return {
    key,
    at: Date.now(),
    status: 'error',
    text: 'No se pudo agendar',
    extraInfo: message,
    contact: null,
    contactId: null,
    queuedId: null,
    note: null,
  };
}

/** Lo que muestra la cámara encima (color y sonido). */
export function cameraFeedback(status: ContactCardStatus) {
  switch (status) {
    case 'created':
    case 'queued':
      return 'success';
    case 'existing':
    case 'queued-repeat':
      return 'contact-existing';
    case 'error':
      return 'error';
    default:
      return 'not-found';
  }
}

/** Puede llevar nota: hay un contacto (o un escaneo en cola) a quien ponérsela. */
export function cardTakesNote(card: ContactCard) {
  return !!card.contactId || !!card.queuedId;
}
