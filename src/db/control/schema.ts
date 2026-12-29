import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const tenantPlan = pgEnum('tenant_plan', ['free', 'pro']);
export const tenantStatus = pgEnum('tenant_status', [
  'provisioning',
  'active',
  'suspended',
  'failed',
  'deleting',
  'deleted',
]);

export const controlRoles = pgTable('control_roles', {
  id: uuid().primaryKey().defaultRandom(),
  name: varchar({ length: 100 }).notNull().unique(),
  description: text(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const controlRolePermissions = pgTable(
  'control_role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => controlRoles.id, { onDelete: 'cascade' }),
    permission: varchar({ length: 64 }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permission] })],
);

export const controlAdmins = pgTable('control_admins', {
  id: uuid().primaryKey().defaultRandom(),
  username: varchar({ length: 100 }).notNull().unique(),
  email: varchar({ length: 320 }).notNull().unique(),
  password: text().notNull(),
  roleId: uuid('role_id')
    .notNull()
    .references(() => controlRoles.id, { onDelete: 'restrict' }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tenants = pgTable('tenants', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  customId: varchar('custom_id', { length: 100 }).unique(),
  slug: varchar({ length: 63 }).notNull().unique(),
  name: varchar({ length: 255 }).notNull(),
  comments: text(),
  description: text(),
  contactEmail: varchar('contact_email', { length: 320 }),
  faviconUrl: text('favicon_url'),
  hue: integer(),
  saturation: integer(),
  /** Tipo de plataforma (`EDITION_IDS`): define módulos, menú y pantallas. */
  edition: varchar({ length: 32 }).notNull().default('todo'),
  mpAccessToken: text('mp_access_token'),
  mpRefreshToken: text('mp_refresh_token'),
  mpAccessTokenExpiresAt: timestamp('mp_access_token_expires_at', {
    withTimezone: true,
  }),
  createdByControlAdminId: uuid('created_by_control_admin_id').references(
    () => controlAdmins.id,
    { onDelete: 'set null' },
  ),
  databaseName: varchar('database_name', { length: 63 }).unique(),
  plan: tenantPlan().notNull().default('free'),
  status: tenantStatus().notNull().default('provisioning'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

/** Subdominios anteriores de cada plataforma: redirigen durante un tiempo tras el cambio. */
export const tenantSlugAliases = pgTable(
  'tenant_slug_aliases',
  {
    slug: varchar({ length: 63 }).primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('tenant_slug_aliases_tenant_id_idx').on(table.tenantId)],
);

/** Etiquetas personales: solo las ve y usa el administrador que las creó. */
export const tenantTags = pgTable(
  'tenant_tags',
  {
    id: uuid().primaryKey().defaultRandom(),
    controlAdminId: uuid('control_admin_id')
      .notNull()
      .references(() => controlAdmins.id, { onDelete: 'cascade' }),
    name: varchar({ length: 50 }).notNull(),
    color: varchar({ length: 7 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('tenant_tags_admin_name_unique').on(
      table.controlAdminId,
      sql`lower(${table.name})`,
    ),
  ],
);

export const tenantTagAssignments = pgTable(
  'tenant_tag_assignments',
  {
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tenantTags.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tagId, table.tenantId] }),
    index('tenant_tag_assignments_tenant_id_idx').on(table.tenantId),
  ],
);

/** Intentos fallidos de login por usuario del panel, para frenar la fuerza bruta. */
export const controlLoginAttempts = pgTable('login_attempts', {
  username: varchar({ length: 100 }).primaryKey(),
  failedCount: integer('failed_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastFailedAt: timestamp('last_failed_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * En la interfaz, "roles de plataforma": al crear una plataforma se copian
 * a su base como roles propios. Los permisos son claves del catálogo de
 * `@/lib/rbac/permissions`; se vuelven a validar al aplicarlas.
 */
export const roleTemplates = pgTable(
  'role_templates',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: varchar({ length: 60 }).notNull(),
    description: varchar({ length: 240 }),
    permissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('role_templates_name_unique').on(sql`lower(${table.name})`),
  ],
);

/** En la interfaz, "plantilla": grupo de roles de plataforma que se elige de una vez. */
export const rolePackages = pgTable(
  'role_packages',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: varchar({ length: 60 }).notNull(),
    description: varchar({ length: 240 }),
    /** La plantilla que viene elegida al crear una plataforma. Hay una o ninguna. */
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('role_packages_name_unique').on(sql`lower(${table.name})`),
    uniqueIndex('role_packages_single_default')
      .on(table.isDefault)
      .where(sql`${table.isDefault}`),
  ],
);

export const rolePackageTemplates = pgTable(
  'role_package_templates',
  {
    packageId: uuid('package_id')
      .notNull()
      .references(() => rolePackages.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => roleTemplates.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.packageId, table.templateId] }),
    index('role_package_templates_template_id_idx').on(table.templateId),
  ],
);

/** Roles de plataforma elegidos al crear cada una: se reusan al reintentar. */
export const tenantInitialRoles = pgTable(
  'tenant_initial_roles',
  {
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => roleTemplates.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.templateId] }),
    index('tenant_initial_roles_template_id_idx').on(table.templateId),
  ],
);

export const controlRolesRelations = relations(controlRoles, ({ many }) => ({
  permissions: many(controlRolePermissions),
  admins: many(controlAdmins),
}));

export const controlRolePermissionsRelations = relations(
  controlRolePermissions,
  ({ one }) => ({
    role: one(controlRoles, {
      fields: [controlRolePermissions.roleId],
      references: [controlRoles.id],
    }),
  }),
);

export const controlAdminsRelations = relations(controlAdmins, ({ one }) => ({
  role: one(controlRoles, {
    fields: [controlAdmins.roleId],
    references: [controlRoles.id],
  }),
}));
