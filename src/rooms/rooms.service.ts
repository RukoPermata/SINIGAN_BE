import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, ilike, lte, or } from 'drizzle-orm';
import { ValkeyService } from '../cache/valkey.service';
import { DatabaseService } from '../database/database.service';
import {
  blackoutPeriods,
  bookings,
  regularSchedules,
  rooms,
} from '../database/schema';
import { CreateRoomDto, QueryRoomsDto, UpdateRoomDto } from './dto/room.dto';

const ROOMS_CACHE_PREFIX = 'rooms:';

@Injectable()
export class RoomsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly valkey: ValkeyService,
  ) {}

  async findAll(query: QueryRoomsDto) {
    const cacheKey = `${ROOMS_CACHE_PREFIX}list:${JSON.stringify(query)}`;
    const cached = await this.valkey.get(cacheKey);
    if (cached) return cached;

    const conditions = [];
    if (query.search) {
      const pattern = `%${query.search.trim()}%`;
      conditions.push(
        or(ilike(rooms.name, pattern), ilike(rooms.building, pattern)),
      );
    }
    if (query.building) {
      conditions.push(ilike(rooms.building, `%${query.building.trim()}%`));
    }
    if (query.floor !== undefined) {
      conditions.push(eq(rooms.floor, query.floor));
    }
    if (query.minCapacity !== undefined) {
      conditions.push(gte(rooms.capacity, query.minCapacity));
    }
    if (query.isActive !== undefined) {
      conditions.push(eq(rooms.isActive, query.isActive));
    }

    const result = await this.dbService.db
      .select()
      .from(rooms)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(rooms.name));

    await this.valkey.set(cacheKey, result, 60);
    return result;
  }

  async findOne(id: string) {
    const cacheKey = `${ROOMS_CACHE_PREFIX}detail:${id}`;
    const cached = await this.valkey.get(cacheKey);
    if (cached) return cached;

    const [room] = await this.dbService.db
      .select()
      .from(rooms)
      .where(eq(rooms.id, id))
      .limit(1);

    if (!room) {
      throw new NotFoundException(`Room ${id} not found`);
    }

    await this.valkey.set(cacheKey, room, 60);
    return room;
  }

  async getAvailability(id: string, dateStr?: string) {
    const room = await this.findOne(id);
    const targetDate = dateStr ?? new Date().toISOString().slice(0, 10);
    const parsedDate = new Date(`${targetDate}T00:00:00Z`);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new BadRequestException('Invalid date format, expected YYYY-MM-DD');
    }

    // JS getUTCDay(): 0 = Sunday ... 6 = Saturday -> convert to 1 = Mon ... 7 = Sun
    const jsDay = parsedDate.getUTCDay();
    const dayOfWeek = jsDay === 0 ? 7 : jsDay;

    const dayStart = new Date(`${targetDate}T00:00:00.000Z`);
    const dayEnd = new Date(`${targetDate}T23:59:59.999Z`);

    const [activeBlackouts, schedules, approvedBookings] = await Promise.all([
      this.dbService.db
        .select()
        .from(blackoutPeriods)
        .where(
          and(
            eq(blackoutPeriods.isActive, true),
            or(eq(blackoutPeriods.roomId, id), sqlIsNull(blackoutPeriods.roomId)),
            lte(blackoutPeriods.startDate, dayEnd),
            gte(blackoutPeriods.endDate, dayStart),
          ),
        ),
      this.dbService.db
        .select()
        .from(regularSchedules)
        .where(
          and(
            eq(regularSchedules.roomId, id),
            eq(regularSchedules.isActive, true),
            eq(regularSchedules.dayOfWeek, dayOfWeek),
          ),
        )
        .orderBy(asc(regularSchedules.startTime)),
      this.dbService.db
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.roomId, id),
            eq(bookings.status, 'approved'),
            eq(bookings.bookingDate, targetDate),
          ),
        )
        .orderBy(asc(bookings.startTime)),
    ]);

    return {
      room,
      date: targetDate,
      dayOfWeek,
      isBlockedByBlackout: activeBlackouts.length > 0,
      blackouts: activeBlackouts,
      regularSchedules: schedules,
      approvedBookings,
    };
  }

  async create(dto: CreateRoomDto) {
    const existing = await this.dbService.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.name, dto.name.trim()))
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictException(`Room "${dto.name}" already exists`);
    }

    const [created] = await this.dbService.db
      .insert(rooms)
      .values({
        id: `room-${Bun.randomUUIDv7()}`,
        name: dto.name.trim(),
        building: dto.building.trim(),
        floor: dto.floor,
        capacity: dto.capacity,
        facilities: dto.facilities,
        imageUrl: dto.imageUrl ?? '',
        isActive: dto.isActive ?? true,
        targetLayout: dto.targetLayout ?? 'Standard',
        description: dto.description ?? '',
        locationNotes: dto.locationNotes ?? '',
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
      })
      .returning();

    await this.valkey.delByPrefix(ROOMS_CACHE_PREFIX);
    return created;
  }

  async update(id: string, dto: UpdateRoomDto) {
    await this.findOne(id);
    const [updated] = await this.dbService.db
      .update(rooms)
      .set({
        ...dto,
        updatedAt: new Date(),
      })
      .where(eq(rooms.id, id))
      .returning();

    await this.valkey.delByPrefix(ROOMS_CACHE_PREFIX);
    return updated;
  }

  async toggleStatus(id: string) {
    const room = (await this.findOne(id)) as { isActive: boolean };
    const [updated] = await this.dbService.db
      .update(rooms)
      .set({
        isActive: !room.isActive,
        updatedAt: new Date(),
      })
      .where(eq(rooms.id, id))
      .returning();

    await this.valkey.delByPrefix(ROOMS_CACHE_PREFIX);
    return updated;
  }

  async remove(id: string) {
    await this.findOne(id);
    try {
      await this.dbService.db.delete(rooms).where(eq(rooms.id, id));
    } catch (error) {
      if (isBookingHistoryRestriction(error)) {
        throw new ConflictException(
          `Room ${id} has booking history and cannot be deleted`,
        );
      }
      throw error;
    }
    const [remaining] = await this.dbService.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.id, id))
      .limit(1);
    if (remaining) {
      throw new ConflictException(`Room ${id} could not be deleted`);
    }
    await this.valkey.delByPrefix(ROOMS_CACHE_PREFIX);
    return { id, deleted: true };
  }
}

import { isNull as sqlIsNull } from 'drizzle-orm';

/** PostgreSQL foreign-key violation caused by booking history (`onDelete: restrict`). */
function isBookingHistoryRestriction(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code !== '23503') return false;
  const constraint = (error as { constraint?: unknown } | null)?.constraint;
  if (typeof constraint !== 'string' || constraint.length === 0) return true;
  return constraint.includes('booking');
}
