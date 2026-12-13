/** @jsxRuntime automatic */
// Así también se arma fuera de Next (pruebas y vista previa con tsx).
import { Column } from '@react-email/column';
import { Img } from '@react-email/img';
import { Row } from '@react-email/row';
import { Section } from '@react-email/section';
import { Text } from '@react-email/text';

import {
  BodyText,
  colors,
  ContactLine,
  DataCard,
  EmailLayout,
  Eyebrow,
  Intro,
  PrimaryButton,
} from '@/server/emails/components';
import { type EmailTheme } from '@/server/emails/theme';

export type TicketsEmailQr = {
  /** `cid:` de la imagen adjunta en línea. */
  src: string;
  label: string;
};

export type TicketsEmailProps = {
  theme: EmailTheme;
  contactEmail: string | null;
  recipientFirstName: string | null;
  event: {
    name: string;
    date: string | null;
    time: string | null;
    place: string | null;
    mapsUrl: string | null;
  };
  /** "2 × General", uno por tipo. */
  ticketSummary: string[];
  ticketCount: number;
  /** Vacío cuando son demasiados tickets para mostrarlos en el mail. */
  qrs: TicketsEmailQr[];
};

export function TicketsEmail({
  theme,
  contactEmail,
  recipientFirstName,
  event,
  ticketSummary,
  ticketCount,
  qrs,
}: TicketsEmailProps) {
  const plural = ticketCount !== 1;
  const title = recipientFirstName
    ? `¡Hola ${recipientFirstName}, ${plural ? 'llegaron tus tickets' : 'llegó tu ticket'}!`
    : `¡${plural ? 'Llegaron tus tickets' : 'Llegó tu ticket'}!`;

  const rows = [
    event.date && { label: 'Fecha', value: event.date },
    event.time && { label: 'Hora', value: event.time },
    event.place && { label: 'Lugar', value: event.place },
    {
      label: plural ? 'Tickets' : 'Ticket',
      value: ticketSummary.map((line, i) => (
        <span key={line}>
          {i > 0 ? <br /> : null}
          {line}
        </span>
      )),
    },
  ].filter((row) => !!row);

  return (
    <EmailLayout
      theme={theme}
      preview={`${plural ? 'Tus tickets' : 'Tu ticket'} para ${event.name}`}
      footer={`Te llegó este mail porque tenés tickets para un evento de ${theme.name}.`}
    >
      <Intro
        title={title}
        text={
          qrs.length > 0
            ? `Acá tenés los datos del evento y ${plural ? 'tus QR' : 'tu QR'} para entrar.`
            : `Acá tenés los datos del evento. ${plural ? `Tus ${ticketCount} tickets van` : 'Tu ticket va'} en el PDF adjunto.`
        }
      />

      <DataCard
        theme={theme}
        eyebrow='Tu evento'
        title={event.name}
        rows={rows}
      />

      {qrs.length > 0 ? (
        <Section style={{ margin: '0 0 20px' }}>
          <Eyebrow theme={theme}>
            {plural ? 'Tus tickets' : 'Tu ticket'}
          </Eyebrow>
          {qrs.map((qr) => (
            <Row key={qr.src} style={{ marginTop: '12px' }}>
              <Column
                align='center'
                style={{
                  border: `1px solid ${colors.border}`,
                  borderRadius: '12px',
                  padding: '16px',
                }}
              >
                <Img
                  src={qr.src}
                  width='184'
                  height='184'
                  alt={`QR de ${qr.label}`}
                  style={{ display: 'block', margin: '0 auto' }}
                />
                <Text
                  style={{
                    margin: '10px 0 0',
                    fontSize: '14px',
                    lineHeight: '20px',
                    fontWeight: 700,
                    textAlign: 'center',
                    color: colors.text,
                  }}
                >
                  {qr.label}
                </Text>
              </Column>
            </Row>
          ))}
          <Text
            style={{
              margin: '12px 0 0',
              fontSize: '13px',
              lineHeight: '19px',
              color: colors.body,
            }}
          >
            Mostrá el QR en la puerta.{' '}
            {plural
              ? 'Tus tickets también van adjuntos en este mail.'
              : 'Tu ticket también va adjunto en este mail.'}
          </Text>
        </Section>
      ) : (
        <BodyText>Mostrá el QR del PDF en la puerta.</BodyText>
      )}

      {event.mapsUrl ? (
        <PrimaryButton theme={theme} href={event.mapsUrl}>
          Cómo llegar
        </PrimaryButton>
      ) : null}

      <ContactLine theme={theme} email={contactEmail} />
    </EmailLayout>
  );
}
