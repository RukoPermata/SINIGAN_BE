import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { ValkeyService } from '../cache/valkey.service';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { rangesOverlap, toMinutes } from '../common/utils/time.util';
import { CvService } from '../cv/cv.service';
import { DatabaseService } from '../database/database.service';
import {
  blackoutPeriods,
  bookings,
  regularSchedules,
  rooms,
  users,
} from '../database/schema';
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

@Injectable()
export class BookingsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly cvService: CvService,
    private readonly storageService: StorageService,
    private readonly notifications: NotificationsService,
    private readonly valkey: ValkeyService,
  ) {}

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
      createdAt: row.booking.createdAt,
    };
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
    const [row] = await this.dbService.db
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
    if (user.role !== 'admin' && row.booking.userId !== user.id) {
      throw new ForbiddenException('Access denied');
    }
    return this.mapBookingRow(row);
  }

  private async assertSlotAvailable(
    roomId: string,
    dateStr: string,
    startTime: string,
    endTime: string,
    excludeBookingId?: string,
  ) {
    const startMin = toMinutes(startTime);
    const endMin = toMinutes(endTime);
    if (startMin >= endMin) {
      throw new BadRequestException('endTime must be after startTime');
    }

    const [room] = await this.dbService.db
      .select()
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);

    if (!room) throw new NotFoundException(`Room ${roomId} not found`);
    if (!room.isActive) {
      throw new BadRequestException(`Room ${room.name} is currently inactive`);
    }

    const dayStart = new Date(`${dateStr}T00:00:00.000Z`);
    const dayEnd = new Date(`${dateStr}T23:59:59.999Z`);
    const jsDay = dayStart.getUTCDay();
    const dayOfWeek = jsDay === 0 ? 7 : jsDay;

    const [blackouts, schedules, existingBookings] = await Promise.all([
      this.dbService.db
        .select()
        .from(blackoutPeriods)
        .where(
          and(
            eq(blackoutPeriods.isActive, true),
            or(eq(blackoutPeriods.roomId, roomId), isNull(blackoutPeriods.roomId)),
            lte(blackoutPeriods.startDate, dayEnd),
            gte(blackoutPeriods.endDate, dayStart),
          ),
        ),
      this.dbService.db
        .select()
        .from(regularSchedules)
        .where(
          and(
            eq(regularSchedules.roomId, roomId),
            eq(regularSchedules.isActive, true),
            eq(regularSchedules.dayOfWeek, dayOfWeek),
          ),
        ),
      this.dbService.db
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.roomId, roomId),
            eq(bookings.status, 'approved'),
            eq(bookings.bookingDate, dateStr),
            ...(excludeBookingId ? [ne(bookings.id, excludeBookingId)] : []),
          ),
        ),
    ]);

    if (blackouts.length > 0) {
      throw new ConflictException(
        `Room is blocked by blackout: ${blackouts[0].title}`,
      );
    }

    for (const s of schedules) {
      if (rangesOverlap(startMin, endMin, toMinutes(s.startTime), toMinutes(s.endTime))) {
        throw new ConflictException(
          `Conflicts with regular class ${s.courseCode} (${s.startTime}-${s.endTime})`,
        );
      }
    }

    for (const b of existingBookings) {
      if (rangesOverlap(startMin, endMin, toMinutes(b.startTime), toMinutes(b.endTime))) {
        throw new ConflictException(
          `Conflicts with approved booking (${b.startTime}-${b.endTime})`,
        );
      }
    }

    return room;
  }

  async create(dto: CreateBookingDto, user: AuthUser) {
    const dateStr = dto.date.slice(0, 10);
    const room = await this.assertSlotAvailable(
      dto.roomId,
      dateStr,
      dto.startTime,
      dto.endTime,
    );

    if (user.role === 'student') {
      const target = new Date(`${dateStr}T00:00:00Z`);
      const monthStart = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1),
      )
        .toISOString()
        .slice(0, 10);
      const monthEnd = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
      )
        .toISOString()
        .slice(0, 10);

      const [{ count }] = await this.dbService.db
        .select({ count: sql<number>`count(*)::int` })
        .from(bookings)
        .where(
          and(
            eq(bookings.userId, user.id),
            ne(bookings.status, 'rejected'),
            gte(bookings.bookingDate, monthStart),
            lte(bookings.bookingDate, monthEnd),
          ),
        );

      if (Number(count ?? 0) >= MONTHLY_LIMIT) {
        throw new BadRequestException(
          `Monthly booking quota (${MONTHLY_LIMIT}) exceeded`,
        );
      }
    }

    const [created] = await this.dbService.db
      .insert(bookings)
      .values({
        id: `book-${Bun.randomUUIDv7()}`,
        roomId: dto.roomId,
        userId: user.id,
        bookingDate: dateStr,
        startTime: dto.startTime,
        endTime: dto.endTime,
        purpose: dto.purpose.trim(),
        status: 'pending',
      })
      .returning();

    await this.notifications.create({
      userId: user.id,
      bookingId: created.id,
      title: 'Booking Submitted',
      message: `Your booking for ${room.name} on ${dateStr} (${dto.startTime}-${dto.endTime}) is pending approval.`,
      type: 'booking_created',
    });

    await this.valkey.del('dashboard:stats');
    return this.findOne(created.id, user);
  }

  async approve(id: string, admin: AuthUser) {
    const existing = await this.findOne(id, admin);
    await this.assertSlotAvailable(
      existing.roomId,
      existing.date,
      existing.startTime,
      existing.endTime,
      id,
    );

    await this.dbService.db
      .update(bookings)
      .set({
        status: 'approved',
        rejectionReason: null,
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, id));

    await this.notifications.create({
      userId: existing.userId,
      bookingId: id,
      title: 'Booking Approved',
      message: `Your booking for ${existing.roomName} on ${existing.date} has been approved.`,
      type: 'booking_approved',
    });

    await this.valkey.del('dashboard:stats');
    return this.findOne(id, admin);
  }

  async reject(id: string, dto: RejectBookingDto, admin: AuthUser) {
    const existing = await this.findOne(id, admin);
    const reason = dto.rejectionReason.trim() || 'Does not meet requirements';

    await this.dbService.db
      .update(bookings)
      .set({
        status: 'rejected',
        rejectionReason: reason,
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, id));

    await this.notifications.create({
      userId: existing.userId,
      bookingId: id,
      title: 'Booking Rejected',
      message: `Your booking for ${existing.roomName} was rejected: ${reason}`,
      type: 'booking_rejected',
    });

    await this.valkey.del('dashboard:stats');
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

  async inspect(id: string, dto: InspectBookingDto, admin: AuthUser) {
    const existing = await this.findOne(id, admin);

    await this.dbService.db
      .update(bookings)
      .set({
        inspectionStatus: dto.inspectionStatus,
        inspectionNotes: dto.inspectionNotes?.trim() ?? null,
        inspectedBy: admin.id,
        inspectedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, id));

    await this.notifications.create({
      userId: existing.userId,
      bookingId: id,
      title:
        dto.inspectionStatus === 'verified'
          ? 'Room Condition Verified'
          : 'Room Flagged for Rearrangement',
      message:
        dto.inspectionNotes?.trim() ||
        `Room condition for ${existing.roomName} marked as ${dto.inspectionStatus}.`,
      type:
        dto.inspectionStatus === 'verified'
          ? 'inspection_verified'
          : 'inspection_flagged',
    });

    await this.valkey.del('dashboard:stats');
    return this.findOne(id, admin);
  }
}
