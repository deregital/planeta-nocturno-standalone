/**
 * Reglas de la Mesa de Trabajo que corren en la pantalla.
 *
 *   npm run test:marketing-board
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  fillWhatsappMessage,
  instagramUrl,
  moveContactsInBoard,
  removeContactsFromBoard,
  toStageColor,
  whatsappUrl,
} from '@/lib/marketing/workboard';

const card = (id: string, stageId: string) => ({
  id,
  stageId,
  stageChangedAt: '2026-01-01T00:00:00Z',
});
const board = {
  stages: [
    // 'a' tiene más contactos que las tarjetas traídas.
    { id: 'a', count: 80 },
    { id: 'b', count: 1 },
    { id: 'c', count: 0 },
  ],
  contacts: [card('1', 'a'), card('2', 'a'), card('3', 'b')],
};
const NOW = '2026-02-02T00:00:00Z';

describe('mesa de trabajo', () => {
  it('arma el link de Instagram sólo si es un usuario', () => {
    const link = 'https://instagram.com/ana.perez_1';
    assert.equal(instagramUrl('ana.perez_1'), link);
    assert.equal(instagramUrl(' @ana.perez_1 '), link);
    assert.equal(
      instagramUrl('https://www.instagram.com/ana.perez_1/?hl=es'),
      link,
    );
    for (const value of [null, '', '-', '@', 'no tengo', 'a@mail.com']) {
      assert.equal(instagramUrl(value), null, String(value));
    }
  });

  it('abre WhatsApp con el mensaje y el nombre de pila', () => {
    const hola = (name: string) => fillWhatsappMessage('Hola {nombre}!', name);
    assert.equal(hola('Ana Pérez'), 'Hola Ana!');
    assert.equal(hola('  JUAN PABLO DÍAZ'), 'Hola Juan!');
    assert.equal(hola('sofía'), 'Hola Sofía!');
    assert.equal(hola('$& X'), 'Hola $&!');
    assert.equal(
      whatsappUrl('+54 9 11 2233-4455', '¿Venís? 20% & más\n#fiesta'),
      'https://wa.me/5491122334455?text=%C2%BFVen%C3%ADs%3F%2020%25%20%26%20m%C3%A1s%0A%23fiesta',
    );
    assert.equal(whatsappUrl('1122334455'), 'https://wa.me/1122334455');
    assert.equal(whatsappUrl('no tengo', 'Hola'), null);
  });

  it('al archivar descuenta de la etapa y del total', () => {
    const next = removeContactsFromBoard({ ...board, total: 81 }, ['1', '3']);
    assert.equal(next.total, 79);
    assert.deepEqual(
      next.stages.map((stage) => stage.count),
      [79, 0, 0],
    );
    assert.deepEqual(
      next.contacts.map((contact) => contact.id),
      ['2'],
    );
  });

  it('mueve de varias etapas a la vez y ajusta los totales', () => {
    const next = moveContactsInBoard(board, ['1', '3'], 'c', NOW);
    assert.deepEqual(
      next.stages.map((stage) => stage.count),
      [79, 0, 2],
    );
    assert.deepEqual(
      next.contacts.map((contact) => [contact.id, contact.stageId]),
      [
        ['1', 'c'],
        ['3', 'c'],
        ['2', 'a'],
      ],
    );
    assert.equal(next.contacts[0]!.stageChangedAt, NOW);
    assert.equal(board.contacts[0]!.stageId, 'a');
  });

  it('mover a la misma etapa no cambia nada', () => {
    assert.equal(moveContactsInBoard(board, ['1'], 'a', NOW), board);
  });

  it('un color desconocido no rompe la columna', () => {
    assert.equal(toStageColor('blue'), 'blue');
    assert.equal(toStageColor('fucsia'), 'slate');
  });
});
