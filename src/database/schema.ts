import {
  boolean,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const userRoleEnum = pgEnum('user_role', ['student', 'admin']);

export const bookingStatusEnum = pgEnum('booking_status', [
  'pending',
  'approved',
  'rejected',
]);

export const inspectionStatusEnum = pgEnum('inspection_status', [
  'pending',
  'verified',
  'flagged',
]);

export const notificationTypeEnum = pgEnum('notification_type', [
  'booking_created',
  'booking_approved',
  'booking_rejected',
  'inspection_verified',
  'inspection_flagged',
  'system',
]);

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  identityNumber: text('identity_number').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('student'),
  program: text('program'),
  unit: text('unit'),
  notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const rooms = pgTable('rooms', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  building: text('building').notNull(),
  floor: integer('floor').notNull(),
  capacity: integer('capacity').notNull(),
  facilities: jsonb('facilities').$type<string[]>().notNull().default([]),
  imageUrl: text('image_url').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  targetLayout: text('target_layout').notNull().default('Standard'),
  description: text('description').notNull().default(''),
  locationNotes: text('location_notes').notNull().default(''),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const regularSchedules = pgTable('regular_schedules', {
  id: text('id').primaryKey(),
  roomId: text('room_id')
    .notNull()
    .references(() => rooms.id, { onDelete: 'cascade' }),
  courseCode: text('course_code').notNull(),
  courseName: text('course_name').notNull(),
  lecturerName: text('lecturer_name').notNull(),
  classGroup: text('class_group').notNull(),
  dayOfWeek: integer('day_of_week').notNull(), // 1 = Monday ... 7 = Sunday
  startTime: text('start_time').notNull(), // HH:mm
  endTime: text('end_time').notNull(), // HH:mm
  semester: text('semester').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const blackoutPeriods = pgTable('blackout_periods', {
  id: text('id').primaryKey(),
  roomId: text('room_id').references(() => rooms.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  reason: text('reason').notNull(),
  startDate: timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: timestamp('end_date', { withTimezone: true }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const bookings = pgTable(
  'bookings',
  {
    id: text('id').primaryKey(),
    roomId: text('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'restrict' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookingDate: date('booking_date', { mode: 'string' }).notNull(), // YYYY-MM-DD
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    purpose: text('purpose').notNull(),
    status: bookingStatusEnum('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    beforePhotoUrl: text('before_photo_url'),
    afterPhotoUrl: text('after_photo_url'),
    predictedLayout: text('predicted_layout'),
    cvConfidence: doublePrecision('cv_confidence'),
    inspectionStatus: inspectionStatusEnum('inspection_status')
      .notNull()
      .default('pending'),
    inspectionNotes: text('inspection_notes'),
    inspectedBy: text('inspected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }),
    /**
     * Durable submission identity: the opaque `Idempotency-Key` the client
     * generated for this draft, scoped to the authenticated user. Nullable so
     * legacy rows and pre-rollout writers keep working; a non-null pair
     * `(user_id, idempotency_key)` is unique for the booking's lifetime.
     */
    idempotencyKey: text('idempotency_key'),
    /**
     * Normalized input identity of the submitted draft (room, civil date,
     * times and trimmed purpose). A retry with the same key must match it
     * exactly; a different input with the same key is a 409.
     */
    submissionFingerprint: text('submission_fingerprint'),
    /**
     * Opaque identity of the ordered before/after pair the admin displayed
     * (E1). Issued for each complete trusted pair while inspection is pending
     * and frozen once a decision is recorded. Nullable with no automatic
     * backfill: legacy rows and legacy decisions keep a null identity, and no
     * revision is ever inferred from two stored URLs.
     */
    evidenceRevision: text('evidence_revision'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userKeyUnique: uniqueIndex('bookings_user_idempotency_key_uq').on(
      table.userId,
      table.idempotencyKey,
    ),
  }),
);

export const notifications = pgTable('notifications', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  bookingId: text('booking_id').references(() => bookings.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  message: text('message').notNull(),
  type: notificationTypeEnum('type').notNull().default('system'),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export type UserRow = typeof users.$inferSelect;
export type RoomRow = typeof rooms.$inferSelect;
export type RegularScheduleRow = typeof regularSchedules.$inferSelect;
export type BlackoutPeriodRow = typeof blackoutPeriods.$inferSelect;
export type BookingRow = typeof bookings.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
