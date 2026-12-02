/**
 * Lectura de un QR de contacto: vCard (el "Mi QR de contacto" del sistema o
 * el que genera cualquier celular) o MeCard. Lo usan el celular (para mostrar
 * el nombre sin señal) y el servidor (que es el que guarda). Sólo toma
 * nombre, teléfono, mail e Instagram; el resto de la tarjeta se ignora.
 */
import { instagramUser } from '@/lib/contacts/vcard';

export type ScannedContactCard = {
  fullName: string;
  phoneNumber: string | null;
  mail: string | null;
  instagram: string | null;
};

const MAX_NAME = 200;
const MAX_PHONE = 40;
const MAX_MAIL = 200;

export function isContactCardCode(code: string) {
  const start = code.trimStart().slice(0, 12).toUpperCase();
  return start.startsWith('BEGIN:VCARD') || start.startsWith('MECARD:');
}

function clip(value: string | null | undefined, max: number) {
  const trimmed = (value ?? '').trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Teléfono con el + inicial y dígitos, o null si no parece un teléfono. */
function cleanPhone(value: string | null | undefined) {
  const trimmed = (value ?? '').trim().replace(/^tel:/i, '');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6) return null;
  return clip(trimmed.startsWith('+') ? `+${digits}` : digits, MAX_PHONE);
}

function cleanMail(value: string | null | undefined) {
  const trimmed = (value ?? '').trim().replace(/^mailto:/i, '');
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
    ? clip(trimmed, MAX_MAIL)
    : null;
}

function finish(card: {
  name: string | null;
  phone: string | null;
  mail: string | null;
  instagram: string | null;
}): ScannedContactCard | null {
  const phoneNumber = cleanPhone(card.phone);
  const mail = cleanMail(card.mail);
  const instagram = instagramUser(card.instagram);
  const fullName =
    clip(card.name, MAX_NAME) ??
    (instagram ? `@${instagram}` : null) ??
    mail ??
    phoneNumber;
  // Una tarjeta sin nada que sirva para contactar no es un contacto.
  if (!fullName || (!phoneNumber && !mail && !instagram)) return null;
  return { fullName, phoneNumber, mail, instagram };
}

/** Valor de vCard sin escapes (\n, \, \; \\). */
function unescapeVCard(value: string) {
  return value.replace(/\\([nN,;\\])/g, (_, char: string) =>
    char === 'n' || char === 'N' ? '\n' : char,
  );
}

function parseVCard(code: string): ScannedContactCard | null {
  // Líneas plegadas: las que empiezan con espacio o tab siguen la anterior.
  const lines = code.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  let fn: string | null = null;
  let n: string | null = null;
  let phone: string | null = null;
  let mail: string | null = null;
  let instagram: string | null = null;

  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    // "item1.URL;TYPE=x" → nombre "URL", parámetros "TYPE=x".
    const [rawName, ...params] = line.slice(0, colon).split(';');
    const name = rawName!.replace(/^[^.]*\./, '').toUpperCase();
    const paramText = params.join(';').toLowerCase();
    const value = line.slice(colon + 1);

    if (name === 'FN') fn ??= unescapeVCard(value);
    else if (name === 'N') n ??= value;
    else if (name === 'TEL') phone ??= value;
    else if (name === 'EMAIL') mail ??= unescapeVCard(value);
    else if (
      (name === 'X-SOCIALPROFILE' && paramText.includes('instagram')) ||
      name === 'X-INSTAGRAM' ||
      (name === 'URL' && /instagram\.com/i.test(value))
    ) {
      instagram ??= unescapeVCard(value);
    }
  }

  // N: apellido;nombre;segundo;prefijo;sufijo.
  const fromN = n
    ? n
        .split(';')
        .slice(0, 3)
        .map((part) => unescapeVCard(part).trim())
        .filter(Boolean)
        .reverse()
        .join(' ')
    : null;
  return finish({ name: fn?.trim() || fromN, phone, mail, instagram });
}

function parseMeCard(code: string): ScannedContactCard | null {
  const body = code.trim().replace(/^MECARD:/i, '');
  // Campos "CLAVE:valor" separados por ";" (con \; \: \, \\ escapados).
  const fields: [string, string][] = [];
  let key = '';
  let value = '';
  let inValue = false;
  for (let i = 0; i < body.length; i++) {
    const char = body[i]!;
    if (char === '\\' && i + 1 < body.length) {
      i += 1;
      if (inValue) value += body[i];
      else key += body[i];
    } else if (!inValue && char === ':') {
      inValue = true;
    } else if (char === ';') {
      if (key) fields.push([key.toUpperCase(), value]);
      key = '';
      value = '';
      inValue = false;
    } else if (inValue) {
      value += char;
    } else {
      key += char;
    }
  }
  if (key) fields.push([key.toUpperCase(), value]);

  const get = (name: string) =>
    fields.find(([field]) => field === name)?.[1] ?? null;
  const instagramUrl =
    fields.find(
      ([field, url]) => field === 'URL' && /instagram\.com/i.test(url),
    )?.[1] ?? null;
  // N: "Apellido,Nombre".
  const name = get('N')
    ?.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .reverse()
    .join(' ');
  return finish({
    name: name || null,
    phone: get('TEL'),
    mail: get('EMAIL'),
    instagram: instagramUrl,
  });
}

/** Los datos del QR de contacto, o null si no es uno (o no sirve). */
export function parseContactCard(code: string): ScannedContactCard | null {
  if (!isContactCardCode(code)) return null;
  return code.trimStart().toUpperCase().startsWith('MECARD:')
    ? parseMeCard(code)
    : parseVCard(code);
}

/** Para no duplicar: teléfono sólo con dígitos y mail en minúsculas. */
export function contactCardKeys(card: ScannedContactCard) {
  return {
    phoneKey: card.phoneNumber ? card.phoneNumber.replace(/\D/g, '') : null,
    mailKey: card.mail ? card.mail.toLowerCase() : null,
  };
}
