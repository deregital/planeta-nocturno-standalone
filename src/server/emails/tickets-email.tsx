/** @jsxRuntime automatic */
// Arma el mail de tickets sin mandarlo. Sin dependencias de la capa de servidor de
// React: el render corre fuera de ella (serverExternalPackages) y en las pruebas.
import { render } from '@react-email/render';
import { es } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';
import QRCode from 'qrcode';

import {
  TicketsEmail,
  type TicketsEmailQr,
} from '@/server/emails/TicketsEmail';
import { type EmailInstance, emailTheme } from '@/server/emails/theme';
import { encryptString } from '@/server/utils/utils';

const TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Con más tickets el mail se hace largo: los QR quedan sólo en el PDF. */
export const MAX_QRS_IN_EMAIL = 4;

export type TicketsMailEvent = {
  name: string;
  startsAt: string | null;
  location: { name: string; address: string; googleMapsUrl: string } | null;
};

export type TicketsMailTicket = {
  id: string;
  typeName: string;
};

export type TicketsMail = {
  recipientName: string | null;
  event: TicketsMailEvent;
  tickets: TicketsMailTicket[];
};

type InlineImage = {
  content: Buffer;
  filename: string;
  contentType: string;
  inlineContentId: string;
};

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function firstName(fullName: string | null) {
  const first = fullName?.trim().split(/\s+/)[0];
  return first ? first : null;
}

function eventDate(startsAt: string | null) {
  if (!startsAt) return { date: null, time: null };
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return { date: null, time: null };
  return {
    date: capitalize(
      formatInTimeZone(date, TIME_ZONE, "EEEE d 'de' MMMM", { locale: es }),
    ),
    time: `${formatInTimeZone(date, TIME_ZONE, 'HH:mm')} hs`,
  };
}

function eventPlace(location: TicketsMailEvent['location']) {
  if (!location) return null;
  const parts = [location.name, location.address]
    .map((part) => part.trim())
    .filter((part) => part && part !== '-');
  // El nombre a veces repite la dirección.
  return [...new Set(parts)].join(', ') || null;
}

function mapsUrl(location: TicketsMailEvent['location']) {
  const url = location?.googleMapsUrl.trim();
  return url && /^https?:\/\//i.test(url) ? url : null;
}

/** "2 × General", en el orden en que aparecen los tipos. */
function ticketSummary(tickets: TicketsMailTicket[]) {
  const counts = new Map<string, number>();
  for (const ticket of tickets) {
    counts.set(ticket.typeName, (counts.get(ticket.typeName) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => `${count} × ${name}`);
}

/** Arma el mail de tickets: HTML, texto plano y los QR como imágenes en línea. */
export async function buildTicketsEmail(
  instance: EmailInstance,
  mail: TicketsMail,
) {
  const count = mail.tickets.length;
  const showQrs = count > 0 && count <= MAX_QRS_IN_EMAIL;

  const images: InlineImage[] = [];
  const qrs: TicketsEmailQr[] = [];
  if (showQrs) {
    for (const [i, ticket] of mail.tickets.entries()) {
      const cid = `ticket-qr-${i + 1}`;
      // Mismo contenido que el QR del PDF: el scanner lo lee igual.
      const content = await QRCode.toBuffer(encryptString(ticket.id), {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 400,
      });
      images.push({
        content,
        filename: `qr-ticket-${i + 1}.png`,
        contentType: 'image/png',
        inlineContentId: cid,
      });
      qrs.push({
        src: `cid:${cid}`,
        label:
          count > 1
            ? `Ticket ${i + 1} de ${count} · ${ticket.typeName}`
            : ticket.typeName,
      });
    }
  }

  const { date, time } = eventDate(mail.event.startsAt);
  const element = (
    <TicketsEmail
      theme={emailTheme(instance)}
      contactEmail={instance.contactEmail}
      recipientFirstName={firstName(mail.recipientName)}
      event={{
        name: mail.event.name,
        date,
        time,
        place: eventPlace(mail.event.location),
        mapsUrl: mapsUrl(mail.event.location),
      }}
      ticketSummary={ticketSummary(mail.tickets)}
      ticketCount={count}
      qrs={qrs}
    />
  );

  return {
    html: await render(element),
    text: await render(element, { plainText: true }),
    images,
  };
}
