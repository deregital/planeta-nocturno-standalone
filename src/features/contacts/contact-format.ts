import { type RouterOutputs } from '@/server/routers/app';

export type Contact = RouterOutputs['contacts']['list'][number];

export function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

export function whatsappUrl(phone: string | null) {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}` : null;
}

export function instagramHandle(instagram: string | null) {
  const handle = (instagram ?? '').trim().replace(/^@/, '');
  return handle || null;
}

export const SOURCE_LABEL: Record<Contact['source'], string> = {
  ticket: 'Ticket',
  card: 'QR de contacto',
};
