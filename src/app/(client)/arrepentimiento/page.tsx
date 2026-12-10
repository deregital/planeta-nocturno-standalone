import type { Metadata } from 'next';

import { Mail } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { REFUND_ACCOUNT_LABEL } from '@/lib/withdrawal';
import { getLegalContext } from '@/server/legal';

// El arrepentimiento automático (pedir un link con mail y DNI, elegir la
// compra y anular los tickets) está desactivado: por ahora el comprador pide
// el reembolso por mail al contacto de la productora. El flujo sigue en
// request-form.tsx y compras/, y el backoffice en /admin/arrepentimientos.

export async function generateMetadata(): Promise<Metadata> {
  const { producerName } = await getLegalContext();
  return { title: `Botón de arrepentimiento · ${producerName}` };
}

const REQUIRED_DATA = [
  'Tu nombre y apellido',
  'Tu DNI',
  'El mail con el que compraste',
  'El evento y la fecha de la compra',
  `${REFUND_ACCOUNT_LABEL}, y a nombre de quién está la cuenta`,
];

function mailtoHref(contactEmail: string) {
  const body = [
    'Hola, quiero arrepentirme de una compra y pedir el reembolso.',
    '',
    ...REQUIRED_DATA.map((item) => `${item}: `),
  ].join('\n');
  return `mailto:${contactEmail}?subject=${encodeURIComponent(
    'Arrepentimiento de compra: pedido de reembolso',
  )}&body=${encodeURIComponent(body)}`;
}

export default async function WithdrawalPage() {
  const { contactEmail } = await getLegalContext();

  return (
    <main className='mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-8 text-accent-dark sm:py-12'>
      <header className='flex flex-col gap-2'>
        <h1 className='text-3xl font-bold'>Botón de arrepentimiento</h1>
        <p className='text-base'>
          Podés cancelar una compra dentro de los 10 días y hasta 24 horas antes
          del evento: te devolvemos todo, incluido el cargo por servicio.
        </p>
      </header>

      <section className='flex flex-col gap-3'>
        <p className='text-base'>
          Para pedir el reembolso, mandá un mail a{' '}
          {contactEmail ? (
            <a
              href={`mailto:${contactEmail}`}
              className='font-semibold break-words text-accent underline underline-offset-2'
            >
              {contactEmail}
            </a>
          ) : (
            'nuestro mail de contacto'
          )}{' '}
          con estos datos:
        </p>
        <ul className='list-disc space-y-1 pl-5 text-base'>
          {REQUIRED_DATA.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className='text-base'>
          Revisamos tu pedido y te vamos a contactar para hacer la devolución.
        </p>
      </section>

      {contactEmail && (
        <Button asChild variant='accent' className='w-full'>
          <a href={mailtoHref(contactEmail)}>
            <Mail aria-hidden />
            Escribir el mail
          </a>
        </Button>
      )}

      <p className='text-xs text-accent-dark/70'>
        Es tu derecho de revocación (cláusula 8 de los{' '}
        <Link href='/terminos' className='underline underline-offset-2'>
          Términos y condiciones
        </Link>
        ).
      </p>
    </main>
  );
}
