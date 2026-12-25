import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { ValkeyService } from '../cache/valkey.service';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import {
  assertCivilDate,
  assertSlotFree,
  lockOccupancyScope,
  lockRow,
} from '../common/availability';
import {
  isPastStart,
  wibCivilDate,
  wibMonthBounds,
} from '../common/utils/time.util';
import { CvService } from '../cv/cv.service';
import { DatabaseService, type DrizzleDB } from '../database/database.service';
import { bookings, rooms, users } from '../database/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { StorageService } from '../storage/storage.service';
import {
  CreateBookingDto,
  InspectBookingDto,
  QueryBookingsDto,
  RejectBookingDto,
  UpdateBookingPhotosDto,
} from './dto/booking.dto';

const MONTHLY_LIMIT = 10;

/** Executor for the mapped booking read: the pool or a transaction handle. */
type BookingReader = Pick<DrizzleDB, 'select'>;

/**
 * Normalizes an `Idempotency-Key` header: trims and rejects an empty or
 * oversized value. Returns null when the header is absent, which keeps the
 * keyless compatibility path during rollout.
 */
export function normalizeIdempotencyKey(raw?: string): string | null {
  if (raw === undefined || raw === null) return null;
  const key = String(raw).trim();
  if (key.length === 0) return null;
  if (key.length > 200) {
    throw new BadRequestException('Idempotency-Key is too long');
  }
  return key;
}

/**
 * Stable digest of the normalized submitted draft. Two retries with the same
 * key must present the same room, civil date, times and trimmed purpose.
 */
export function submissionFingerprint(input: {
  roomId: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
}): string {
  return createHash('sha256')
    .update(
      [
        input.roomId,
        input.date,
        input.startTime,
        input.endTime,
        input.purpose,
      ].join('\u001f'),
    )
    .digest('hex');
}

@Injectable()
export class BookingsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly cvService: CvService,
    private readonly storageService: StorageService,
    private readonly notifications: NotificationsService,
    private readonly valkey: ValkeyService,
  ) {}

  /** Injectable clock so the WIB end boundary can be pinned in tests. */
  private clock: () => Date = () => new Date();

  /** Test hook: fix the inspection clock at [clock]. */
  setClockForTest(clock: () => Date): void {
    this.clock = clock;
  }

  private mapBookingRow(row: {
    booking: typeof bookings.$inferSelect;
    roomName: string | null;
    building: string | null;
    userName: string | null;
    userNim: string | null;
  }) {
    return {
      id: row.booking.id,
      roomId: row.booking.roomId,
      roomName: row.roomName ?? '',
      building: row.building ?? '',
      userId: row.booking.userId,
      userName: row.userName ?? '',
      userNim: row.userNim ?? '',
      date: row.booking.bookingDate,
      startTime: row.booking.startTime,
      endTime: row.booking.endTime,
      purpose: row.booking.purpose,
      status: row.booking.status,
      rejectionReason: row.booking.rejectionReason,
      beforePhotoUrl: row.booking.beforePhotoUrl,
      afterPhotoUrl: row.booking.afterPhotoUrl,
      predictedLayout: row.booking.predictedLayout,
      cvConfidence: row.booking.cvConfidence,
      inspectionStatus: row.booking.inspectionStatus,
      inspectionNotes: row.booking.inspectionNotes,
      inspectedBy: row.booking.inspectedBy,
      inspectedAt: row.booking.inspectedAt,
      evidenceRevision: row.booking.evidenceRevision,
      createdAt: row.booking.createdAt,
    };
  }

  /**
   * The mapped booking read by ID. `executor` is the pool for a plain read and
   * the transaction handle for a mutation, so a decision's mapped response is
   * read inside the same transaction that wrote it.
   */
  private async readBooking(
    id: string,
    executor: BookingReader = this.dbService.db,
  ) {
    const [row] = await executor
      .select({
        booking: bookings,
        roomName: rooms.name,
        building: rooms.building,
        userName: users.name,
        userNim: users.identityNumber,
      })
      .from(bookings)
      .leftJoin(rooms, eq(bookings.roomId, rooms.id))
      .leftJoin(users, eq(bookings.userId, users.id))
      .where(eq(bookings.id, id))
      .limit(1);

    if (!row) throw new NotFoundException(`Booking ${id} not found`);
    return this.mapBookingRow(row);
  }

  async findAll(user: AuthUser, query: QueryBookingsDto) {
    const conditions = [];
    if (user.role !== 'admin') {
      conditions.push(eq(bookings.userId, user.id));
    }
    if (query.status) conditions.push(eq(bookings.status, query.status));
    if (query.roomId) conditions.push(eq(bookings.roomId, query.roomId));
    if (query.date) conditions.push(eq(bookings.bookingDate, query.date.slice(0, 10)));
    if (query.inspectionStatus) {
      conditions.push(eq(bookings.inspectionStatus, query.inspectionStatus));
    }

    const rows = await this.dbService.db
      .select({
        booking: bookings,
        roomName: rooms.name,
        building: rooms.building,
        userName: users.name,
        userNim: users.identityNumber,
      })
      .from(bookings)
      .leftJoin(rooms, eq(bookings.roomId, rooms.id))
      .leftJoin(users, eq(bookings.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(bookings.createdAt));

    return rows.map((r) => this.mapBookingRow(r));
  }

  async findOne(id: string, user: AuthUser) {
    const mapped = await this.readBooking(id);
    if (user.role !== 'admin' && mapped.userId !== user.id) {
      throw new ForbiddenException('Access denied');
    }
    return mapped;
  }

  /**
   * Creates a booking request, or returns the original one when a retry
   * repeats a committed `Idempotency-Key`.
   *
   * The key is authenticated (per user), so two users never share a result.
   * A committed match is resolved *before* the clock, room, occupancy or
   * quota checks, so a retry at 09:01 for a booking committed at 08:59 still
   * returns the original ID. Different input with the same key is a 409.
   */
  async create(dto: CreateBookingDto, user: AuthUser, idempotencyKey?: string) {
    // Whitespace-only purposes never reach the write path.
    const purpose = (dto.purpose ?? '').trim();
    if (purpose.length === 0) {
      throw new BadRequestException('purpose must not be blank');
    }
    // A legacy caller omitting the calendar date means today in Asia/Jakarta.
    const dateStr = assertCivilDate(
      dto.date === undefined ? wibCivilDate() : dto.date.slice(0, 10),
    );
    const startTime = dto.startTime;
    const endTime = dto.endTime;
    const key = normalizeIdempotencyKey(idempotencyKey);
    const fingerprint = submissionFingerprint({
      roomId: dto.roomId,
      date: dateStr,
      startTime,
      endTime,
      purpose,
    });

    // Slot recheck, quota, insert, notice and the mapped read commit or roll
    // back as one unit, serialized per student so two concurrent submissions
    // can never both spend the last quota unit.
    const created = await this.dbService.db.transaction(async (tx) => {
      await lockRow(tx, 'users', user.id);

      if (key) {
        // Resolve a committed retry before any clock, room, occupancy or
        // quota check: the original outcome is returned as-is.
        const [existing] = await tx
          .select()
          .from(bookings)
          .where(
            and(eq(bookings.userId, user.id), eq(bookings.idempotencyKey, key)),
          )
          .limit(1);
        if (existing) {
          if (existing.submissionFingerprint !== fingerprint) {
            throw new ConflictException(
              'Idempotency-Key was already used with different input',
            );
          }
          return existing;
        }
      }
      const occupancy = await assertSlotFree(
        tx,
        dto.roomId,
        dateStr,
        startTime,
        endTime,
      );

      if (user.role === 'student') {
        const { start, end } = wibMonthBounds(new Date(`${dateStr}T00:00:00Z`));
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(bookings)
          .where(
            and(
              eq(bookings.userId, user.id),
              ne(bookings.status, 'rejected'),
              gte(bookings.bookingDate, start),
              lte(bookings.bookingDate, end),
            ),
          );

        if (Number(count ?? 0) >= MONTHLY_LIMIT) {
          throw new BadRequestException(
            `Monthly booking quota (${MONTHLY_LIMIT}) exceeded`,
          );
        }
      }

      const [row] = await tx
        .insert(bookings)
        .values({
          id: `book-${Bun.randomUUIDv7()}`,
          roomId: dto.roomId,
          userId: user.id,
          bookingDate: dateStr,
          startTime,
          endTime,
          purpose,
          status: 'pending',
          idempotencyKey: key,
          submissionFingerprint: key ? fingerprint : null,
        })
        .returning();

      await this.notifications.create(
        {
          userId: user.id,
          bookingId: row.id,
          title: 'Booking Submitted',
          message: `Your booking for ${occupancy.room.name} on ${dateStr} (${startTime}-${endTime}) is pending approval.`,
          type: 'booking_created',
        },
        tx,
      );

      return row;
    });

    // Cache invalidation follows the commit: a cache failure never turns a
    // committed booking into a failed write.
    await this.invalidateStats();
    return this.findOne(created.id, user);
  }

  /** Best-effort cache invalidation; failure is logged, never rethrown. */
  private async invalidateStats(): Promise<void> {
    try {
      await this.valkey.del('dashboard:stats');
    } catch {
      // The booking is already committed; a cache problem must not fail it.
    }
  }

  async approve(id: string, admin: AuthUser) {
    const existing = await this.findOne(id, admin);
    await this.dbService.db.transaction(async (tx) => {
      // Serialize competing decisions on the same room before rechecking
      // availability, so two overlapping approvals cannot both win.
      await lockOccupancyScope(tx, existing.roomId);
      await assertSlotFree(
        tx,
        existing.roomId,
        existing.date,
        existing.startTime,
        existing.endTime,
        id,
      );
      const updated = await tx
        .update(bookings)
        .set({
          status: 'approved',
          rejectionReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(bookings.id, id), eq(bookings.status, 'pending')))
        .returning();
      if (updated.length === 0) {
        throw new ConflictException(`Booking ${id} is no longer pending`);
      }

      await this.notifications.create(
        {
          userId: existing.userId,
          bookingId: id,
          title: 'Booking Approved',
          message: `Your booking for ${existing.roomName} on ${existing.date} has been approved.`,
          type: 'booking_approved',
        },
        tx,
      );
    });

    await this.invalidateStats();
    return this.findOne(id, admin);
  }

  async reject(id: string, dto: RejectBookingDto, admin: AuthUser) {
    const existing = await this.findOne(id, admin);
    // A rejection reason must be present and nonblank after trimming; it is
    // never replaced with a default the admin did not write.
    const reason = (dto.rejectionReason ?? '').trim();
    if (reason.length === 0) {
      throw new BadRequestException('rejectionReason must not be blank');
    }

    await this.dbService.db.transaction(async (tx) => {
      await lockOccupancyScope(tx, existing.roomId);
      const updated = await tx
        .update(bookings)
        .set({
          status: 'rejected',
          rejectionReason: reason,
          updatedAt: new Date(),
        })
        .where(and(eq(bookings.id, id), eq(bookings.status, 'pending')))
        .returning();
      if (updated.length === 0) {
        throw new ConflictException(`Booking ${id} is no longer pending`);
      }

      await this.notifications.create(
        {
          userId: existing.userId,
          bookingId: id,
          title: 'Booking Rejected',
          message: `Your booking for ${existing.roomName} was rejected: ${reason}`,
          type: 'booking_rejected',
        },
        tx,
      );
    });

    await this.invalidateStats();
    return this.findOne(id, admin);
  }

  async updatePhotos(id: string, dto: UpdateBookingPhotosDto, user: AuthUser) {
    const existing = await this.findOne(id, user);
    let predictedLayout = existing.predictedLayout;
    let cvConfidence = existing.cvConfidence;

    if (dto.afterPhotoUrl) {
      const [room] = await this.dbService.db
        .select({ targetLayout: rooms.targetLayout })
        .from(rooms)
        .where(eq(rooms.id, existing.roomId))
        .limit(1);

      const cv = await this.cvService.analyzeLayout(
        dto.afterPhotoUrl,
        room?.targetLayout ?? 'Standard',
      );
      predictedLayout = cv.predictedLayout;
      cvConfidence = cv.cvConfidence;
    }

    await this.dbService.db
      .update(bookings)
      .set({
        ...(dto.beforePhotoUrl !== undefined
          ? { beforePhotoUrl: dto.beforePhotoUrl }
          : {}),
        ...(dto.afterPhotoUrl !== undefined
          ? { afterPhotoUrl: dto.afterPhotoUrl }
          : {}),
        predictedLayout,
        cvConfidence,
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, id));

    return this.findOne(id, user);
  }

  async uploadPhoto(
    id: string,
    type: 'before' | 'after',
    buffer: Buffer,
    mimetype: string,
    user: AuthUser,
  ) {
    await this.findOne(id, user);
    const ext = mimetype.split('/')[1] || 'jpg';
    const key = `bookings/${id}/${type}-${Bun.randomUUIDv7()}.${ext}`;
    const { url } = await this.storageService.uploadBuffer(key, buffer, mimetype);

    return this.updatePhotos(
      id,
      type === 'before' ? { beforePhotoUrl: url } : { afterPhotoUrl: url },
      user,
    );
  }

  /**
   * Records a manual inspection decision.
   *
   * Only `approved` bookings whose WIB end has been reached, with both photos
   * present, and whose inspection is still pending, qualify. The eligibility
   * recheck, the guarded transition, the notification and the mapped response
   * read share one transaction on one handle, so a failed notice or read rolls
   * the decision back and two competing decisions leave one winner. No CV or
   * storage call happens inside it.
   */
  async inspect(id: string, dto: InspectBookingDto, admin: AuthUser) {
    // Only admins finalize an inspection; the role guard also enforces this at
    // the HTTP boundary, and the service refuses a non-admin on its own.
    if (admin.role !== 'admin') {
      throw new ForbiddenException('Only admins can record an inspection');
    }
    const confirmed = await this.dbService.db.transaction(async (tx) => {
      // Serialize competing decisions and photo writers on the booking row.
      await lockRow(tx, 'bookings', id);

      const [row] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, id))
        .limit(1);
      if (!row) throw new NotFoundException(`Booking ${id} not found`);

      // Approved only: a pending or rejected request has no room to inspect.
      if (row.status !== 'approved') {
        throw new ConflictException(
          `Booking ${id} is ${row.status}; only approved bookings can be inspected`,
        );
      }
      // The booking's WIB end must have been reached before any decision.
      if (!isPastStart(row.bookingDate, row.endTime, this.clock())) {
        throw new ConflictException(
          `Booking ${id} has not ended yet (${row.endTime} Asia/Jakarta)`,
        );
      }
      // Both photos must be present and nonblank.
      if (
        (row.beforePhotoUrl ?? '').trim().length === 0 ||
        (row.afterPhotoUrl ?? '').trim().length === 0
      ) {
        throw new ConflictException(
          `Booking ${id} is missing inspection evidence`,
        );
      }
      // The decision is still open.
      if (row.inspectionStatus !== 'pending') {
        throw new ConflictException(
          `Booking ${id} inspection is already ${row.inspectionStatus}`,
        );
      }

      const notes = dto.inspectionNotes?.trim() || null;
      const decidedAt = new Date();
      const updated = await tx
        .update(bookings)
        .set({
          inspectionStatus: dto.inspectionStatus,
          inspectionNotes: notes,
          inspectedBy: admin.id,
          inspectedAt: decidedAt,
          updatedAt: decidedAt,
        })
        .where(
          and(
            eq(bookings.id, id),
            eq(bookings.status, 'approved'),
            eq(bookings.inspectionStatus, 'pending'),
          ),
        )
        .returning();
      if (updated.length === 0) {
        throw new ConflictException(`Booking ${id} inspection is no longer open`);
      }

      await this.notifications.create(
        {
          userId: row.userId,
          bookingId: id,
          title:
            dto.inspectionStatus === 'verified'
              ? 'Room Condition Verified'
              : 'Room Flagged for Rearrangement',
          message:
            notes ??
            `Room condition for booking ${id} marked as ${dto.inspectionStatus}.`,
          type:
            dto.inspectionStatus === 'verified'
              ? 'inspection_verified'
              : 'inspection_flagged',
        },
        tx,
      );

      // The mapped response is read on the same handle, inside the
      // transaction: a failed read rolls the decision back.
      return this.readBooking(id, tx);
    });

    // Cache invalidation follows the commit: a cache failure never turns a
    // recorded decision into a failed write.
    await this.invalidateStats();
    return confirmed;
  }
}
