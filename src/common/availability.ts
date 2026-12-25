import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, isNull, lte, ne, or } from 'drizzle-orm';
import type { DrizzleDB } from '../database/database.service';
import {
  blackoutPeriods,
  bookings,
  regularSchedules,
  rooms,
} from '../database/schema';
import {
  isPastStart,
  isValidCivilDate,
  isValidInterval,
  rangesOverlap,
  toMinutes,
} from './utils/time.util';

/**
 * Executor for the occupancy query: the database, a transaction handle or a
 * test stand-in all expose the same Drizzle read API.
 */
export type OccupancyExecutor = Pick<DrizzleDB, 'select'>;

/** The two-key projection every approved booking contributes to occupancy. */
export interface OccupancyInterval {
  startTime: string;
  endTime: string;
}

/** The occupancy policy for one room on one WIB civil date. */
export interface RoomOccupancy {
  room: typeof rooms.$inferSelect;
  date: string;
  dayOfWeek: number;
  isBlockedByBlackout: boolean;
  blackouts: (typeof blackoutPeriods.$inferSelect)[];
  regularSchedules: (typeof regularSchedules.$inferSelect)[];
  approvedBookings: OccupancyInterval[];
  /** Inclusive stored closure bounds the date falls inside, or null. */
  blockingClosure: (typeof blackoutPeriods.$inferSelect) | null;
}

/**
 * Row-level lock that serializes one transaction against competing writes.
 * Takes `SELECT id FROM <table> WHERE id = $1 FOR UPDATE` on the real
 * database; in-memory test stand-ins either expose `execute` or nothing, and
 * the caller's own transaction ordering stands in.
 */
export async function lockRow(
  executor: unknown,
  table: 'users' | 'rooms' | 'bookings',
  id: string,
): Promise<void> {
  const execute = (executor as { execute?: (q: unknown) => Promise<unknown> })
    ?.execute;
  if (typeof execute !== 'function') return;
  const { sql } = await import('drizzle-orm');
  const identifier = sql.raw(`"${table}"`);
  await execute.call(
    executor,
    sql`SELECT id FROM ${identifier} WHERE id = ${id} FOR UPDATE`,
  );
}

/**
 * Serializes a write that changes room occupancy (room status, class or
 * closure) against the booking policy.
 *
 * A room-scoped change locks that room; a campus-wide closure locks the
 * whole `rooms` table in id order so it cannot interleave with any per-room
 * approval. The lock is taken on the same `rooms` rows the approval path
 * locks, so a block committed before a decision is always observed.
 */
export async function lockOccupancyScope(
  executor: unknown,
  roomId: string | null,
): Promise<void> {
  const execute = (executor as { execute?: (q: unknown) => Promise<unknown> })
    ?.execute;
  if (typeof execute !== 'function') return;
  if (roomId !== null) {
    await lockRow(executor, 'rooms', roomId);
    return;
  }
  const { sql } = await import('drizzle-orm');
  await execute.call(
    executor,
    sql`SELECT id FROM "rooms" ORDER BY id FOR UPDATE`,
  );
}

/** Strict `YYYY-MM-DD` calendar date, or a 400. */
export function assertCivilDate(value: string): string {
  if (!isValidCivilDate(value)) {
    throw new BadRequestException('Invalid date, expected a real YYYY-MM-DD date');
  }
  return value;
}

/** Day-of-week for a civil date: Monday 1 through Sunday 7. */
export function civilDayOfWeek(civilDate: string): number {
  const parsed = new Date(`${civilDate}T00:00:00.000Z`);
  const day = parsed.getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * One transaction-aware occupancy query shared by the calendar, booking
 * creation and approval.
 *
 * Reads authoritative room status, active global and room closures, active
 * weekday classes and approved slots only: pending and rejected requests never
 * occupy time. Approved bookings are projected to their two time keys, so no
 * requester, purpose or evidence leaves the server through the calendar.
 */
export async function readRoomOccupancy(
  executor: OccupancyExecutor,
  roomId: string,
  civilDate: string,
  options: { excludeBookingId?: string } = {},
): Promise<RoomOccupancy> {
  const date = assertCivilDate(civilDate);

  const [room] = await executor
    .select()
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .limit(1);
  if (!room) throw new NotFoundException(`Room ${roomId} not found`);

  const dayOfWeek = civilDayOfWeek(date);
  const dayStart = new Date(`${date}T00:00:00.000Z`);
  const dayEnd = new Date(`${date}T23:59:59.999Z`);

  const [blackouts, schedules, approved] = await Promise.all([
    executor
      .select()
      .from(blackoutPeriods)
      .where(
        and(
          eq(blackoutPeriods.isActive, true),
          or(
            eq(blackoutPeriods.roomId, roomId),
            isNull(blackoutPeriods.roomId),
          ),
          lte(blackoutPeriods.startDate, dayEnd),
          gte(blackoutPeriods.endDate, dayStart),
        ),
      )
      .orderBy(asc(blackoutPeriods.startDate)),
    executor
      .select()
      .from(regularSchedules)
      .where(
        and(
          eq(regularSchedules.roomId, roomId),
          eq(regularSchedules.isActive, true),
          eq(regularSchedules.dayOfWeek, dayOfWeek),
        ),
      )
      .orderBy(asc(regularSchedules.startTime)),
    executor
      .select({
        startTime: bookings.startTime,
        endTime: bookings.endTime,
      })
      .from(bookings)
      .where(
        and(
          eq(bookings.roomId, roomId),
          eq(bookings.status, 'approved'),
          eq(bookings.bookingDate, date),
          ...(options.excludeBookingId
            ? [ne(bookings.id, options.excludeBookingId)]
            : []),
        ),
      )
      .orderBy(asc(bookings.startTime)),
  ]);

  const approvedBookings = approved.map((b) => ({
    startTime: b.startTime,
    endTime: b.endTime,
  }));

  return {
    room,
    date,
    dayOfWeek,
    isBlockedByBlackout: blackouts.length > 0,
    blackouts,
    regularSchedules: schedules,
    approvedBookings,
    blockingClosure: blackouts[0] ?? null,
  };
}

/**
 * Enforce the occupancy policy for a concrete write: the room must exist and
 * be active, the interval must be valid and inside the day, no active closure
 * may cover the date, and no active class or approved booking may overlap.
 *
 * Adjacent intervals are free of each other; `[start, end)` excludes its end.
 * `excludeBookingId` lets an approval check its own slot. A start already in
 * the past by campus time is refused for fresh commands.
 */
export async function assertSlotFree(
  executor: OccupancyExecutor,
  roomId: string,
  civilDate: string,
  startTime: string,
  endTime: string,
  excludeBookingId?: string,
  now: Date = new Date(),
): Promise<RoomOccupancy> {
  if (!isValidInterval(startTime, endTime)) {
    throw new BadRequestException(
      'startTime and endTime must be valid HH:mm with start before end',
    );
  }
  if (isPastStart(civilDate, startTime, now)) {
    throw new BadRequestException(
      `startTime ${startTime} on ${civilDate} (Asia/Jakarta) is already past`,
    );
  }
  const occupancy = await readRoomOccupancy(executor, roomId, civilDate, {
    excludeBookingId,
  });
  if (!occupancy.room.isActive) {
    throw new ConflictException(
      `Room ${occupancy.room.name} is currently inactive`,
    );
  }
  const blocking = occupancy.blockingClosure;
  if (blocking) {
    throw new ConflictException(`Room is blocked by blackout: ${blocking.title}`);
  }

  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  for (const schedule of occupancy.regularSchedules) {
    if (
      rangesOverlap(
        start,
        end,
        toMinutes(schedule.startTime),
        toMinutes(schedule.endTime),
      )
    ) {
      throw new ConflictException(
        `Conflicts with regular class ${schedule.courseCode} (${schedule.startTime}-${schedule.endTime})`,
      );
    }
  }

  // Occupancy already excludes the booking being approved (if any).
  for (const booking of occupancy.approvedBookings) {
    if (
      rangesOverlap(
        start,
        end,
        toMinutes(booking.startTime),
        toMinutes(booking.endTime),
      )
    ) {
      throw new ConflictException(
        `Conflicts with approved booking (${booking.startTime}-${booking.endTime})`,
      );
    }
  }

  return occupancy;
}
