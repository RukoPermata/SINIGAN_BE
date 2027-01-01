import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  civilDateOf,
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
 * A fresh opaque revision for one version of an ordered before/after pair. It
 * identifies evidence, not eligibility: every accepted photo write mints a new
 * one, so an older revision can never authorize a decision on newer photos.
 */
export function newEvidenceRevision(): string {
  return Bun.randomUUIDv7();
}

/**
 * Normalizes the displayed `evidenceRevision` supplied with an inspection
 * decision. `undefined` means the field was omitted, which is a legacy write
 * during the transition; any other malformed value (null, a number, a blank
 * string) is refused without coercion rather than silently downgraded.
 */
export function normalizeEvidenceRevision(
  raw: unknown,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new BadRequestException('evidenceRevision must be a string');
  }
  if (raw.trim().length === 0) {
    throw new BadRequestException('evidenceRevision must not be blank');
  }
  return raw;
}

/**
 * Whether the agreed E1 cutoff is enforced in this configuration. With the
 * cutoff on, an inspection decision must carry the displayed revision and both
 * photo writers refuse new untrusted references; with it off, the transitional
 * behaviour (legacy decisions and unverified references) stays available so
 * old clients keep working and rollback stays possible.
 */
export function evidenceCutoffEnabled(raw: string | undefined): boolean {
  return ['1', 'true', 'on', 'yes'].includes((raw ?? '').trim().toLowerCase());
}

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
    @Optional() private readonly configService?: ConfigService,
  ) {}

  /**
   * The agreed E1 cutoff for this running configuration: mandatory displayed
   * revisions on decisions and trusted photo references on both writers. Off
   * by default so the transitional behaviour stays available until the cutoff
   * is switched on for the deployment.
   */
  private get evidenceCutoff(): boolean {
    return evidenceCutoffEnabled(
      this.configService?.get<string>('EVIDENCE_CUTOFF_ENABLED'),
    );
  }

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
      // The stored civil date may arrive as a Date (bun-sql returns date
      // columns as UTC-midnight Date even in string mode); always emit the
      // civil `YYYY-MM-DD` the contract promises.
      date: civilDateOf(row.booking.bookingDate) ?? '',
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
    // Owner/admin access and the 404 keep their existing rules.
    const existing = await this.findOne(id, user);

    // Client-supplied on-device CV results are stored directly without
    // overwriting them with the server CV/mock fallback. External CV work
    // only runs when an after photo is written with no client prediction.
    const suppliedPredictedLayout =
      dto.predictedLayout !== undefined ? dto.predictedLayout.trim() : undefined;
    const suppliedCvConfidence = dto.cvConfidence;
    const hasClientCv =
      suppliedPredictedLayout !== undefined ||
      suppliedCvConfidence !== undefined;

    let predictedLayout =
      suppliedPredictedLayout !== undefined
        ? suppliedPredictedLayout
        : existing.predictedLayout;
    let cvConfidence =
      suppliedCvConfidence !== undefined
        ? suppliedCvConfidence
        : existing.cvConfidence;

    if (dto.afterPhotoUrl && !hasClientCv) {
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

    // Trust is a storage read, so it is resolved here and only *looked up*
    // inside the transaction. The resulting pair comes from the transaction's
    // own row, so a photo changed by another writer is never assumed trusted.
    const evidenceChanged =
      dto.beforePhotoUrl !== undefined || dto.afterPhotoUrl !== undefined;
    const trusted = new Map<string, boolean>();
    if (evidenceChanged) {
      const candidates = [
        dto.beforePhotoUrl ?? existing.beforePhotoUrl,
        dto.afterPhotoUrl ?? existing.afterPhotoUrl,
      ];
      for (const candidate of candidates) {
        if (candidate === null || candidate === undefined) continue;
        if (trusted.has(candidate)) continue;
        trusted.set(
          candidate,
          await this.storageService.isTrustedEvidenceReference(candidate),
        );
      }
    }

    const confirmed = await this.dbService.db.transaction(async (tx) => {
      // Serialize both photo writers with each other and with finalization.
      await lockRow(tx, 'bookings', id);
      const [row] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, id))
        .limit(1);
      if (!row) throw new NotFoundException(`Booking ${id} not found`);

      // A verified or flagged inspection is closed: neither writer may change
      // its pair or its revision.
      if (row.inspectionStatus !== 'pending') {
        throw new ConflictException(
          `Booking ${id} inspection is already ${row.inspectionStatus}`,
        );
      }

      const pair = [
        dto.beforePhotoUrl !== undefined ? dto.beforePhotoUrl : row.beforePhotoUrl,
        dto.afterPhotoUrl !== undefined ? dto.afterPhotoUrl : row.afterPhotoUrl,
      ];
      const completeTrustedPair =
        pair.every(
          (url) =>
            (url ?? '').trim().length > 0 && trusted.get(url as string) === true,
        );

      // After the cutoff, a writer may not introduce a reference that is not
      // proven immutable. The guard reads the transaction's own row, so a
      // stored legacy URL that this write does not touch stays acceptable.
      if (this.evidenceCutoff && evidenceChanged) {
        const supplied = [
          dto.beforePhotoUrl !== undefined ? dto.beforePhotoUrl : undefined,
          dto.afterPhotoUrl !== undefined ? dto.afterPhotoUrl : undefined,
        ].filter((url): url is string => url !== undefined);
        const untrusted = supplied.filter(
          (url) =>
            (url ?? '').trim().length === 0 || trusted.get(url) !== true,
        );
        if (untrusted.length > 0) {
          throw new BadRequestException(
            'Photo references must be controlled immutable evidence references',
          );
        }
      }

      const updated = await tx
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
          // A fresh revision for each complete trusted pair, even when an
          // earlier pair is restored; otherwise the revision is cleared. An
          // edit that leaves the evidence untouched preserves the revision.
          evidenceRevision: evidenceChanged
            ? completeTrustedPair
              ? newEvidenceRevision()
              : null
            : row.evidenceRevision,
          updatedAt: new Date(),
        })
        .where(
          and(eq(bookings.id, id), eq(bookings.inspectionStatus, 'pending')),
        )
        .returning();
      if (updated.length === 0) {
        throw new ConflictException(
          `Booking ${id} inspection is no longer pending`,
        );
      }

      // Both URLs and the revision come from one snapshot, read inside the
      // transaction that wrote them.
      return this.readBooking(id, tx);
    });

    await this.invalidateStats();
    return confirmed;
  }

  async uploadPhoto(
    id: string,
    type: 'before' | 'after',
    buffer: Buffer,
    mimetype: string,
    user: AuthUser,
    cvResult?: { predictedLayout?: string; cvConfidence?: number },
  ) {
    await this.findOne(id, user);
    // The storage call is outside the transaction, and the photo write below
    // rechecks eligibility when it lands, so a slow upload cannot slip past a
    // decision recorded in the meantime.
    const { url } = await this.storageService.uploadEvidencePhoto(
      id,
      type,
      buffer,
      mimetype,
    );

    return this.updatePhotos(
      id,
      type === 'before'
        ? { beforePhotoUrl: url }
        : {
            afterPhotoUrl: url,
            ...(cvResult?.predictedLayout !== undefined
              ? { predictedLayout: cvResult.predictedLayout }
              : {}),
            ...(cvResult?.cvConfidence !== undefined
              ? { cvConfidence: cvResult.cvConfidence }
              : {}),
          },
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
   *
   * When the admin supplies the displayed `evidenceRevision`, the decision is
   * bound to that exact non-null revision: a stale or foreign revision is a
   * 409, and a supplied revision is never downgraded to a legacy write.
   */
  async inspect(id: string, dto: InspectBookingDto, admin: AuthUser) {
    // Only admins finalize an inspection; the role guard also enforces this at
    // the HTTP boundary, and the service refuses a non-admin on its own.
    if (admin.role !== 'admin') {
      throw new ForbiddenException('Only admins can record an inspection');
    }
    const displayedRevision = normalizeEvidenceRevision(dto.evidenceRevision);
    // After the cutoff the field is mandatory; refuse before touching the row.
    if (this.evidenceCutoff && displayedRevision === undefined) {
      throw new BadRequestException(
        'evidenceRevision is required for inspection decisions',
      );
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
      const civil = civilDateOf(row.bookingDate);
      if (civil === null || !isPastStart(civil, row.endTime, this.clock())) {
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
      // A supplied revision must match this booking's current evidence exactly.
      // A missing, stale or foreign revision leaves the decision unrecorded.
      if (
        displayedRevision !== undefined &&
        (row.evidenceRevision === null ||
          row.evidenceRevision !== displayedRevision)
      ) {
        throw new ConflictException(
          `Booking ${id} evidence changed since it was displayed`,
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
          // A versioned decision freezes the reviewed pair and its revision; an
          // unversioned decision carries no proof that the displayed pair was
          // reviewed, so it is recorded as legacy with a null identity rather
          // than borrowing the current revision.
          evidenceRevision: displayedRevision ?? null,
          updatedAt: decidedAt,
        })
        .where(
          and(
            eq(bookings.id, id),
            eq(bookings.status, 'approved'),
            eq(bookings.inspectionStatus, 'pending'),
            ...(displayedRevision !== undefined
              ? [eq(bookings.evidenceRevision, displayedRevision)]
              : []),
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
