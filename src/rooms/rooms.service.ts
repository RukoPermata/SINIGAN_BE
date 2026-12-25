import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, gte, ilike, or } from 'drizzle-orm';
import { ValkeyService } from '../cache/valkey.service';
import { lockOccupancyScope, readRoomOccupancy } from '../common/availability';
import { wibCivilDate } from '../common/utils/time.util';
import { DatabaseService } from '../database/database.service';
import { rooms } from '../database/schema';
import { CreateRoomDto, QueryRoomsDto, UpdateRoomDto } from './dto/room.dto';

const ROOMS_CACHE_PREFIX = 'rooms:';

@Injectable()
export class RoomsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly valkey: ValkeyService,
  ) {}

  async findAll(query: QueryRoomsDto) {
    // Authoritative read: always hit the DB. A late cache fill after a write
    // or a failed invalidation can only leave stale cache entries, never
    // stale responses.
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

    return result;
  }

  async findOne(id: string) {
    const [room] = await this.dbService.db
      .select()
      .from(rooms)
      .where(eq(rooms.id, id))
      .limit(1);

    if (!room) {
      throw new NotFoundException(`Room ${id} not found`);
    }

    return room;
  }

  async getAvailability(id: string, dateStr?: string) {
    const targetDate = dateStr ?? wibCivilDate();
    const occupancy = await readRoomOccupancy(
      this.dbService.db,
      id,
      targetDate,
    );
    return {
      room: occupancy.room,
      date: occupancy.date,
      dayOfWeek: occupancy.dayOfWeek,
      isBlockedByBlackout: occupancy.isBlockedByBlackout,
      blackouts: occupancy.blackouts,
      regularSchedules: occupancy.regularSchedules,
      approvedBookings: occupancy.approvedBookings,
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

  /**
   * Applies an edit inside a transaction that locks the room, so an activity
   * change cannot interleave with an approval reading the same row. Existing
   * approvals are never touched.
   */
  async update(id: string, dto: UpdateRoomDto) {
    await this.findOne(id);
    const updated = await this.dbService.db.transaction(async (tx) => {
      await lockOccupancyScope(tx, id);
      const [row] = await tx
        .update(rooms)
        .set({
          ...dto,
          updatedAt: new Date(),
        })
        .where(eq(rooms.id, id))
        .returning();
      return row;
    });

    await this.valkey.delByPrefix(ROOMS_CACHE_PREFIX);
    return updated;
  }

  async toggleStatus(id: string) {
    await this.findOne(id);
    const updated = await this.dbService.db.transaction(async (tx) => {
      await lockOccupancyScope(tx, id);
      const [current] = await tx
        .select()
        .from(rooms)
        .where(eq(rooms.id, id))
        .limit(1);
      const [row] = await tx
        .update(rooms)
        .set({
          isActive: !current.isActive,
          updatedAt: new Date(),
        })
        .where(eq(rooms.id, id))
        .returning();
      return row;
    });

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

/** PostgreSQL foreign-key violation caused by booking history (`onDelete: restrict`). */
function isBookingHistoryRestriction(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code !== '23503') return false;
  const constraint = (error as { constraint?: unknown } | null)?.constraint;
  if (typeof constraint !== 'string' || constraint.length === 0) return true;
  return constraint.includes('booking');
}
