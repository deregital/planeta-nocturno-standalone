// QR de contacto del organizador: la tarjeta (vCard) que lee la cámara.
//   npm run test:contact-vcard
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildVCard, instagramUser } from '@/lib/contacts/vcard';

test('arma la tarjeta con nombre, teléfono, mail e Instagram', () => {
  const vcard = buildVCard({
    fullName: 'Gabi Organiza',
    phoneNumber: '+54 9 11 5555-0000',
    email: 'gabi@example.com',
    instagram: '@gabi.organiza',
  });
  assert.equal(
    vcard,
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:;Gabi Organiza;;;',
      'FN:Gabi Organiza',
      'TEL;TYPE=CELL:+5491155550000',
      'EMAIL;TYPE=INTERNET:gabi@example.com',
      'URL:https://instagram.com/gabi.organiza',
      'X-SOCIALPROFILE;TYPE=instagram:https://instagram.com/gabi.organiza',
      'END:VCARD',
      '',
    ].join('\r\n'),
  );
});

test('sin teléfono ni Instagram, esas líneas no van', () => {
  const vcard = buildVCard({
    fullName: 'Inés',
    phoneNumber: '',
    email: 'ines@example.com',
    instagram: null,
  });
  assert.ok(!vcard.includes('TEL'));
  assert.ok(!vcard.includes('instagram'));
  assert.ok(vcard.includes('EMAIL;TYPE=INTERNET:ines@example.com'));
});

test('escapa lo que rompería la tarjeta', () => {
  const vcard = buildVCard({
    fullName: 'Pérez, Juan; "Juancho"\nOtra línea',
    phoneNumber: null,
    email: null,
    instagram: null,
  });
  assert.ok(
    vcard.includes('FN:Pérez\\, Juan\\; "Juancho"\\nOtra línea\r\n'),
    vcard,
  );
  // Una sola línea por campo.
  assert.equal(
    vcard.split('\r\n').filter((l) => l.startsWith('FN:')).length,
    1,
  );
});

test('Instagram acepta @usuario, usuario o el link, y descarta basura', () => {
  assert.equal(instagramUser('@gabi'), 'gabi');
  assert.equal(instagramUser('gabi_1.x'), 'gabi_1.x');
  assert.equal(instagramUser('https://www.instagram.com/gabi/?hl=es'), 'gabi');
  assert.equal(instagramUser('no es un usuario'), null);
  assert.equal(instagramUser(''), null);
});
