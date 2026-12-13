/** @jsxRuntime automatic */
// Así también se arma fuera de Next (pruebas y vista previa con tsx).
import type { ReactNode } from 'react';
import type { EmailTheme } from '@/server/emails/theme';

import { Body } from '@react-email/body';
import { Button } from '@react-email/button';
import { Column } from '@react-email/column';
import { Container } from '@react-email/container';
import { Head } from '@react-email/head';
import { Heading } from '@react-email/heading';
import { Html } from '@react-email/html';
import { Img } from '@react-email/img';
import { Link } from '@react-email/link';
import { Preview } from '@react-email/preview';
import { Row } from '@react-email/row';
import { Section } from '@react-email/section';
import { Text } from '@react-email/text';

// Los clientes de correo no cargan fuentes web de forma confiable: la del sistema.
const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, Menlo, Consolas, 'Courier New', monospace";

export const colors = {
  text: '#1c1c1e',
  body: '#48484a',
  muted: '#6e6e73',
  border: '#e5e5ea',
  divider: '#f0f0f2',
  page: '#f2f2f4',
  soft: '#f7f7f9',
};

// Sin `gap` en los mails: cada bloque deja su espacio abajo.
const BLOCK = { margin: '0 0 20px' };

export function EmailLayout({
  theme,
  preview,
  badge,
  footer,
  children,
}: {
  theme: EmailTheme;
  preview: string;
  badge?: string;
  footer: string;
  children: ReactNode;
}) {
  return (
    <Html lang='es'>
      <Head>
        {/* Sin esto, el celular lo arma como página de escritorio y lo achica. */}
        <meta name='viewport' content='width=device-width, initial-scale=1' />
      </Head>
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: colors.page,
          margin: 0,
          padding: '16px 0 24px',
          fontFamily: FONT,
          color: colors.text,
        }}
      >
        <Container style={{ maxWidth: '600px', padding: '0 12px' }}>
          <Section
            style={{
              backgroundColor: theme.accent,
              color: theme.onAccent,
              borderRadius: '14px 14px 0 0',
              padding: '20px',
            }}
          >
            <Row>
              {theme.logoUrl ? (
                <Column style={{ width: '52px', verticalAlign: 'middle' }}>
                  <Img
                    src={theme.logoUrl}
                    width='40'
                    height='40'
                    alt=''
                    style={{ borderRadius: '10px', display: 'block' }}
                  />
                </Column>
              ) : null}
              <Column style={{ verticalAlign: 'middle' }}>
                <Text
                  style={{
                    margin: 0,
                    fontSize: '17px',
                    lineHeight: '24px',
                    fontWeight: 700,
                    color: theme.onAccent,
                  }}
                >
                  {theme.name}
                </Text>
              </Column>
              {badge ? (
                <Column align='right' style={{ verticalAlign: 'middle' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '4px 8px',
                      borderRadius: '999px',
                      backgroundColor: 'rgba(255,255,255,0.18)',
                      color: theme.onAccent,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {badge}
                  </span>
                </Column>
              ) : null}
            </Row>
          </Section>
          <Section
            style={{
              backgroundColor: '#ffffff',
              borderRadius: '0 0 14px 14px',
              padding: '24px 20px 8px',
            }}
          >
            {children}
          </Section>
          <Text
            style={{
              margin: '20px 8px 0',
              fontSize: '12px',
              lineHeight: '18px',
              color: colors.muted,
              textAlign: 'center',
            }}
          >
            {footer}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export function Intro({ title, text }: { title: string; text?: ReactNode }) {
  return (
    <Section style={BLOCK}>
      <Heading
        as='h1'
        style={{
          margin: 0,
          fontSize: '24px',
          lineHeight: '29px',
          fontWeight: 800,
          color: colors.text,
        }}
      >
        {title}
      </Heading>
      {text ? (
        <Text
          style={{
            margin: '8px 0 0',
            fontSize: '15px',
            lineHeight: '22px',
            color: colors.body,
          }}
        >
          {text}
        </Text>
      ) : null}
    </Section>
  );
}

export function Eyebrow({
  theme,
  children,
}: {
  theme: EmailTheme;
  children: ReactNode;
}) {
  return (
    <Text
      style={{
        margin: 0,
        fontSize: '12px',
        lineHeight: '16px',
        fontWeight: 700,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        color: theme.accent,
      }}
    >
      {children}
    </Text>
  );
}

export type DataRow = { label: string; value: ReactNode };

/** Tarjeta con título opcional y filas etiqueta / valor. */
export function DataCard({
  theme,
  eyebrow,
  title,
  rows,
}: {
  theme: EmailTheme;
  eyebrow?: string;
  title?: string;
  rows: DataRow[];
}) {
  return (
    <Section
      style={{
        ...BLOCK,
        border: `1px solid ${colors.border}`,
        borderRadius: '12px',
        borderCollapse: 'separate',
        overflow: 'hidden',
      }}
    >
      {title ? (
        <Section
          style={{
            backgroundColor: theme.tint,
            padding: '14px 16px',
            borderRadius: '12px 12px 0 0',
          }}
        >
          {eyebrow ? <Eyebrow theme={theme}>{eyebrow}</Eyebrow> : null}
          <Text
            style={{
              margin: '4px 0 0',
              fontSize: '19px',
              lineHeight: '24px',
              fontWeight: 800,
              color: colors.text,
            }}
          >
            {title}
          </Text>
        </Section>
      ) : null}
      <Section style={{ padding: '4px 16px' }}>
        {rows.map((row, i) => (
          <Row
            key={row.label}
            style={{
              borderBottom:
                i < rows.length - 1 ? `1px solid ${colors.divider}` : 'none',
            }}
          >
            <Column
              style={{
                width: '92px',
                padding: '12px 12px 12px 0',
                verticalAlign: 'top',
                fontSize: '13px',
                lineHeight: '20px',
                color: colors.muted,
              }}
            >
              {row.label}
            </Column>
            <Column
              style={{
                padding: '12px 0',
                verticalAlign: 'top',
                fontSize: '14px',
                lineHeight: '20px',
                fontWeight: 600,
                color: colors.text,
                wordBreak: 'break-word',
              }}
            >
              {row.value}
            </Column>
          </Row>
        ))}
      </Section>
    </Section>
  );
}

/** Un dato para copiar a mano (alias, CVU, número de trámite). */
export function CopyBox({
  theme,
  label,
  value,
  note,
}: {
  theme: EmailTheme;
  label: string;
  value: string;
  note?: ReactNode;
}) {
  return (
    <Section
      style={{
        margin: '0 0 10px',
        backgroundColor: theme.tint,
        borderRadius: '12px',
        padding: '16px',
      }}
    >
      <Eyebrow theme={theme}>{label}</Eyebrow>
      <Text
        style={{
          margin: '6px 0 0',
          fontFamily: MONO,
          fontSize: '19px',
          lineHeight: '26px',
          fontWeight: 700,
          color: colors.text,
          wordBreak: 'break-all',
        }}
      >
        {value}
      </Text>
      {note ? (
        <Text
          style={{
            margin: '6px 0 0',
            fontSize: '13px',
            lineHeight: '19px',
            color: colors.body,
          }}
        >
          {note}
        </Text>
      ) : null}
    </Section>
  );
}

/** Aviso que hay que leer sí o sí (monto exacto, "¿no lo pediste?"). */
export function Callout({ title, text }: { title: string; text: ReactNode }) {
  return (
    <Section
      style={{
        ...BLOCK,
        backgroundColor: '#fff6e5',
        border: '1px solid #f5d9a0',
        borderRadius: '12px',
        padding: '14px',
      }}
    >
      <Text
        style={{
          margin: 0,
          fontSize: '14px',
          lineHeight: '20px',
          fontWeight: 700,
          color: '#6b4300',
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          margin: '4px 0 0',
          fontSize: '13px',
          lineHeight: '19px',
          color: '#5c3a00',
        }}
      >
        {text}
      </Text>
    </Section>
  );
}

/** Pasos numerados ("Después de transferir"). */
export function Steps({
  theme,
  title,
  steps,
}: {
  theme: EmailTheme;
  title: string;
  steps: ReactNode[];
}) {
  return (
    <Section
      style={{
        ...BLOCK,
        backgroundColor: colors.soft,
        borderRadius: '12px',
        padding: '16px',
      }}
    >
      <Text
        style={{
          margin: '0 0 4px',
          fontSize: '14px',
          lineHeight: '20px',
          fontWeight: 700,
        }}
      >
        {title}
      </Text>
      {steps.map((step, i) => (
        <Row key={i}>
          <Column
            style={{ width: '32px', verticalAlign: 'top', paddingTop: '8px' }}
          >
            <div
              style={{
                width: '22px',
                height: '22px',
                lineHeight: '22px',
                borderRadius: '999px',
                backgroundColor: theme.accent,
                color: theme.onAccent,
                fontSize: '12px',
                fontWeight: 700,
                textAlign: 'center',
              }}
            >
              {i + 1}
            </div>
          </Column>
          <Column
            style={{
              verticalAlign: 'top',
              paddingTop: '8px',
              fontSize: '14px',
              lineHeight: '21px',
              color: colors.text,
              wordBreak: 'break-word',
            }}
          >
            {step}
          </Column>
        </Row>
      ))}
    </Section>
  );
}

export function PrimaryButton({
  theme,
  href,
  children,
}: {
  theme: EmailTheme;
  href: string;
  children: ReactNode;
}) {
  return (
    <Section style={BLOCK}>
      <Button
        href={href}
        style={{
          display: 'block',
          boxSizing: 'border-box',
          width: '100%',
          maxWidth: '320px',
          backgroundColor: theme.accent,
          color: theme.onAccent,
          textAlign: 'center',
          textDecoration: 'none',
          fontSize: '16px',
          lineHeight: '20px',
          fontWeight: 700,
          padding: '15px 16px',
          borderRadius: '10px',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

export function MutedText({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{
        ...BLOCK,
        fontSize: '13px',
        lineHeight: '20px',
        color: colors.muted,
      }}
    >
      {children}
    </Text>
  );
}

export function BodyText({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{
        ...BLOCK,
        fontSize: '14px',
        lineHeight: '21px',
        color: colors.body,
      }}
    >
      {children}
    </Text>
  );
}

export function AccentLink({
  theme,
  href,
  children,
}: {
  theme: EmailTheme;
  href: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} style={{ color: theme.accent, fontWeight: 600 }}>
      {children}
    </Link>
  );
}

/** "¿Dudas o consultas? Escribinos a …", con el mail de contacto de la productora. */
export function ContactLine({
  theme,
  email,
}: {
  theme: EmailTheme;
  email: string | null;
}) {
  if (!email) return null;
  return (
    <MutedText>
      ¿Dudas o consultas? Escribinos a{' '}
      <AccentLink theme={theme} href={`mailto:${email}`}>
        {email}
      </AccentLink>
    </MutedText>
  );
}
