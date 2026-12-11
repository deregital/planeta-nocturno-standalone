import { relations } from 'drizzle-orm/relations';
import {
  emittedTicket,
  emittedTicketScan,
  user,
  event,
  ticketType,
  ticketGroup,
  location,
  eventCategory,
  eventFolder,
  session,
  tag,
  eventQuestion,
  ticketGroupAnswer,
  eventXUser,
  userXTag,
  ticketTypeXOrganizers,
  ticketTypePerGroup,
  eventXorganizer,
  ticketXorganizer,
  authenticator,
  account,
  accessRole,
  accessRolePermission,
  userEventListOrder,
  userLink,
  withdrawalRequest,
} from './schema';

export const emittedTicketScanRelations = relations(
  emittedTicketScan,
  ({ one }) => ({
    emittedTicket: one(emittedTicket, {
      fields: [emittedTicketScan.emittedTicketId],
      references: [emittedTicket.id],
    }),
    user: one(user, {
      fields: [emittedTicketScan.scannedByUserId],
      references: [user.id],
    }),
  }),
);

export const emittedTicketRelations = relations(
  emittedTicket,
  ({ one, many }) => ({
    emittedTicketScans: many(emittedTicketScan),
    user: one(user, {
      fields: [emittedTicket.scannedByUserId],
      references: [user.id],
    }),
    ticketType: one(ticketType, {
      fields: [emittedTicket.ticketTypeId],
      references: [ticketType.id],
    }),
    ticketGroup: one(ticketGroup, {
      fields: [emittedTicket.ticketGroupId],
      references: [ticketGroup.id],
    }),
    event: one(event, {
      fields: [emittedTicket.eventId],
      references: [event.id],
    }),
    ticketXorganizers: many(ticketXorganizer),
  }),
);

export const userRelations = relations(user, ({ one, many }) => ({
  emittedTicketScans: many(emittedTicketScan),
  emittedTickets: many(emittedTicket),
  ticketGroups: many(ticketGroup),
  sessions: many(session),
  user: one(user, {
    fields: [user.chiefOrganizerId],
    references: [user.id],
    relationName: 'user_chiefOrganizerId_user_id',
  }),
  users: many(user, {
    relationName: 'user_chiefOrganizerId_user_id',
  }),
  accessRole: one(accessRole, {
    fields: [user.accessRoleId],
    references: [accessRole.id],
  }),
  tags: many(tag),
  eventXUsers: many(eventXUser),
  userXTags: many(userXTag),
  ticketTypeXOrganizers: many(ticketTypeXOrganizers),
  eventXorganizers: many(eventXorganizer),
  ticketXorganizers: many(ticketXorganizer),
  authenticators: many(authenticator),
  accounts: many(account),
  eventListOrders: many(userEventListOrder),
  links: many(userLink),
}));

export const userLinkRelations = relations(userLink, ({ one }) => ({
  user: one(user, {
    fields: [userLink.userId],
    references: [user.id],
  }),
}));

export const ticketTypeRelations = relations(ticketType, ({ one, many }) => ({
  event: one(event, {
    fields: [ticketType.eventId],
    references: [event.id],
  }),
  emittedTickets: many(emittedTicket),
  ticketTypeXOrganizers: many(ticketTypeXOrganizers),
  ticketTypePerGroups: many(ticketTypePerGroup),
}));

export const eventRelations = relations(event, ({ one, many }) => ({
  ticketTypes: many(ticketType),
  emittedTickets: many(emittedTicket),
  ticketGroups: many(ticketGroup),
  location: one(location, {
    fields: [event.locationId],
    references: [location.id],
  }),
  eventCategory: one(eventCategory, {
    fields: [event.categoryId],
    references: [eventCategory.id],
  }),
  eventFolder: one(eventFolder, {
    fields: [event.folderId],
    references: [eventFolder.id],
  }),
  eventQuestions: many(eventQuestion),
  eventXUsers: many(eventXUser),
  eventXorganizers: many(eventXorganizer),
  ticketXorganizers: many(ticketXorganizer),
}));

export const ticketGroupRelations = relations(ticketGroup, ({ one, many }) => ({
  emittedTickets: many(emittedTicket),
  event: one(event, {
    fields: [ticketGroup.eventId],
    references: [event.id],
  }),
  user: one(user, {
    fields: [ticketGroup.invitedById],
    references: [user.id],
  }),
  ticketGroupAnswers: many(ticketGroupAnswer),
  ticketTypePerGroups: many(ticketTypePerGroup),
  ticketXorganizers: many(ticketXorganizer),
  withdrawal: one(withdrawalRequest),
}));

export const withdrawalRequestRelations = relations(
  withdrawalRequest,
  ({ one }) => ({
    ticketGroup: one(ticketGroup, {
      fields: [withdrawalRequest.ticketGroupId],
      references: [ticketGroup.id],
    }),
  }),
);

export const locationRelations = relations(location, ({ many }) => ({
  events: many(event),
}));

export const eventCategoryRelations = relations(eventCategory, ({ many }) => ({
  events: many(event),
}));

export const eventFolderRelations = relations(eventFolder, ({ many }) => ({
  events: many(event),
}));

export const userEventListOrderRelations = relations(
  userEventListOrder,
  ({ one }) => ({
    user: one(user, {
      fields: [userEventListOrder.userId],
      references: [user.id],
    }),
  }),
);

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const tagRelations = relations(tag, ({ one, many }) => ({
  user: one(user, {
    fields: [tag.createdById],
    references: [user.id],
  }),
  userXTags: many(userXTag),
}));

export const eventQuestionRelations = relations(
  eventQuestion,
  ({ one, many }) => ({
    event: one(event, {
      fields: [eventQuestion.eventId],
      references: [event.id],
    }),
    ticketGroupAnswers: many(ticketGroupAnswer),
  }),
);

export const ticketGroupAnswerRelations = relations(
  ticketGroupAnswer,
  ({ one }) => ({
    eventQuestion: one(eventQuestion, {
      fields: [ticketGroupAnswer.questionId],
      references: [eventQuestion.id],
    }),
    ticketGroup: one(ticketGroup, {
      fields: [ticketGroupAnswer.ticketGroupId],
      references: [ticketGroup.id],
    }),
  }),
);

export const eventXUserRelations = relations(eventXUser, ({ one }) => ({
  event: one(event, {
    fields: [eventXUser.a],
    references: [event.id],
  }),
  user: one(user, {
    fields: [eventXUser.b],
    references: [user.id],
  }),
}));

export const userXTagRelations = relations(userXTag, ({ one }) => ({
  tag: one(tag, {
    fields: [userXTag.a],
    references: [tag.id],
  }),
  user: one(user, {
    fields: [userXTag.b],
    references: [user.id],
  }),
}));

export const ticketTypeXOrganizersRelations = relations(
  ticketTypeXOrganizers,
  ({ one }) => ({
    ticketType: one(ticketType, {
      fields: [ticketTypeXOrganizers.a],
      references: [ticketType.id],
    }),
    user: one(user, {
      fields: [ticketTypeXOrganizers.b],
      references: [user.id],
    }),
  }),
);

export const ticketTypePerGroupRelations = relations(
  ticketTypePerGroup,
  ({ one }) => ({
    ticketType: one(ticketType, {
      fields: [ticketTypePerGroup.ticketTypeId],
      references: [ticketType.id],
    }),
    ticketGroup: one(ticketGroup, {
      fields: [ticketTypePerGroup.ticketGroupId],
      references: [ticketGroup.id],
    }),
  }),
);

export const eventXorganizerRelations = relations(
  eventXorganizer,
  ({ one }) => ({
    event: one(event, {
      fields: [eventXorganizer.eventId],
      references: [event.id],
    }),
    user: one(user, {
      fields: [eventXorganizer.organizerId],
      references: [user.id],
    }),
  }),
);

export const ticketXorganizerRelations = relations(
  ticketXorganizer,
  ({ one }) => ({
    emittedTicket: one(emittedTicket, {
      fields: [ticketXorganizer.ticketId],
      references: [emittedTicket.id],
    }),
    ticketGroup: one(ticketGroup, {
      fields: [ticketXorganizer.ticketGroupId],
      references: [ticketGroup.id],
    }),
    event: one(event, {
      fields: [ticketXorganizer.eventId],
      references: [event.id],
    }),
    user: one(user, {
      fields: [ticketXorganizer.organizerId],
      references: [user.id],
    }),
  }),
);

export const authenticatorRelations = relations(authenticator, ({ one }) => ({
  user: one(user, {
    fields: [authenticator.userId],
    references: [user.id],
  }),
}));

export const accessRoleRelations = relations(accessRole, ({ many }) => ({
  users: many(user),
  accessRolePermissions: many(accessRolePermission),
}));

export const accessRolePermissionRelations = relations(
  accessRolePermission,
  ({ one }) => ({
    accessRole: one(accessRole, {
      fields: [accessRolePermission.roleId],
      references: [accessRole.id],
    }),
  }),
);

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));
