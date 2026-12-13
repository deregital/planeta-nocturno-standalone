import type { ResolvedInstance } from '@/server/instance/resolve-instance';

import { Resend } from 'resend';

import { retryWithBackoff } from '@/server/utils/retry';

const resend = new Resend(process.env.RESEND_API_KEY);

type MailInstance = Pick<ResolvedInstance, 'name' | 'publicUrl'>;

export async function sendMail(
  instance: MailInstance,
  {
    to,
    subject,
    body,
    attachments,
    eventName,
  }: {
    to: string;
    subject: string;
    body: string;
    attachments: Buffer[];
    eventName: string;
  },
) {
  return await resend.emails.send({
    from: `${instance.name} <ticket@${process.env.RESEND_DOMAIN}>`,
    to: to,
    subject: subject,
    text: body,
    attachments: await Promise.all(
      attachments.map(async (pdf) => ({
        content: pdf,
        filename: `${instance.name}-${eventName}.pdf`,
        contentType: 'application/pdf',
      })),
    ),
  });
}

/** Manda un mail ya armado (HTML y texto plano), con adjuntos e imágenes en línea. */
export async function sendRenderedMail(
  instance: MailInstance,
  {
    to,
    subject,
    html,
    text,
    attachments = [],
  }: {
    to: string;
    subject: string;
    html: string;
    text: string;
    attachments?: {
      content: Buffer;
      filename: string;
      contentType: string;
      /** Para mostrarla en el cuerpo con `cid:<id>`. */
      inlineContentId?: string;
    }[];
  },
) {
  return await resend.emails.send({
    from: `${instance.name} <ticket@${process.env.RESEND_DOMAIN}>`,
    to,
    subject,
    html,
    text,
    attachments,
  });
}

/**
 * Arma y manda un mail de `@/server/emails/messages`. Si falla el armado, falla la
 * promesa, igual que un error de envío: así un `.catch` cubre las dos cosas.
 */
export async function sendEmail(
  instance: MailInstance,
  {
    to,
    subject,
    email,
  }: {
    to: string;
    subject: string;
    email: Promise<{ html: string; text: string }>;
  },
) {
  const { html, text } = await email;
  return await sendMailWithoutAttachments(instance, {
    to,
    subject,
    html,
    text,
  });
}

export async function sendMailWithoutAttachments(
  instance: MailInstance,
  {
    to,
    subject,
    body,
    html,
    text,
  }: {
    to: string;
    subject: string;
    /** Texto plano: `text` (de un mail armado con React Email) o `body`. */
    body?: string;
    text?: string;
    html?: string;
  },
) {
  return await resend.emails.send({
    from: `${instance.name} <ticket@${process.env.RESEND_DOMAIN}>`,
    to: to,
    subject: subject,
    text: text ?? body ?? '',
    html: html ?? '',
  });
}

export async function sendMailService(
  instance: MailInstance,
  {
    eventName,
    receiver,
    subject,
    body,
    attatchments,
  }: {
    eventName: string;
    receiver: string;
    subject: string;
    body: string;
    attatchments: Blob[];
  },
) {
  const attachments = await Promise.all(
    attatchments.map(async (pdf) => Buffer.from(await pdf.arrayBuffer())),
  );

  const result = await retryWithBackoff(
    async () =>
      await sendMail(instance, {
        to: receiver,
        subject,
        body,
        attachments,
        eventName,
      }),
    3, // intentos máximos
    2000, // segundos de delay
  );

  if (result.error) {
    throw new Error(`Error al enviar el mail: ${JSON.stringify(result.error)}`);
  }

  return result.data;
}
