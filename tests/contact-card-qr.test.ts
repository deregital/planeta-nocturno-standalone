// Lectura de QR de contacto (vCard / MeCard) para agendar sin ticket.
//   npm run test:contact-card-qr
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  contactCardKeys,
  isContactCardCode,
  parseContactCard,
} from '@/lib/contacts/contact-card-qr';
import { buildVCard } from '@/lib/contacts/vcard';

test('lee el "Mi QR de contacto" del sistema', () => {
  const card = parseContactCard(
    buildVCard({
      fullName: 'Gabi Organiza',
      phoneNumber: '+54 9 11 5555-0000',
      email: 'gabi@example.com',
      instagram: '@gabi.organiza',
    }),
  );
  assert.deepEqual(card, {
    fullName: 'Gabi Organiza',
    phoneNumber: '+5491155550000',
    mail: 'gabi@example.com',
    instagram: 'gabi.organiza',
  });
});

test('lee la tarjeta de un celular: sólo N, líneas plegadas y grupos', () => {
  const vcard = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Pérez;Juan;;;',
    'item1.TEL;type=CELL;type=pref:011 4',
    ' 555-1234',
    'EMAIL;type=INTERNET;type=HOME:Juan@Example.com',
    'item2.URL;type=pref:https://www.instagram.com/juanp/',
    'ADR;type=HOME:;;Calle 123;;;;',
    'END:VCARD',
  ].join('\n');
  assert.deepEqual(parseContactCard(vcard), {
    fullName: 'Juan Pérez',
    phoneNumber: '01145551234',
    mail: 'Juan@Example.com',
    instagram: 'juanp',
  });
});

test('lee MeCard con escapes', () => {
  assert.deepEqual(
    parseContactCard(
      'MECARD:N:Gómez,Ana;TEL:+5491144443333;EMAIL:ana\;x@example.com;URL:https://instagram.com/ana.g;;',
    ),
    {
      fullName: 'Ana Gómez',
      phoneNumber: '+5491144443333',
      // El mail con ";" no es válido: se descarta, el resto queda.
      mail: null,
      instagram: 'ana.g',
    },
  );
});

test('una tarjeta sin forma de contactar no sirve', () => {
  assert.equal(
    parseContactCard('BEGIN:VCARD\nVERSION:3.0\nFN:Sólo Nombre\nEND:VCARD'),
    null,
  );
  assert.equal(parseContactCard('https://example.com'), null);
  assert.equal(isContactCardCode('abc:def'), false);
});

test('sin nombre usa el Instagram, el mail o el teléfono', () => {
  assert.equal(
    parseContactCard('BEGIN:VCARD\nEMAIL:sin@nombre.com\nEND:VCARD')?.fullName,
    'sin@nombre.com',
  );
});

test('las claves para no duplicar ignoran formato y mayúsculas', () => {
  const a = contactCardKeys({
    fullName: 'X',
    phoneNumber: '+54 9 11 5555-0000',
    mail: 'Gabi@Example.com',
    instagram: null,
  });
  assert.deepEqual(a, {
    phoneKey: '5491155550000',
    mailKey: 'gabi@example.com',
  });
});
