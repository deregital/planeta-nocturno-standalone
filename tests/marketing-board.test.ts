/**
 * Reglas de la Mesa de Trabajo que corren en la pantalla.
 *
 *   npm run test:marketing-board
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  instagramUrl,
  moveContactsInBoard,
  toStageColor,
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
