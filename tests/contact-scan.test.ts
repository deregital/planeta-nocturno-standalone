// Agendar contactos: ventana del evento, hora del escaneo sin señal y notas.
//   npm run test:contact-scan
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONTACT_NOTE_MAX_LENGTH,
  CONTACT_SCAN_LEAD_MS,
  contactScanTime,
  isContactScanWindowOpen,
  MAX_CONTACT_SCAN_AGE_MS,
  mergeNote,
  normalizeNote,
  parseContactShareCode,
} from '@/lib/contacts/contact-scan';

const HOUR = 3_600_000;
const now = Date.parse('2026-11-30T15:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

test('el evento entra 12 h antes del inicio y sale al terminar', () => {
  const event = {
    startingDate: iso(now + 10 * HOUR),
    endingDate: iso(now + 20 * HOUR),
  };
  assert.equal(isContactScanWindowOpen(event, now), true);
  assert.equal(
    isContactScanWindowOpen(event, now + 10 * HOUR - CONTACT_SCAN_LEAD_MS - 1),
    false,
  );
  assert.equal(isContactScanWindowOpen(event, now + 20 * HOUR - 1), true);
  assert.equal(isContactScanWindowOpen(event, now + 20 * HOUR), false);
});

test('sin fechas, el evento no tiene límite de ese lado', () => {
  assert.equal(
    isContactScanWindowOpen({ startingDate: null, endingDate: null }, now),
    true,
  );
  assert.equal(
    isContactScanWindowOpen(
      { startingDate: iso(now - 100 * HOUR), endingDate: null },
      now,
    ),
    true,
  );
  assert.equal(
    isContactScanWindowOpen(
      { startingDate: null, endingDate: iso(now - 1) },
      now,
    ),
    false,
  );
});

test('la hora del celular vale salvo que sea del futuro o muy vieja', () => {
  assert.equal(contactScanTime(now - HOUR, now), now - HOUR);
  assert.equal(contactScanTime(now + 1000, now), now);
  assert.equal(contactScanTime(now - MAX_CONTACT_SCAN_AGE_MS - 1, now), now);
  assert.equal(contactScanTime(Number.NaN, now), now);
});

test('nota vacía es sin nota y se recorta al máximo', () => {
  assert.equal(normalizeNote('   '), null);
  assert.equal(normalizeNote(null), null);
  assert.equal(normalizeNote('  hola '), 'hola');
  assert.equal(
    normalizeNote('x'.repeat(CONTACT_NOTE_MAX_LENGTH + 10))?.length,
    CONTACT_NOTE_MAX_LENGTH,
  );
});

test('una nota nueva se suma abajo y no se repite', () => {
  assert.equal(mergeNote(null, 'Primera'), 'Primera');
  assert.equal(mergeNote('Primera', null), 'Primera');
  assert.equal(mergeNote('Primera', '  '), 'Primera');
  assert.equal(mergeNote('Primera', 'Segunda'), 'Primera\nSegunda');
  // La misma subida dos veces no la duplica.
  assert.equal(mergeNote('Primera\nSegunda', 'Segunda'), 'Primera\nSegunda');
});

test('reconoce el QR para compartir y descarta lo que no es', () => {
  assert.equal(
    parseContactShareCode('pn-contact:AbCdEfGhIjKlMnOpQrStUvWx'),
    'AbCdEfGhIjKlMnOpQrStUvWx',
  );
  assert.equal(parseContactShareCode('pn-contact:corto'), null);
  assert.equal(
    parseContactShareCode('pn-contact:con espacios y más cosas'),
    null,
  );
  assert.equal(parseContactShareCode('abc:def'), null);
});
