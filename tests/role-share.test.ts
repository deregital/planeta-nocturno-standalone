import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  getPermissionAncestors,
  isHiddenPermission,
  TENANT_PERMISSIONS,
} from '@/lib/rbac/permissions';
import {
  nextFreeRoleName,
  parseRoleShare,
  serializeRoleShare,
  toAssignablePermissions,
} from '@/lib/rbac/role-share';

const child = TENANT_PERMISSIONS.find(
  (permission) =>
    !isHiddenPermission(permission) &&
    getPermissionAncestors(permission).length > 0,
)!;
const hidden = TENANT_PERMISSIONS.find(isHiddenPermission);

test('copiar y pegar devuelve el mismo rol', () => {
  const text = serializeRoleShare({
    name: 'Boletería senior',
    description: 'Puerta y ventas',
    permissions: [child],
  });
  const parsed = parseRoleShare(text);

  assert.ok(parsed.ok);
  assert.equal(parsed.role.name, 'Boletería senior');
  assert.equal(parsed.role.description, 'Puerta y ventas');
  // Incluye los permisos de los que depende.
  for (const ancestor of getPermissionAncestors(child)) {
    assert.ok(parsed.role.permissions.includes(ancestor));
  }
  assert.ok(parsed.role.permissions.includes(child));
  assert.deepEqual(parsed.ignored, []);
});

test('tolera texto alrededor, como al pegar desde un chat', () => {
  const text = `Te paso el rol:\n${serializeRoleShare({ name: 'Puerta', permissions: [] })}\nAbrazo`;
  const parsed = parseRoleShare(text);
  assert.ok(parsed.ok);
  assert.equal(parsed.role.name, 'Puerta');
  assert.equal(parsed.role.description, null);
});

test('ignora claves desconocidas y ocultas', () => {
  const permissions = ['no:existe', child, ...(hidden ? [hidden] : [])];
  const parsed = parseRoleShare(
    JSON.stringify({ planetaNocturnoRole: 1, name: 'X', permissions }),
  );
  assert.ok(parsed.ok);
  assert.ok(parsed.ignored.includes('no:existe'));
  if (hidden) {
    assert.ok(parsed.ignored.includes(hidden));
    assert.ok(!parsed.role.permissions.includes(hidden));
  }
});

test('el copiado no lleva permisos ocultos', () => {
  if (!hidden) return;
  const text = serializeRoleShare({ name: 'X', permissions: [hidden, child] });
  assert.ok(!text.includes(hidden));
});

test('rechaza texto que no es un rol, sin nombre o de una versión más nueva', () => {
  assert.equal(parseRoleShare('hola').ok, false);
  assert.equal(parseRoleShare('{"name":"X"}').ok, false);
  assert.equal(
    parseRoleShare('{"planetaNocturnoRole":1,"name":" "}').ok,
    false,
  );
  assert.equal(
    parseRoleShare('{"planetaNocturnoRole":2,"name":"X","permissions":[]}').ok,
    false,
  );
});

test('propone un nombre libre si ya existe', () => {
  assert.equal(nextFreeRoleName('Puerta', ['Admin']), 'Puerta');
  assert.equal(nextFreeRoleName('Puerta', ['puerta']), 'Puerta (2)');
  assert.equal(
    nextFreeRoleName('Puerta', ['Puerta', 'Puerta (2)']),
    'Puerta (3)',
  );
  assert.ok(nextFreeRoleName('x'.repeat(60), ['x'.repeat(60)]).length <= 60);
});

test('los permisos asignables suman ancestros y descartan ocultos y desconocidos', () => {
  const permissions = toAssignablePermissions([
    child,
    'no:existe',
    ...(hidden ? [hidden] : []),
  ]);
  assert.ok(permissions.includes(child));
  for (const ancestor of getPermissionAncestors(child)) {
    assert.ok(permissions.includes(ancestor));
  }
  assert.ok(!permissions.includes('no:existe' as never));
  if (hidden) assert.ok(!permissions.includes(hidden));
});
