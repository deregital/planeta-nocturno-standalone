/**
 * Tarjeta de contacto del organizador (vCard 3.0) para un QR: la persona del
 * stand la escanea con la cámara del celular, sin entrar al sistema, y el
 * teléfono le ofrece "Agregar a contactos".
 */
export type ContactCardData = {
  fullName: string;
  phoneNumber: string | null;
  email: string | null;
  instagram: string | null;
};

/** Escapa un valor de vCard (barra invertida, coma, punto y coma, salto de línea). */
function escapeValue(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\r?\n/g, '\\n');
}

/** "@usuario", "usuario" o el link del perfil → "usuario". */
export function instagramUser(instagram: string | null | undefined) {
  const handle = (instagram ?? '')
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
}

/** Teléfono sólo con dígitos y el + inicial (como lo marca el celular). */
function cleanPhone(phone: string | null | undefined) {
  const trimmed = (phone ?? '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

export function buildVCard(data: ContactCardData): string {
  const name = data.fullName.trim();
  const phone = cleanPhone(data.phoneNumber);
  const email = data.email?.trim() || null;
  const instagram = instagramUser(data.instagram);
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    // Nombre completo en un solo campo: los celulares lo muestran igual.
    `N:;${escapeValue(name)};;;`,
    `FN:${escapeValue(name)}`,
    phone && `TEL;TYPE=CELL:${phone}`,
    email && `EMAIL;TYPE=INTERNET:${escapeValue(email)}`,
    instagram && `URL:https://instagram.com/${instagram}`,
    instagram &&
      `X-SOCIALPROFILE;TYPE=instagram:https://instagram.com/${instagram}`,
    'END:VCARD',
  ].filter((line): line is string => !!line);
  // CRLF: lo que pide el formato; algunos lectores no aceptan sólo \n.
  return `${lines.join('\r\n')}\r\n`;
}
