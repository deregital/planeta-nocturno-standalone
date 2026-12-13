/** @jsxRuntime automatic */
// Los mails de la plataforma salvo el de tickets (tickets-email.tsx), con el diseño
// base de components.tsx. Cada uno devuelve el HTML y el texto plano.
import type { ReactElement, ReactNode } from 'react';

import { render } from '@react-email/render';
import { Section } from '@react-email/section';

import {
  AccentLink,
  BodyText,
  Callout,
  ContactLine,
  CopyBox,
  DataCard,
  type DataRow,
  EmailLayout,
  Intro,
  MutedText,
  PrimaryButton,
  Steps,
} from '@/server/emails/components';
import {
  type EmailInstance,
  type EmailTheme,
  emailTheme,
} from '@/server/emails/theme';

export type RenderedEmail = { html: string; text: string };

async function renderEmail(element: ReactElement): Promise<RenderedEmail> {
  return {
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}

const MONO = "ui-monospace, Menlo, Consolas, 'Courier New', monospace";

/** Alias, CVU y monto juntos, con el espacio de un bloque al final. */
function CopyGroup({ children }: { children: ReactNode }) {
  return <Section style={{ margin: '0 0 10px' }}>{children}</Section>;
}

/** El alias es lo que más se usa: va grande, y el CVU abajo. Sin alias, el CVU. */
function AccountBox({
  theme,
  alias,
  cvu,
}: {
  theme: EmailTheme;
  alias: string | null;
  cvu: string;
}) {
  return alias ? (
    <CopyBox theme={theme} label='Alias' value={alias} note={`CVU: ${cvu}`} />
  ) : (
    <CopyBox theme={theme} label='CVU' value={cvu} />
  );
}

const buyerFooter = (theme: EmailTheme) =>
  `Te llegó este mail porque reservaste tickets en ${theme.name}.`;
const organizerFooter = (theme: EmailTheme) =>
  `Aviso automático para organizadores de ${theme.name}.`;
const securityFooter = (theme: EmailTheme) =>
  `Aviso de seguridad de ${theme.name}.`;

// ── Pagos ───────────────────────────────────────────────────────────────────

/** Transferencia manual al alias de la productora: el organizador libera los tickets. */
export async function generateTransferPaymentEmail(
  instance: EmailInstance,
  {
    eventName,
    totalAmount,
    transferAlias,
    buyerName,
  }: {
    eventName: string;
    totalAmount: string;
    transferAlias: string;
    buyerName: string;
  },
) {
  const theme = emailTheme(instance);
  const contact = instance.contactEmail;
  const steps: ReactNode[] = [
    contact ? (
      <>
        Mandá el comprobante a{' '}
        <AccentLink theme={theme} href={`mailto:${contact}`}>
          {contact}
        </AccentLink>
        .
      </>
    ) : (
      'Mandá el comprobante a los organizadores del evento.'
    ),
    ...(buyerName.trim()
      ? [
          <>
            Si la cuenta está a otro nombre, aclará en ese mail el nombre de la
            reserva: <b>{buyerName.trim()}</b>.
          </>,
        ]
      : []),
    'Cuando el organizador confirme el pago, te mandamos los tickets a este mail. Puede tardar unas horas.',
  ];

  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Transferí ${totalAmount} para recibir tus tickets de ${eventName}`}
      footer={buyerFooter(theme)}
    >
      <Intro
        title='Completá el pago para recibir tus tickets'
        text={`Tu reserva para ${eventName} quedó registrada. Transferí el total a esta cuenta:`}
      />
      <CopyGroup>
        <CopyBox theme={theme} label='Alias / CBU' value={transferAlias} />
        <CopyBox theme={theme} label='Monto' value={totalAmount} />
      </CopyGroup>
      <Steps theme={theme} title='Después de transferir' steps={steps} />
      {contact ? (
        <PrimaryButton
          theme={theme}
          href={`mailto:${contact}?subject=${encodeURIComponent(`Comprobante de pago · ${eventName}`)}`}
        >
          Enviar comprobante
        </PrimaryButton>
      ) : null}
    </EmailLayout>,
  );
}

/** Talo: CVU propio de la reserva, los tickets salen solos al acreditarse. */
export async function generateTaloPaymentEmail(
  instance: EmailInstance,
  {
    eventName,
    totalAmount,
    cvu,
    alias,
    expiresAt,
    paymentPageUrl,
  }: {
    eventName: string;
    totalAmount: string;
    cvu: string;
    alias: string | null;
    expiresAt: string | null;
    paymentPageUrl: string;
  },
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Transferí ${totalAmount} para recibir tus tickets de ${eventName}`}
      footer={buyerFooter(theme)}
    >
      <Intro
        title='Completá el pago para recibir tus tickets'
        text={`Tu reserva para ${eventName} quedó registrada. Transferí el monto exacto desde tu banco o billetera.`}
      />
      <CopyGroup>
        <AccountBox theme={theme} alias={alias} cvu={cvu} />
        <CopyBox theme={theme} label='Monto exacto' value={totalAmount} />
      </CopyGroup>
      <Callout
        title='Transferí el monto exacto'
        text={
          <>
            Si transferís de más, la transferencia queda retenida para revisión
            y tus tickets se demoran.
            {expiresAt ? ` Estos datos sirven hasta las ${expiresAt} hs.` : ''}
          </>
        }
      />
      <BodyText>
        No hace falta mandar comprobante: cuando se acredite, te mandamos los
        tickets a este mail.
      </BodyText>
      <PrimaryButton theme={theme} href={paymentPageUrl}>
        Ver estado del pago
      </PrimaryButton>
      <ContactLine theme={theme} email={instance.contactEmail} />
    </EmailLayout>,
  );
}

/** Talo, al comprador: transfirió menos de lo que salen los tickets. */
export async function generateTaloUnderpaidEmail(
  instance: EmailInstance,
  {
    eventName,
    received,
    missing,
    cvu,
    alias,
    expiresAt,
    paymentPageUrl,
  }: {
    eventName: string;
    received: string;
    missing: string;
    cvu: string;
    alias: string | null;
    expiresAt: string | null;
    paymentPageUrl: string;
  },
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Te faltan ${missing} para recibir tus tickets de ${eventName}`}
      footer={buyerFooter(theme)}
    >
      <Intro
        title='Te falta completar el pago'
        text={`Recibimos ${received} para ${eventName}. Transferí lo que falta a la misma cuenta:`}
      />
      <CopyGroup>
        <AccountBox theme={theme} alias={alias} cvu={cvu} />
        <CopyBox theme={theme} label='Falta transferir' value={missing} />
      </CopyGroup>
      {expiresAt ? (
        <MutedText>Estos datos sirven hasta las {expiresAt} hs.</MutedText>
      ) : null}
      <BodyText>
        Cuando se acredite, te mandamos los tickets a este mail.
      </BodyText>
      <PrimaryButton theme={theme} href={paymentPageUrl}>
        Ver estado del pago
      </PrimaryButton>
      <ContactLine theme={theme} email={instance.contactEmail} />
    </EmailLayout>,
  );
}

export type PaymentIssueKind =
  | 'UNDERPAID'
  | 'OVERPAID'
  | 'LATE'
  | 'UNKNOWN_PURCHASE'
  | 'OVER_QUOTA'
  | 'REFUND_FAILED';

const PAYMENT_ISSUE_TEXT: Record<
  PaymentIssueKind,
  { subject: string; body: string }
> = {
  UNDERPAID: {
    subject: 'Un comprador transfirió de menos',
    body: 'Le avisamos al comprador que transfiera lo que falta al mismo CVU. Si no lo completa, desde Compras podés aceptar lo que pagó y entregarle los tickets, o cancelar la compra y devolverle la plata por Talo.',
  },
  OVERPAID: {
    subject: 'Un comprador transfirió de más',
    body: 'Le entregamos los tickets. Desde Compras podés devolverle la diferencia por Talo.',
  },
  LATE: {
    subject: 'Llegó una transferencia de una reserva vencida',
    body: 'La reserva ya había liberado los tickets y no se pudieron entregar: el evento ya no tenía lugar para ese tipo de ticket, o el pago no estaba completo. Le pedimos a Talo que le devuelva la plata al comprador.',
  },
  UNKNOWN_PURCHASE: {
    subject: 'Llegó una transferencia de una compra que ya no existe',
    body: 'No había ninguna compra esperando ese pago, así que no se entregaron tickets. Le pedimos a Talo que le devuelva la plata a quien la transfirió.',
  },
  OVER_QUOTA: {
    subject: 'Se entregaron tickets por encima del cupo',
    body: 'El pago llegó después de que la reserva liberara los tickets y el tipo ya se había vendido. Como la plata se cobró, los tickets se entregaron igual: el evento quedó por encima del cupo.',
  },
  REFUND_FAILED: {
    subject: 'No se pudo devolver una transferencia',
    body: 'Talo no aceptó la devolución automática. Devolvé la plata desde tu panel de Talo.',
  },
};

export function paymentIssueSubject(kind: PaymentIssueKind) {
  return PAYMENT_ISSUE_TEXT[kind].subject;
}

/** Al contacto de la plataforma: un pago necesita su atención. */
export async function generatePaymentIssueEmail(
  instance: EmailInstance,
  {
    kind,
    eventName,
    buyer,
    expected,
    received,
    purchasesUrl,
  }: {
    kind: PaymentIssueKind;
    eventName: string | null;
    buyer: string | null;
    expected: string | null;
    received: string | null;
    purchasesUrl: string | null;
  },
) {
  const theme = emailTheme(instance);
  const text = PAYMENT_ISSUE_TEXT[kind];
  const rows: DataRow[] = [
    eventName && { label: 'Evento', value: eventName },
    buyer && { label: 'Comprador', value: buyer },
    expected && { label: 'Precio', value: expected },
    received && { label: 'Transferido', value: received },
  ].filter((row) => !!row);

  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={text.subject}
      badge='Organizadores'
      footer={organizerFooter(theme)}
    >
      <Intro title={text.subject} text={text.body} />
      {rows.length > 0 ? <DataCard theme={theme} rows={rows} /> : null}
      {purchasesUrl ? (
        <PrimaryButton theme={theme} href={purchasesUrl}>
          Ver las compras del evento
        </PrimaryButton>
      ) : null}
    </EmailLayout>,
  );
}

/** A quien recibe los avisos del evento: se vendieron tickets. */
export async function generateSaleNotificationEmail(
  instance: EmailInstance,
  {
    eventName,
    ticketLines,
    total,
    buyerName,
    salesUrl,
  }: {
    eventName: string;
    /** "2 × General", uno por tipo. */
    ticketLines: string[];
    total: string;
    buyerName: string | null;
    salesUrl: string | null;
  },
) {
  const theme = emailTheme(instance);
  const rows: DataRow[] = [
    ticketLines.length > 0 && {
      label: 'Tickets',
      value: ticketLines.map((line, i) => (
        <span key={line}>
          {i > 0 ? <br /> : null}
          {line}
        </span>
      )),
    },
    { label: 'Total', value: total },
    buyerName && { label: 'Comprador', value: buyerName },
  ].filter((row) => !!row);

  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Se vendieron tickets para ${eventName}`}
      badge='Organizadores'
      footer={organizerFooter(theme)}
    >
      <Intro title={`Se vendieron tickets para ${eventName}`} />
      <DataCard theme={theme} rows={rows} />
      {salesUrl ? (
        <PrimaryButton theme={theme} href={salesUrl}>
          Ver ventas del evento
        </PrimaryButton>
      ) : null}
    </EmailLayout>,
  );
}

// ── Arrepentimiento ─────────────────────────────────────────────────────────

export async function generateWithdrawalLinkEmail(
  instance: EmailInstance,
  link: string,
  expiresInHours: number,
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview='Tu link para el arrepentimiento'
      footer={`Te llegó este mail porque se pidió un arrepentimiento en ${theme.name}.`}
    >
      <Intro
        title='Elegí de qué compra te querés arrepentir'
        text={`Recibimos un pedido de arrepentimiento en ${theme.name} con este mail.`}
      />
      <PrimaryButton theme={theme} href={link}>
        Ver mis tickets
      </PrimaryButton>
      <MutedText>
        El link vence en {expiresInHours} horas. Los tickets no se anulan hasta
        que confirmes.
      </MutedText>
      <Callout
        title='¿No lo pediste?'
        text='Ignorá este mail: tus tickets siguen valiendo.'
      />
    </EmailLayout>,
  );
}

export async function generateWithdrawalReceiptEmail(
  instance: EmailInstance,
  {
    number,
    eventName,
    ticketCount,
    amount,
    serviceFeeAmount,
    refundAccount,
  }: {
    number: string;
    eventName: string;
    ticketCount: number;
    amount: string;
    serviceFeeAmount: string | null;
    refundAccount: string;
  },
) {
  const theme = emailTheme(instance);
  const contact = instance.contactEmail;
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Arrepentimiento ${number}: tus tickets quedaron anulados`}
      footer={`Te llegó este mail porque pediste un arrepentimiento en ${theme.name}.`}
    >
      <Intro
        title='Recibimos tu arrepentimiento'
        text={`Tus tickets quedaron anulados y ya no sirven para entrar. ${theme.name} te va a devolver la plata a la cuenta que nos indicaste.`}
      />
      <CopyGroup>
        <CopyBox
          theme={theme}
          label='Número de trámite'
          value={number}
          note='Guardalo por si tenés que hacer una consulta.'
        />
      </CopyGroup>
      <DataCard
        theme={theme}
        eyebrow='Evento'
        title={eventName}
        rows={[
          { label: 'Tickets anulados', value: String(ticketCount) },
          {
            label: 'A devolver',
            value: (
              <>
                {amount}
                {serviceFeeAmount ? (
                  <span style={{ fontWeight: 400, color: '#6e6e73' }}>
                    {' '}
                    (incluye {serviceFeeAmount} de cargo por servicio)
                  </span>
                ) : null}
              </>
            ),
          },
          { label: 'Cuenta', value: refundAccount },
        ]}
      />
      {contact ? (
        <MutedText>
          Ante cualquier duda, escribí a{' '}
          <AccentLink theme={theme} href={`mailto:${contact}`}>
            {contact}
          </AccentLink>{' '}
          con tu número de trámite.
        </MutedText>
      ) : null}
    </EmailLayout>,
  );
}

export async function generateWithdrawalNoticeEmail(
  instance: EmailInstance,
  {
    number,
    eventName,
    buyerName,
    buyerMail,
    buyerDni,
    ticketCount,
    amount,
    paymentMethod,
    refundAccount,
  }: {
    number: string;
    eventName: string;
    buyerName: string;
    buyerMail: string;
    buyerDni: string;
    ticketCount: number;
    amount: string;
    paymentMethod: string;
    refundAccount: string;
  },
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Nuevo arrepentimiento ${number} · ${eventName}`}
      badge='Organizadores'
      footer={organizerFooter(theme)}
    >
      <Intro
        title={`Nuevo arrepentimiento ${number}`}
        text='Un comprador usó el botón de arrepentimiento. Los tickets ya quedaron anulados.'
      />
      <DataCard
        theme={theme}
        eyebrow='Evento'
        title={eventName}
        rows={[
          {
            label: 'Comprador',
            value: (
              <>
                {buyerName}
                <br />
                <span style={{ fontWeight: 400 }}>
                  {buyerMail} · DNI {buyerDni}
                </span>
              </>
            ),
          },
          { label: 'Tickets anulados', value: String(ticketCount) },
          {
            label: 'A devolver',
            value: `${amount} (cargo por servicio incluido)`,
          },
          { label: 'Pagó con', value: paymentMethod },
          {
            label: 'Transferir a',
            value: (
              <>
                <span style={{ fontFamily: MONO }}>{refundAccount}</span>
                <br />
                <span style={{ fontWeight: 400 }}>CBU, CVU o alias</span>
              </>
            ),
          },
        ]}
      />
      <BodyText>
        Transferí el total a esa cuenta y marcalo como reintegrado en la
        plataforma.
      </BodyText>
      <PrimaryButton
        theme={theme}
        href={`${instance.publicUrl}/admin/arrepentimientos`}
      >
        Ver arrepentimientos
      </PrimaryButton>
    </EmailLayout>,
  );
}

// ── Cuenta y seguridad ──────────────────────────────────────────────────────

export async function generateWelcomeEmail(
  instance: EmailInstance,
  name: string,
  password: string,
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview={`Tu usuario de ${theme.name}`}
      footer={`Te llegó este mail porque te crearon un usuario en ${theme.name}.`}
    >
      <Intro
        title={`Te damos la bienvenida a ${theme.name}`}
        text='Ya tenés usuario en el panel. Estos son tus datos para entrar:'
      />
      <DataCard
        theme={theme}
        rows={[
          { label: 'Usuario', value: name },
          {
            label: 'Contraseña',
            value: <span style={{ fontFamily: MONO }}>{password}</span>,
          },
        ]}
      />
      <PrimaryButton theme={theme} href={`${instance.publicUrl}/admin`}>
        Entrar al panel
      </PrimaryButton>
    </EmailLayout>,
  );
}

/** Qué pasa con los cobros sin Mercado Pago, según haya alias de transferencia. */
function UnlinkConsequence({
  theme,
  contactEmail,
  transferAlias,
}: {
  theme: EmailTheme;
  contactEmail: string | null;
  transferAlias: string | null;
}) {
  if (!transferAlias) {
    return (
      <>
        no se van a poder cobrar tickets online ni crear tickets pagos hasta que
        se vuelva a conectar una cuenta de Mercado Pago.
      </>
    );
  }
  return (
    <>
      los tickets pagos se cobran por transferencia al alias{' '}
      <b>{transferAlias}</b>. El comprador tiene que enviar el comprobante
      {contactEmail ? (
        <>
          {' '}
          a{' '}
          <AccentLink theme={theme} href={`mailto:${contactEmail}`}>
            {contactEmail}
          </AccentLink>
        </>
      ) : null}{' '}
      y los tickets se liberan desde la página del evento.
    </>
  );
}

export async function generateMercadoPagoUnlinkRequestEmail(
  instance: EmailInstance,
  link: string,
  expiresInMinutes: number,
  transferAlias: string | null,
) {
  const theme = emailTheme(instance);
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview='Confirmá la desvinculación de Mercado Pago'
      badge='Seguridad'
      footer={securityFooter(theme)}
    >
      <Intro
        title='Confirmá la desvinculación de Mercado Pago'
        text={`Recibimos un pedido para desvincular la cuenta de Mercado Pago de ${theme.name}.`}
      />
      <BodyText>
        Una vez desvinculada,{' '}
        <UnlinkConsequence
          theme={theme}
          contactEmail={instance.contactEmail}
          transferAlias={transferAlias}
        />
      </BodyText>
      <PrimaryButton theme={theme} href={link}>
        Confirmar desvinculación
      </PrimaryButton>
      <MutedText>
        Entrá con tu usuario de la plataforma. El link vence en{' '}
        {expiresInMinutes} minutos y se usa una sola vez.
      </MutedText>
      <Callout
        title='¿No lo pediste?'
        text='Ignorá este mail: la cuenta de Mercado Pago sigue vinculada. Te recomendamos cambiar tu contraseña.'
      />
    </EmailLayout>,
  );
}

export async function generateMercadoPagoUnlinkedEmail(
  instance: EmailInstance,
  pending: boolean,
  transferAlias: string | null,
) {
  const theme = emailTheme(instance);
  const consequence = (
    <UnlinkConsequence
      theme={theme}
      contactEmail={instance.contactEmail}
      transferAlias={transferAlias}
    />
  );
  return renderEmail(
    <EmailLayout
      theme={theme}
      preview='Mercado Pago fue desvinculado'
      badge='Seguridad'
      footer={securityFooter(theme)}
    >
      <Intro
        title='Mercado Pago fue desvinculado'
        text={`Se confirmó la desvinculación de la cuenta de Mercado Pago de ${theme.name}.`}
      />
      <BodyText>
        {pending
          ? 'La desvinculación está en proceso y puede tardar unos minutos. Cuando termine, '
          : 'Desde ahora, '}
        {consequence}
      </BodyText>
      <PrimaryButton
        theme={theme}
        href={`${instance.publicUrl}/admin/settings`}
      >
        Conectar otra cuenta
      </PrimaryButton>
    </EmailLayout>,
  );
}
