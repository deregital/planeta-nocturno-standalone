/**
 * Agendar contactos: el organizador escanea el ticket de quien pasa por su
 * stand. Reglas compartidas por el servidor (router `contacts`) y el celular
 * (cola offline): no puede depender de nada exclusivo de ninguno de los dos.
 */

/** Un evento aparece en el escáner desde 12 h antes del inicio, para probar mientras se arma el stand. */
export const CONTACT_SCAN_LEAD_MS = 12 * 60 * 60 * 1000;

export const CONTACT_NOTE_MAX_LENGTH = 1000;

/** Escaneos por subida de la cola offline. */
export const MAX_CONTACT_SYNC = 50;

/** Hasta cuánto atrás se acepta la hora de un escaneo hecho sin señal. */
export const MAX_CONTACT_SCAN_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type DateInput = string | Date | null | undefined;

function toTime(value: DateInput): number | null {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

/**
 * ¿El evento está "pasando" a esa hora? Desde 12 h antes del inicio hasta el
 * fin. Sin fecha de inicio, desde siempre; sin fecha de fin, sin límite.
 */
export function isContactScanWindowOpen(
  event: { startingDate: DateInput; endingDate: DateInput },
  at: number,
): boolean {
  const start = toTime(event.startingDate);
  const end = toTime(event.endingDate);
  if (start !== null && at < start - CONTACT_SCAN_LEAD_MS) return false;
  if (end !== null && at >= end) return false;
  return true;
}

/**
 * Hora del escaneo que manda el celular (con su reloj). Si no es creíble (en
 * el futuro o de hace más de una semana), la del servidor. Igual que la hora
 * de ingreso de la puerta offline (`entryTime`).
 */
export function contactScanTime(clientAt: number, now: number): number {
  if (
    !Number.isFinite(clientAt) ||
    clientAt > now ||
    clientAt < now - MAX_CONTACT_SCAN_AGE_MS
  ) {
    return now;
  }
  return Math.round(clientAt);
}

/** Nota vacía o sólo espacios = sin nota. */
export function normalizeNote(note: string | null | undefined): string | null {
  const trimmed = (note ?? '').trim();
  return trimmed === '' ? null : trimmed.slice(0, CONTACT_NOTE_MAX_LENGTH);
}

/**
 * Nota de un escaneo que llega para un contacto que ya estaba agendado (por
 * ejemplo, se escaneó dos veces sin señal con dos notas). No se pisa la nota
 * que había: se suma abajo. Si ya la tiene, no cambia (una subida repetida no
 * la duplica).
 */
export function mergeNote(
  current: string | null,
  incoming: string | null,
): string | null {
  const next = normalizeNote(incoming);
  if (!next) return current;
  if (!current) return next;
  if (current.includes(next)) return current;
  return `${current}\n${next}`.slice(0, CONTACT_NOTE_MAX_LENGTH);
}

/**
 * Resultado de un escaneo:
 * - `created`: contacto agendado (o la misma subida repetida).
 * - `existing`: ya lo tenía agendado este organizador.
 * - `not-allowed`: el ticket es de un evento sin agendar contactos (o que no
 *   es suyo, o que no está pasando).
 * - `invalid`: el QR no es un ticket.
 * - `expired`: QR para compartir contactos vencido.
 */
export type ContactScanOutcome =
  | 'created'
  | 'existing'
  | 'not-allowed'
  | 'invalid'
  | 'expired';

export const CONTACT_SCAN_TEXTS: Record<ContactScanOutcome, string> = {
  created: 'Contacto agendado',
  existing: 'Ya lo tenías agendado',
  'not-allowed': 'Este ticket no es de un evento con agendar contactos',
  invalid: 'QR inválido',
  expired: 'Este QR para compartir venció: pedí que generen otro',
};

/**
 * Compartir contacto: el QR lleva `pn-contact:<código>`. El código es al azar
 * y vence; nunca es el QR del ticket, que sirve para entrar.
 */
export const CONTACT_SHARE_PREFIX = 'pn-contact:';
export const CONTACT_SHARE_TTL_MS = 10 * 60 * 1000;
/** Contactos por QR: más que esto no entra legible en la pantalla. */
export const MAX_SHARED_CONTACTS = 50;

/** El código si el QR es para compartir contactos; si no, null. */
export function parseContactShareCode(code: string): string | null {
  if (!code.startsWith(CONTACT_SHARE_PREFIX)) return null;
  const token = code.slice(CONTACT_SHARE_PREFIX.length).trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(token) ? token : null;
}

/** Texto de la tarjeta para contactos que llegaron compartidos. */
export function sharedContactsText(
  outcome: ContactScanOutcome,
  count: number,
  sharedBy: string | null,
): string {
  const by = sharedBy ? ` por ${sharedBy}` : '';
  if (outcome === 'existing') {
    return count === 1
      ? 'Ya lo tenías agendado'
      : `Ya tenías los ${count} contactos`;
  }
  return count === 1
    ? `Contacto compartido${by}`
    : `${count} contactos compartidos${by}`;
}

export const CONTACT_OFFLINE_TEXT = 'Guardado en el celular';
export const CONTACT_OFFLINE_EXTRA =
  'Se sube solo cuando vuelva la señal. El nombre aparece al subirse.';
