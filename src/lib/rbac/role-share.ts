import {
  isHiddenPermission,
  isTenantPermission,
  normalizePermissions,
  type TenantPermission,
} from '@/lib/rbac/permissions';

/**
 * Texto para pasar un rol de una plataforma a otra: JSON legible con una
 * marca de formato y versión. El servidor vuelve a validar todo al crear el
 * rol, así que el texto no necesita ser confiable, solo legible.
 */
export const ROLE_SHARE_KEY = 'planetaNocturnoRole';
export const ROLE_SHARE_VERSION = 1;

export const ROLE_NAME_MAX_LENGTH = 60;
export const ROLE_DESCRIPTION_MAX_LENGTH = 240;

export type SharedRole = {
  name: string;
  description: string | null;
  permissions: TenantPermission[];
};

export type ParsedSharedRole =
  | {
      ok: true;
      role: SharedRole;
      /** Claves que no existen en esta plataforma o no se pueden otorgar. */
      ignored: string[];
    }
  | { ok: false; error: string };

/**
 * Permisos que se pueden dar a un rol creado fuera de las migraciones: solo
 * claves conocidas, con sus ancestros y sin los ocultos.
 */
export function toAssignablePermissions(values: Iterable<string>) {
  return normalizePermissions(values).filter(
    (permission) => !isHiddenPermission(permission),
  );
}

export function serializeRoleShare(role: {
  name: string;
  description?: string | null;
  permissions: readonly string[];
}) {
  const permissions = toAssignablePermissions(role.permissions);

  return JSON.stringify(
    {
      [ROLE_SHARE_KEY]: ROLE_SHARE_VERSION,
      name: role.name,
      description: role.description || null,
      permissions,
    },
    null,
    2,
  );
}

const INVALID_TEXT =
  'El texto no es un rol copiado. Copialo de nuevo desde Roles y permisos.';

export function parseRoleShare(text: string): ParsedSharedRole {
  // Al pegarlo desde un chat puede venir con texto antes o después.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return { ok: false, error: INVALID_TEXT };

  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, error: INVALID_TEXT };
  }

  if (!isRecord(data) || !(ROLE_SHARE_KEY in data)) {
    return { ok: false, error: INVALID_TEXT };
  }

  const version = data[ROLE_SHARE_KEY];
  if (typeof version !== 'number' || version > ROLE_SHARE_VERSION) {
    return {
      ok: false,
      error:
        'El rol se copió de una versión más nueva de la plataforma. Esperá a que esta se actualice.',
    };
  }

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) return { ok: false, error: 'El rol copiado no tiene nombre.' };

  const description =
    typeof data.description === 'string' && data.description.trim()
      ? data.description.trim().slice(0, ROLE_DESCRIPTION_MAX_LENGTH)
      : null;

  const rawPermissions = Array.isArray(data.permissions)
    ? data.permissions.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];

  const ignored = [
    ...new Set(
      rawPermissions.filter(
        (value) => !isTenantPermission(value) || isHiddenPermission(value),
      ),
    ),
  ];
  const permissions = toAssignablePermissions(rawPermissions);

  return {
    ok: true,
    role: {
      name: name.slice(0, ROLE_NAME_MAX_LENGTH),
      description,
      permissions,
    },
    ignored,
  };
}

/** "Boletería" → "Boletería (2)", o el primer número libre. */
export function nextFreeRoleName(name: string, taken: Iterable<string>) {
  const used = new Set([...taken].map((item) => item.toLocaleLowerCase('es')));
  if (!used.has(name.toLocaleLowerCase('es'))) return name;

  for (let index = 2; ; index++) {
    const suffix = ` (${index})`;
    const candidate =
      name.slice(0, ROLE_NAME_MAX_LENGTH - suffix.length) + suffix;
    if (!used.has(candidate.toLocaleLowerCase('es'))) return candidate;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
