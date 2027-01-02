import {
  pgTable,
  index,
  foreignKey,
  uuid,
  timestamp,
  varchar,
  text,
  integer,
  uniqueIndex,
  doublePrecision,
  boolean,
  numeric,
  serial,
  primaryKey,
  pgEnum,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const inviteCondition = pgEnum('InviteCondition', [
  'TRADITIONAL',
  'INVITATION',
  'SIMPLE',
]);
export const role = pgEnum('Role', [
  'ADMIN',
  'TICKETING',
  'ORGANIZER',
  'CHIEF_ORGANIZER',
  'CONTROL_TICKETING',
]);
export const ticketGroupStatus = pgEnum('TicketGroupStatus', [
  'BOOKED',
  'PAID',
  'FREE',
]);
export const paymentMethod = pgEnum('PaymentMethod', [
  'MERCADO_PAGO',
  'TRANSFER',
  'ON_SITE',
  'TALO',
  'PAYPAL',
]);
export const ticketTypeCategory = pgEnum('TicketTypeCategory', [
  'FREE',
  'PAID',
  'TABLE',
]);
export const withdrawalStatus = pgEnum('WithdrawalStatus', [
  'PENDING_REFUND',
  'REFUNDED',
]);

export const emittedTicketScan = pgTable(
  'emittedTicketScan',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    emittedTicketId: uuid().notNull(),
    scannedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    scannedByUserId: uuid(),
  },
  (table) => [
    index('emittedTicketScan_emittedTicketId_idx').using(
      'btree',
      table.emittedTicketId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.emittedTicketId],
      foreignColumns: [emittedTicket.id],
      name: 'emittedTicketScan_emittedTicketId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.scannedByUserId],
      foreignColumns: [user.id],
      name: 'emittedTicketScan_scannedByUserId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

export const ticketType = pgTable(
  'ticketType',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    description: text().notNull(),
    price: doublePrecision(),
    maxAvailable: integer().notNull(),
    maxPerPurchase: integer().notNull(),
    category: ticketTypeCategory().notNull(),
    maxSellDate: timestamp({ withTimezone: true, mode: 'string' }),
    visibleInWeb: boolean().default(true).notNull(),
    scanLimit: timestamp({ withTimezone: true, mode: 'string' }),
    eventId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    lowStockThreshold: integer(),
    imageUrl: text(),
    slug: text()
      .default(sql`upper(substr(md5((random())::text), 1, 6))`)
      .notNull(),
    startingDate: timestamp({ withTimezone: true, mode: 'string' }),
    sortOrder: integer().default(0).notNull(),
    allowMultipleScans: boolean().default(false).notNull(),
  },
  (table) => [
    uniqueIndex('ticketType_eventId_slug_key').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.slug.asc().nullsLast().op('text_ops'),
    ),
    index('ticketType_eventId_sortOrder_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.sortOrder.asc().nullsLast().op('int4_ops'),
    ),
    uniqueIndex('ticketType_eventId_sortOrder_key').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.sortOrder.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'ticketType_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const emittedTicket = pgTable(
  'emittedTicket',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    fullName: text().notNull(),
    dni: text().notNull(),
    mail: text().notNull(),
    gender: text().notNull(),
    phoneNumber: text().notNull(),
    instagram: text(),
    birthDate: text().notNull(),
    paidOnLocation: boolean().default(false).notNull(),
    scanned: boolean().default(false).notNull(),
    scannedAt: timestamp({ withTimezone: true, mode: 'string' }),
    scannedByUserId: uuid(),
    ticketTypeId: uuid().notNull(),
    ticketGroupId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    eventId: uuid().notNull(),
    slug: text().notNull(),
    shortId: integer().notNull(),
  },
  (table) => [
    index('emittedTicket_dni_createdAt_idx').using(
      'btree',
      table.dni.asc().nullsLast().op('text_ops'),
      table.createdAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    index('emittedTicket_ticketGroupId_idx').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    index('emittedTicket_ticketTypeId_idx').using(
      'btree',
      table.ticketTypeId.asc().nullsLast().op('uuid_ops'),
    ),
    uniqueIndex('emittedTicket_eventId_shortId_key').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.shortId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.scannedByUserId],
      foreignColumns: [user.id],
      name: 'emittedTicket_scannedByUserId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.ticketTypeId],
      foreignColumns: [ticketType.id],
      name: 'emittedTicket_ticketTypeId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'emittedTicket_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'emittedTicket_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
  ],
);

export const ticketGroup = pgTable(
  'ticketGroup',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    status: ticketGroupStatus().notNull(),
    amountTickets: integer().default(0).notNull(),
    eventId: uuid('event_id').notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    invitedById: uuid(),
    isOrganizerGroup: boolean().default(false).notNull(),
    invitedBySimple: text(),
    totalAmount: numeric({ precision: 14, scale: 2 }).default('0').notNull(),
    paymentMethod: paymentMethod(),
    // Cuándo se acreditó el pago: desde acá corren los 10 días del
    // arrepentimiento. Null en las compras anteriores a la columna.
    paidAt: timestamp({ withTimezone: true, mode: 'string' }),
    paymentReference: text(),
    paymentDetails: jsonb(),
  },
  (table) => [
    index('ticketGroup_paymentReference_idx').using(
      'btree',
      table.paymentReference.asc().nullsLast().op('text_ops'),
    ),
    index('ticketGroup_event_id_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
    ),
    index('ticketGroup_invitedById_idx').using(
      'btree',
      table.invitedById.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'ticketGroup_event_id_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.invitedById],
      foreignColumns: [user.id],
      name: 'ticketGroup_invitedById_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

export const location = pgTable('location', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  name: text().notNull(),
  address: text().notNull(),
  googleMapsUrl: text().notNull(),
  capacity: integer().notNull(),
  createdAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const feature = pgTable(
  'feature',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    key: text().notNull(),
    enabled: boolean().default(false).notNull(),
    value: text(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    uniqueIndex('feature_key_key').using(
      'btree',
      table.key.asc().nullsLast().op('text_ops'),
    ),
  ],
);

export const rateLimitBucket = pgTable(
  'rateLimitBucket',
  {
    key: text().primaryKey().notNull(),
    count: integer().default(0).notNull(),
    windowStart: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    index('rateLimitBucket_windowStart_idx').using(
      'btree',
      table.windowStart.asc().nullsLast().op('timestamptz_ops'),
    ),
  ],
);

export const loginAttempt = pgTable('loginAttempt', {
  username: text().primaryKey().notNull(),
  failedCount: integer().default(0).notNull(),
  lockedUntil: timestamp({ withTimezone: true, mode: 'string' }),
  lastFailedAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const taloConnection = pgTable('taloConnection', {
  id: integer().default(1).primaryKey().notNull(),
  taloUserId: text(),
  token: text(),
  accountStatus: text(),
  statusCheckedAt: timestamp({ withTimezone: true, mode: 'string' }),
  connectedAt: timestamp({ withTimezone: true, mode: 'string' }),
  pendingSince: timestamp({ withTimezone: true, mode: 'string' }),
  pendingByUserId: uuid(),
});

export const paypalSettings = pgTable('paypalSettings', {
  id: integer().default(1).primaryKey().notNull(),
  clientId: text(),
  clientSecret: text(),
  sandbox: boolean().default(false).notNull(),
  webhookId: text(),
  usdRate: numeric({ precision: 12, scale: 2 }),
  usdRateUpdatedAt: timestamp({ withTimezone: true, mode: 'string' }),
  updatedAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const paymentMethodSetting = pgTable('paymentMethodSetting', {
  method: paymentMethod().primaryKey().notNull(),
  enabled: boolean().default(true).notNull(),
  sortOrder: integer().default(0).notNull(),
  updatedAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const paymentSettings = pgTable('paymentSettings', {
  id: integer().default(1).primaryKey().notNull(),
  transferAlias: text(),
  updatedAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const event = pgTable(
  'event',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    description: text().notNull(),
    coverImageUrl: text().notNull(),
    slug: text().notNull(),
    startingDate: timestamp({ withTimezone: true, mode: 'string' }),
    endingDate: timestamp({ withTimezone: true, mode: 'string' }),
    minAge: integer(),
    isDeleted: boolean().default(false).notNull(),
    isActive: boolean().default(false).notNull(),
    isBlocked: boolean().default(false).notNull(),
    locationId: uuid(),
    categoryId: uuid(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    inviteCondition: inviteCondition().default('TRADITIONAL').notNull(),
    extraTicketData: boolean().default(true).notNull(),
    emailNotification: text(),
    serviceFee: doublePrecision(),
    ticketSlugVisibleInPdf: boolean().default(false).notNull(),
    folderId: uuid(),
    hasSimpleInvitation: boolean().default(false).notNull(),
    descriptionTitleVisible: boolean().default(true).notNull(),
    videoUrl: text(),
    sortOrder: integer(),
    allowContactScan: boolean().default(false).notNull(),
    version: integer().default(0).notNull(),
    ticketPdfTemplate: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.locationId],
      foreignColumns: [location.id],
      name: 'event_locationId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [eventCategory.id],
      name: 'event_categoryId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.folderId],
      foreignColumns: [eventFolder.id],
      name: 'event_folderId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

export const eventCategory = pgTable('eventCategory', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  name: text().notNull(),
  createdAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  isActive: boolean().default(false).notNull(),
  sortOrder: integer().default(0).notNull(),
});

export const session = pgTable(
  'session',
  {
    sessionToken: text().notNull(),
    userId: uuid().notNull(),
    expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    id: uuid().defaultRandom().primaryKey().notNull(),
  },
  (table) => [
    uniqueIndex('session_sessionToken_key').using(
      'btree',
      table.sessionToken.asc().nullsLast().op('text_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'session_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const user = pgTable(
  'user',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    password: text().notNull(),
    email: text().notNull(),
    emailVerified: timestamp({ withTimezone: true, mode: 'string' }),
    image: text(),
    fullName: text().notNull(),
    role: role().notNull(),
    accessRoleId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    birthDate: text().notNull(),
    code: text()
      .default(sql`upper(substr(md5((random())::text), 1, 6))`)
      .notNull(),
    dni: text().notNull(),
    gender: text().notNull(),
    phoneNumber: text().notNull(),
    instagram: text(),
    shortId: serial().notNull(),
    chiefOrganizerId: uuid(),
    mercadopago: text(),
  },
  (table) => [
    index('user_code_idx').using(
      'btree',
      table.code.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('user_code_key').using(
      'btree',
      table.code.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('user_dni_key').using(
      'btree',
      table.dni.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('user_email_key').using(
      'btree',
      table.email.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('user_name_key').using(
      'btree',
      table.name.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('user_shortId_key').using(
      'btree',
      table.shortId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.chiefOrganizerId],
      foreignColumns: [table.id],
      name: 'user_chiefOrganizerId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    index('user_accessRoleId_idx').using(
      'btree',
      table.accessRoleId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.accessRoleId],
      foreignColumns: [accessRole.id],
      name: 'user_accessRoleId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
  ],
);

export const accessRole = pgTable(
  'accessRole',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    description: text(),
    baseRole: role().notNull(),
    isSystem: boolean().default(false).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    uniqueIndex('accessRole_name_key').using(
      'btree',
      table.name.asc().nullsLast().op('text_ops'),
    ),
  ],
);

export const accessRolePermission = pgTable(
  'accessRolePermission',
  {
    roleId: uuid().notNull(),
    permission: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.roleId],
      foreignColumns: [accessRole.id],
      name: 'accessRolePermission_roleId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.roleId, table.permission],
      name: 'accessRolePermission_pkey',
    }),
  ],
);

export const tag = pgTable(
  'tag',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    createdById: uuid().notNull(),
  },
  (table) => [
    index('tag_createdById_idx').using(
      'btree',
      table.createdById.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.createdById],
      foreignColumns: [user.id],
      name: 'tag_createdById_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const eventFolder = pgTable('eventFolder', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  name: text().notNull(),
  color: text().notNull(),
  createdAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const userEventListOrder = pgTable(
  'userEventListOrder',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    userId: uuid().notNull(),
    scope: text().notNull(),
    containerKey: text().notNull(),
    itemKind: text().notNull(),
    itemId: uuid().notNull(),
    position: integer().notNull(),
  },
  (table) => [
    uniqueIndex('userEventListOrder_identity_key').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.scope.asc().nullsLast().op('text_ops'),
      table.containerKey.asc().nullsLast().op('text_ops'),
      table.itemKind.asc().nullsLast().op('text_ops'),
      table.itemId.asc().nullsLast().op('uuid_ops'),
    ),
    index('userEventListOrder_userId_scope_idx').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.scope.asc().nullsLast().op('text_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'userEventListOrder_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const eventQuestion = pgTable(
  'eventQuestion',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    text: text().notNull(),
    sortOrder: integer().default(0).notNull(),
    isDeleted: boolean().default(false).notNull(),
    eventId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    isRequired: boolean().default(true).notNull(),
  },
  (table) => [
    index('eventQuestion_eventId_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'eventQuestion_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const ticketGroupAnswer = pgTable(
  'ticketGroupAnswer',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    answer: text().notNull(),
    questionId: uuid().notNull(),
    ticketGroupId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    index('ticketGroupAnswer_questionId_idx').using(
      'btree',
      table.questionId.asc().nullsLast().op('uuid_ops'),
    ),
    index('ticketGroupAnswer_ticketGroupId_idx').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.questionId],
      foreignColumns: [eventQuestion.id],
      name: 'ticketGroupAnswer_questionId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'ticketGroupAnswer_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

export const eventXUser = pgTable(
  '_EVENT_X_USER',
  {
    a: uuid('A').notNull(),
    b: uuid('B').notNull(),
  },
  (table) => [
    index().using('btree', table.b.asc().nullsLast().op('uuid_ops')),
    foreignKey({
      columns: [table.a],
      foreignColumns: [event.id],
      name: '_EVENT_X_USER_A_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.b],
      foreignColumns: [user.id],
      name: '_EVENT_X_USER_B_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({ columns: [table.a, table.b], name: '_EVENT_X_USER_AB_pkey' }),
  ],
);

export const userXTag = pgTable(
  '_USER_X_TAG',
  {
    a: uuid('A').notNull(),
    b: uuid('B').notNull(),
  },
  (table) => [
    index().using('btree', table.b.asc().nullsLast().op('uuid_ops')),
    foreignKey({
      columns: [table.a],
      foreignColumns: [tag.id],
      name: '_USER_X_TAG_A_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.b],
      foreignColumns: [user.id],
      name: '_USER_X_TAG_B_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({ columns: [table.a, table.b], name: '_USER_X_TAG_AB_pkey' }),
  ],
);

export const ticketTypeXOrganizers = pgTable(
  '_TICKET_TYPE_X_ORGANIZERS',
  {
    a: uuid('A').notNull(),
    b: uuid('B').notNull(),
  },
  (table) => [
    index().using('btree', table.b.asc().nullsLast().op('uuid_ops')),
    foreignKey({
      columns: [table.a],
      foreignColumns: [ticketType.id],
      name: '_TICKET_TYPE_X_ORGANIZERS_A_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.b],
      foreignColumns: [user.id],
      name: '_TICKET_TYPE_X_ORGANIZERS_B_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.a, table.b],
      name: '_TICKET_TYPE_X_ORGANIZERS_AB_pkey',
    }),
  ],
);

export const verificationToken = pgTable(
  'verificationToken',
  {
    identifier: text().notNull(),
    token: text().notNull(),
    expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.identifier, table.token],
      name: 'verificationToken_pkey',
    }),
  ],
);

export const ticketTypePerGroup = pgTable(
  'ticketTypePerGroup',
  {
    amount: integer().notNull(),
    ticketTypeId: uuid().notNull(),
    ticketGroupId: uuid().notNull(),
  },
  (table) => [
    index('ticketTypePerGroup_ticketGroupId_idx').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.ticketTypeId],
      foreignColumns: [ticketType.id],
      name: 'ticketTypePerGroup_ticketTypeId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'ticketTypePerGroup_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.ticketTypeId, table.ticketGroupId],
      name: 'ticketTypePerGroup_pkey',
    }),
  ],
);

export const eventXorganizer = pgTable(
  'eventXOrganizer',
  {
    eventId: uuid().notNull(),
    organizerId: uuid().notNull(),
    discountPercentage: integer(),
    ticketAmount: integer(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    index('eventXOrganizer_organizerId_idx').using(
      'btree',
      table.organizerId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'eventXOrganizer_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
    foreignKey({
      columns: [table.organizerId],
      foreignColumns: [user.id],
      name: 'eventXOrganizer_organizerId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.eventId, table.organizerId],
      name: 'eventXOrganizer_pkey',
    }),
  ],
);

export const ticketXorganizer = pgTable(
  'ticketXOrganizer',
  {
    ticketId: uuid(),
    organizerId: uuid().notNull(),
    ticketGroupId: uuid(),
    eventId: uuid().notNull(),
    code: text()
      .default(sql`upper(substr(md5((random())::text), 1, 6))`)
      .notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    shortId: integer().notNull(),
    shared: boolean().default(false).notNull(),
    sharedWith: text(),
  },
  (table) => [
    index('ticketXOrganizer_ticketGroupId_idx').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    index('ticketXOrganizer_code_idx').using(
      'btree',
      table.code.asc().nullsLast().op('text_ops'),
    ),
    uniqueIndex('ticketXOrganizer_eventId_shortId_key').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.shortId.asc().nullsLast().op('int4_ops'),
    ),
    index('ticketXOrganizer_organizerId_idx').using(
      'btree',
      table.organizerId.asc().nullsLast().op('uuid_ops'),
    ),
    uniqueIndex('ticketXOrganizer_ticketId_key').using(
      'btree',
      table.ticketId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.ticketId],
      foreignColumns: [emittedTicket.id],
      name: 'ticketXOrganizer_ticketId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'ticketXOrganizer_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'ticketXOrganizer_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
    foreignKey({
      columns: [table.organizerId],
      foreignColumns: [user.id],
      name: 'ticketXOrganizer_organizerId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.eventId, table.code],
      name: 'ticketXOrganizer_pkey',
    }),
  ],
);

export const authenticator = pgTable(
  'authenticator',
  {
    credentialId: text().notNull(),
    userId: uuid().notNull(),
    providerAccountId: text().notNull(),
    credentialPublicKey: text().notNull(),
    counter: integer().notNull(),
    credentialDeviceType: text().notNull(),
    credentialBackedUp: boolean().notNull(),
    transports: text(),
  },
  (table) => [
    uniqueIndex('authenticator_credentialID_key').using(
      'btree',
      table.credentialId.asc().nullsLast().op('text_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'authenticator_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.credentialId, table.userId],
      name: 'authenticator_pkey',
    }),
  ],
);

export const account = pgTable(
  'account',
  {
    userId: uuid().notNull(),
    type: text().notNull(),
    provider: text().notNull(),
    providerAccountId: text().notNull(),
    refreshToken: text('refresh_token'),
    accessToken: text('access_token'),
    expiresAt: integer('expires_at'),
    tokenType: text('token_type'),
    scope: text(),
    idToken: text('id_token'),
    sessionState: text('session_state'),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'account_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.provider, table.providerAccountId],
      name: 'account_pkey',
    }),
  ],
);

/** Modo del escáner por evento. Sin fila, el evento escanea como siempre. */
export const eventScannerConfig = pgTable(
  'eventScannerConfig',
  {
    eventId: uuid().primaryKey().notNull(),
    mode: text().default('off').notNull(),
    maxStaleSeconds: integer().default(60).notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedByUserId: uuid(),
  },
  (table) => [
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'eventScannerConfig_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

/** Escaneos decididos en un celular que llegaron al servidor (idempotencia y auditoría). */
export const scanReceipt = pgTable(
  'scanReceipt',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    clientScanId: uuid().notNull(),
    eventId: uuid(),
    emittedTicketId: uuid(),
    userId: uuid(),
    deviceId: text().notNull(),
    outcome: text().notNull(),
    localStatus: text().notNull(),
    clientScannedAt: timestamp({ withTimezone: true, mode: 'string' }),
    receivedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    registeredAt: timestamp({ withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('scanReceipt_clientScanId_key').using(
      'btree',
      table.clientScanId.asc().nullsLast().op('uuid_ops'),
    ),
    index('scanReceipt_eventId_receivedAt_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.receivedAt.asc().nullsLast().op('timestamptz_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'scanReceipt_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

/** Escaneo de una entrada eliminada, guardado para restaurarla. */
export type DeletedTicketScanSnapshot = {
  id: string;
  scannedAt: string;
  scannedByUserId: string | null;
};

/** Contacto agendado con una entrada eliminada, guardado para restaurarla. */
export type DeletedTicketContactSnapshot = {
  id: string;
  eventId: string;
  organizerId: string;
  scannedAt: string;
  note: string | null;
  noteUpdatedAt: string | null;
  clientScanId: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Contacto que un organizador agendó escaneando la entrada en su stand
 * (ferias y exposiciones). No es un ingreso: no toca `emittedTicket.scanned`
 * ni `emittedTicketScan`.
 */
export const organizerContact = pgTable(
  'organizerContact',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    /** Null en los agendados con un QR de contacto (sin ticket ni evento). */
    emittedTicketId: uuid(),
    eventId: uuid(),
    organizerId: uuid().notNull(),
    scannedAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
    note: text(),
    noteUpdatedAt: timestamp({ withTimezone: true, mode: 'string' }),
    clientScanId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    /** 'ticket' (escaneó el ticket) o 'card' (escaneó un QR de contacto). */
    source: text().default('ticket').notNull(),
    /** Datos del QR de contacto; los de un ticket salen del ticket. */
    fullName: text(),
    phoneNumber: text(),
    mail: text(),
    instagram: text(),
    /** Teléfono (dígitos) y mail (minúsculas): no duplicar un QR de contacto. */
    phoneKey: text(),
    mailKey: text(),
    /** ID personalizable (sólo números), único entre los contactos del organizador. */
    customId: text(),
  },
  (table) => [
    uniqueIndex('organizerContact_clientScanId_key').using(
      'btree',
      table.clientScanId.asc().nullsLast().op('uuid_ops'),
    ),
    uniqueIndex('organizerContact_organizerId_phoneKey_key')
      .using(
        'btree',
        table.organizerId.asc().nullsLast().op('uuid_ops'),
        table.phoneKey.asc().nullsLast().op('text_ops'),
      )
      .where(sql`"phoneKey" IS NOT NULL`),
    uniqueIndex('organizerContact_organizerId_mailKey_key')
      .using(
        'btree',
        table.organizerId.asc().nullsLast().op('uuid_ops'),
        table.mailKey.asc().nullsLast().op('text_ops'),
      )
      .where(sql`"mailKey" IS NOT NULL`),
    uniqueIndex('organizerContact_organizerId_customId_key')
      .using(
        'btree',
        table.organizerId.asc().nullsLast().op('uuid_ops'),
        table.customId.asc().nullsLast().op('text_ops'),
      )
      .where(sql`"customId" IS NOT NULL`),
    uniqueIndex('organizerContact_organizerId_emittedTicketId_key').using(
      'btree',
      table.organizerId.asc().nullsLast().op('uuid_ops'),
      table.emittedTicketId.asc().nullsLast().op('uuid_ops'),
    ),
    index('organizerContact_organizerId_scannedAt_idx').using(
      'btree',
      table.organizerId.asc().nullsLast().op('uuid_ops'),
      table.scannedAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    index('organizerContact_emittedTicketId_idx').using(
      'btree',
      table.emittedTicketId.asc().nullsLast().op('uuid_ops'),
    ),
    index('organizerContact_eventId_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.emittedTicketId],
      foreignColumns: [emittedTicket.id],
      name: 'organizerContact_emittedTicketId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'organizerContact_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.organizerId],
      foreignColumns: [user.id],
      name: 'organizerContact_organizerId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

/** Enlace del usuario (hasta 5) que aparece en su barra de arriba. */
export const userLink = pgTable(
  'userLink',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    userId: uuid().notNull(),
    url: text().notNull(),
    /** Nombre que puso el usuario; si no hay, se muestra title o el dominio. */
    label: text(),
    /** <title> de la página, leído al guardar. */
    title: text(),
    /** Ícono del sitio como data URL, leído al guardar. */
    icon: text(),
    /** Cuándo se buscó el ícono por última vez (null: todavía no se buscó). */
    iconCheckedAt: timestamp({ withTimezone: true, mode: 'string' }),
    position: integer().default(0).notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    index('userLink_userId_position_idx').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.position.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'userLink_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

/** Columna de la Mesa de Trabajo (Marketing). */
export const marketingStage = pgTable('marketingStage', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  name: text().notNull(),
  /** Clave de la paleta de la app (src/lib/marketing/workboard.ts). */
  color: text().default('slate').notNull(),
  position: integer().default(0).notNull(),
  createdAt: timestamp({ withTimezone: true, mode: 'string' })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

/** Persona de la base de datos (un DNI) en la Mesa de Trabajo. */
export const marketingContact = pgTable(
  'marketingContact',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    dni: text().notNull(),
    /**
     * Copia de los datos al agregarla: se muestran los de su último ticket, y
     * éstos si ya no le queda ninguno.
     */
    fullName: text().notNull(),
    mail: text().notNull(),
    phoneNumber: text().notNull(),
    instagram: text(),
    stageId: uuid().notNull(),
    /** Quién se ocupa del contacto. */
    assigneeId: uuid(),
    stageChangedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    /** Fuera del tablero, sin perder etapa, grupos, notas ni historial. */
    archivedAt: timestamp({ withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('marketingContact_dni_key').using(
      'btree',
      table.dni.asc().nullsLast().op('text_ops'),
    ),
    index('marketingContact_stageId_stageChangedAt_idx').using(
      'btree',
      table.stageId.asc().nullsLast().op('uuid_ops'),
      table.stageChangedAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    foreignKey({
      columns: [table.stageId],
      foreignColumns: [marketingStage.id],
      name: 'marketingContact_stageId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('restrict'),
    index('marketingContact_active_idx')
      .using(
        'btree',
        table.stageId.asc().nullsLast().op('uuid_ops'),
        table.stageChangedAt.desc().nullsFirst().op('timestamptz_ops'),
      )
      .where(sql`"archivedAt" IS NULL`),
    index('marketingContact_archived_idx')
      .using(
        'btree',
        table.archivedAt.desc().nullsFirst().op('timestamptz_ops'),
        table.id.desc().nullsFirst().op('uuid_ops'),
      )
      .where(sql`"archivedAt" IS NOT NULL`),
    index('marketingContact_assigneeId_idx').using(
      'btree',
      table.assigneeId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.assigneeId],
      foreignColumns: [user.id],
      name: 'marketingContact_assigneeId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

/** Grupo de contactos de la Mesa de Trabajo, compartido por la productora. */
export const marketingGroup = pgTable(
  'marketingGroup',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    name: text().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  () => [
    uniqueIndex('marketingGroup_name_key').using('btree', sql`lower(name)`),
  ],
);

export const marketingContactXGroup = pgTable(
  'marketingContactXGroup',
  {
    contactId: uuid().notNull(),
    groupId: uuid().notNull(),
  },
  (table) => [
    index('marketingContactXGroup_groupId_idx').using(
      'btree',
      table.groupId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.contactId],
      foreignColumns: [marketingContact.id],
      name: 'marketingContactXGroup_contactId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.groupId],
      foreignColumns: [marketingGroup.id],
      name: 'marketingContactXGroup_groupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    primaryKey({
      columns: [table.contactId, table.groupId],
      name: 'marketingContactXGroup_pkey',
    }),
  ],
);

/** Historial de un contacto: cuándo entró, cada cambio de etapa y las notas. */
export const marketingActivity = pgTable(
  'marketingActivity',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    contactId: uuid().notNull(),
    kind: text()
      .$type<
        'added' | 'moved' | 'note' | 'assigned' | 'archived' | 'restored'
      >()
      .notNull(),
    /** La nota o, en 'assigned', el nombre del responsable (null: ninguno). */
    note: text(),
    /** Nombres y no ids: se entiende aunque la etapa ya no exista. */
    fromStage: text(),
    toStage: text(),
    authorId: uuid(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  },
  (table) => [
    index('marketingActivity_contactId_createdAt_idx').using(
      'btree',
      table.contactId.asc().nullsLast().op('uuid_ops'),
      table.createdAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    index('marketingActivity_authorId_idx').using(
      'btree',
      table.authorId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.contactId],
      foreignColumns: [marketingContact.id],
      name: 'marketingActivity_contactId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.authorId],
      foreignColumns: [user.id],
      name: 'marketingActivity_authorId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

/** Mesa de Trabajo: el mensaje con el que cada usuario abre WhatsApp. */
export const marketingWhatsappMessage = pgTable(
  'marketingWhatsappMessage',
  {
    userId: uuid().primaryKey().notNull(),
    message: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [user.id],
      name: 'marketingWhatsappMessage_userId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
  ],
);

/** Código de invitación de una entrada eliminada, guardado para restaurarla. */
export type DeletedTicketInvitationSnapshot = {
  organizerId: string;
  ticketGroupId: string | null;
  code: string;
  shortId: number;
  createdAt: string;
  shared: boolean;
  sharedWith: string | null;
  /** Código nuevo que recibió el organizador al eliminarla. */
  replacementCode?: string | null;
};

/**
 * Papelera de entradas: una entrada eliminada se mueve acá con el motivo. Ya
 * no se escanea ni cuenta en tablas, estadísticas ni cupo; el escáner la busca
 * acá para mostrar el motivo. Restaurarla la devuelve con el mismo id (QR).
 */
export const deletedEmittedTicket = pgTable(
  'deletedEmittedTicket',
  {
    id: uuid().primaryKey().notNull(),
    fullName: text().notNull(),
    dni: text().notNull(),
    mail: text().notNull(),
    gender: text().notNull(),
    phoneNumber: text().notNull(),
    instagram: text(),
    birthDate: text().notNull(),
    slug: text().notNull(),
    paidOnLocation: boolean().default(false).notNull(),
    scanned: boolean().default(false).notNull(),
    scannedAt: timestamp({ withTimezone: true, mode: 'string' }),
    scannedByUserId: uuid(),
    ticketTypeId: uuid().notNull(),
    ticketGroupId: uuid().notNull(),
    eventId: uuid().notNull(),
    shortId: integer().notNull(),
    createdAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
    scans: jsonb()
      .$type<DeletedTicketScanSnapshot[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    invitation: jsonb().$type<DeletedTicketInvitationSnapshot | null>(),
    contacts: jsonb()
      .$type<DeletedTicketContactSnapshot[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    deletionReason: text().notNull(),
    deletedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    deletedByUserId: uuid(),
  },
  (table) => [
    index('deletedEmittedTicket_eventId_deletedAt_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
      table.deletedAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    index('deletedEmittedTicket_ticketGroupId_idx').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    index('deletedEmittedTicket_ticketTypeId_idx').using(
      'btree',
      table.ticketTypeId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'deletedEmittedTicket_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'deletedEmittedTicket_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.ticketTypeId],
      foreignColumns: [ticketType.id],
      name: 'deletedEmittedTicket_ticketTypeId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('cascade'),
    foreignKey({
      columns: [table.deletedByUserId],
      foreignColumns: [user.id],
      name: 'deletedEmittedTicket_deletedByUserId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);

/**
 * Botón de arrepentimiento (Disp. SSDCyLC 954/2025): el comprador revoca una
 * compra paga. Las entradas pasan a la papelera en el momento y la Productora
 * le transfiere el dinero a la cuenta que cargó. Copia los datos de la compra para que el trámite
 * quede aunque se borre.
 */
export const withdrawalRequest = pgTable(
  'withdrawalRequest',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    /** Número de trámite correlativo: ARR-000123. */
    number: serial().notNull(),
    ticketGroupId: uuid(),
    eventId: uuid(),
    eventName: text().notNull(),
    ticketCount: integer().notNull(),
    fullName: text().notNull(),
    mail: text().notNull(),
    dni: text().notNull(),
    /** Total a devolver, cargo por servicio incluido. */
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    serviceFeeAmount: numeric({ precision: 14, scale: 2 })
      .default('0')
      .notNull(),
    paymentMethod: paymentMethod(),
    paidAt: timestamp({ withTimezone: true, mode: 'string' }),
    /** CBU, CVU o alias que cargó el comprador para la transferencia. */
    refundAccount: text().notNull(),
    status: withdrawalStatus().default('PENDING_REFUND').notNull(),
    requestedAt: timestamp({ withTimezone: true, mode: 'string' })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    refundedAt: timestamp({ withTimezone: true, mode: 'string' }),
    refundedByUserId: uuid(),
  },
  (table) => [
    uniqueIndex('withdrawalRequest_number_key').using(
      'btree',
      table.number.asc().nullsLast().op('int4_ops'),
    ),
    uniqueIndex('withdrawalRequest_ticketGroupId_key').using(
      'btree',
      table.ticketGroupId.asc().nullsLast().op('uuid_ops'),
    ),
    index('withdrawalRequest_status_requestedAt_idx').using(
      'btree',
      table.status.asc().nullsLast().op('enum_ops'),
      table.requestedAt.desc().nullsFirst().op('timestamptz_ops'),
    ),
    index('withdrawalRequest_eventId_idx').using(
      'btree',
      table.eventId.asc().nullsLast().op('uuid_ops'),
    ),
    index('withdrawalRequest_refundedByUserId_idx').using(
      'btree',
      table.refundedByUserId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.ticketGroupId],
      foreignColumns: [ticketGroup.id],
      name: 'withdrawalRequest_ticketGroupId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [event.id],
      name: 'withdrawalRequest_eventId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
    foreignKey({
      columns: [table.refundedByUserId],
      foreignColumns: [user.id],
      name: 'withdrawalRequest_refundedByUserId_fkey',
    })
      .onUpdate('cascade')
      .onDelete('set null'),
  ],
);
