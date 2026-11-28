import {relations} from 'drizzle-orm';
import {integer, pgTable, serial, text, timestamp} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const circles = pgTable('circles', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  stateJson: text('state_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const circleMembers = pgTable('circle_members', {
  id: serial('id').primaryKey(),
  memberId: text('member_id').notNull().unique(),
  circleCode: text('circle_code')
    .references(() => circles.code)
    .notNull(),
  userUid: text('user_uid'),
  name: text('name').notNull(),
  roleLabel: text('role_label').notNull(),
  avatarColor: text('avatar_color').notNull(),
  consentStatus: text('consent_status').notNull(),
  shareDuration: text('share_duration').notNull(),
  lat: text('lat'),
  lng: text('lng'),
  accuracyMeters: integer('accuracy_meters'),
  batteryLevel: integer('battery_level'),
  isCharging: integer('is_charging'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const circlesRelations = relations(circles, ({many}) => ({
  members: many(circleMembers),
}));

export const circleMembersRelations = relations(circleMembers, ({one}) => ({
  circle: one(circles, {
    fields: [circleMembers.circleCode],
    references: [circles.code],
  }),
}));
