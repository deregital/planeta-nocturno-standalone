/**
 * Nombre de la base de cada productora, con el prefijo por plataforma que evita
 * choques cuando varias plataformas comparten un proyecto de Neon.
 *
 *   npm run test:tenant-database-name
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildDeletedTenantDatabaseName,
  buildTenantDatabaseName,
  getTenantDatabasePrefix,
} from '@/server/neon/get-database-url';

describe('getTenantDatabasePrefix', () => {
  it('sin prefijo devuelve vacío', () => {
    assert.equal(getTenantDatabasePrefix(undefined), '');
    assert.equal(getTenantDatabasePrefix(''), '');
    assert.equal(getTenantDatabasePrefix('  '), '');
  });

  it('agrega el guion bajo final si falta', () => {
    assert.equal(getTenantDatabasePrefix('zn'), 'zn_');
    assert.equal(getTenantDatabasePrefix('zn_'), 'zn_');
  });

  it('rechaza prefijos que no sirven como nombre de base', () => {
    for (const value of ['ZN', 'zn-', '1zn', 'z n', 'a'.repeat(21)]) {
      assert.throws(
        () => getTenantDatabasePrefix(value),
        /TENANT_DATABASE_PREFIX/,
      );
    }
  });
});

describe('buildTenantDatabaseName', () => {
  it('sin prefijo mantiene el nombre de siempre', () => {
    assert.equal(
      buildTenantDatabaseName(2, 'doha-club', ''),
      'tenant_2_doha_club',
    );
  });

  it('con prefijo, dos plataformas no piden la misma base', () => {
    const nuestros = buildTenantDatabaseName(1, 'test', '');
    const zonaNorte = buildTenantDatabaseName(1, 'test', 'zn_');
    assert.equal(zonaNorte, 'zn_tenant_1_test');
    assert.notEqual(nuestros, zonaNorte);
  });

  it('respeta el límite de 63 caracteres de Postgres con el prefijo', () => {
    const slug = 'a'.repeat(80);
    const name = buildTenantDatabaseName(12, slug, 'zonanorte_');
    assert.equal(name.length, 63);
    assert.ok(name.startsWith('zonanorte_tenant_12_'));
    assert.notEqual(name, buildTenantDatabaseName(12, slug, 'otra_'));
    assert.ok(buildDeletedTenantDatabaseName(name).length <= 63);
  });
});
