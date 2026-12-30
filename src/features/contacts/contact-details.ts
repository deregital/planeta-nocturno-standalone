// Aparte de contact-format: los teléfonos y las fechas suman librerías que la
// lista no necesita para mostrarse.
import { formatInTimeZone } from 'date-fns-tz';
import { format as formatPhoneNumber } from 'libphonenumber-js';

import {
  type Contact,
  instagramHandle,
  SOURCE_LABEL,
} from '@/features/contacts/contact-format';

export function displayPhone(phone: string | null) {
  if (!phone) return '';
  try {
    return formatPhoneNumber(phone, 'INTERNATIONAL') || phone;
  } catch {
    return phone;
  }
}

/** Fecha y hora con año, para la lista y el Excel (quedan contactos de otros años). */
export function formatScanDate(at: number | string) {
  return formatInTimeZone(
    new Date(at),
    'America/Argentina/Buenos_Aires',
    'dd/MM/yyyy HH:mm',
  );
}

/** Columnas del Excel, en orden: las mismas en todas las pantallas. */
export const CONTACT_EXPORT = {
  fullName: { header: 'Nombre', value: (c) => c.fullName },
  note: { header: 'Nota', value: (c) => c.note ?? '' },
  age: { header: 'Edad', value: (c) => (c.age === null ? '' : String(c.age)) },
  phoneNumber: {
    header: 'Teléfono',
    value: (c) => displayPhone(c.phoneNumber),
  },
  mail: { header: 'Mail', value: (c) => c.mail ?? '' },
  instagram: {
    header: 'Instagram',
    value: (c) => instagramHandle(c.instagram) ?? '',
  },
  eventName: { header: 'Evento', value: (c) => c.eventName ?? '' },
  source: { header: 'Origen', value: (c) => SOURCE_LABEL[c.source] },
  scannedAt: { header: 'Escaneado', value: (c) => formatScanDate(c.scannedAt) },
} satisfies Record<string, { header: string; value: (c: Contact) => string }>;
