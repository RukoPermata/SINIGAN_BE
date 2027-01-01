import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { lockOccupancyScope } from '../common/availability';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import {
  closureDateToStored,
  formatClosureDate,
  parseClosureDateInput,
} from '../common/utils/closure-date';
import { DatabaseService } from '../database/database.service';
import { blackoutPeriods, rooms } from '../database/schema';
import {
  CreateBlackoutDto,
  QueryBlackoutsDto,
  UpdateBlackoutDto,
} from './dto/blackout.dto';

@Injectable()
export class BlackoutsService {
  constructor(private readonly dbService: DatabaseService) {}

  async findAll(query: QueryBlackoutsDto) {
    const conditions = [];
    if (query.roomId) {
      conditions.push(
        or(eq(blackoutPeriods.roomId, query.roomId), isNull(blackoutPeriods.roomId)),
      );
    }
    if (query.isActive !== undefined) {
      conditions.push(eq(blackoutPeriods.isActive, query.isActive));
    }

    const rows = await this.dbService.db
      .select({
        blackout: blackoutPeriods,
        roomName: rooms.name,
      })
      .from(blackoutPeriods)
      .leftJoin(rooms, eq(blackoutPeriods.roomId, rooms.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(blackoutPeriods.startDate));

    return Promise.all(
      rows.map((r) => this.toRow(r.blackout, r.roomName)),
    );
  }

  async findOne(id: string) {
    return this.toRow(await this.findRaw(id));
  }

  private async findRaw(id: string) {
    const [row] = await this.dbService.db
      .select()
      .from(blackoutPeriods)
      .where(eq(blackoutPeriods.id, id))
      .limit(1);
    if (!row) throw new NotFoundException(`Blackout period ${id} not found`);
    return row;
  }

  private formatDates<T extends { startDate: Date; endDate: Date }>(row: T) {
    return {
      ...row,
      startDate: formatClosureDate(row.startDate),
      endDate: formatClosureDate(row.endDate),
    };
  }

  private async roomNameFor(roomId: string | null): Promise<string | null> {
    if (!roomId) return null;
    const [room] = await this.dbService.db
      .select({ name: rooms.name })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);
    return room?.name ?? '';
  }

  private async toRow(
    row: typeof blackoutPeriods.$inferSelect,
    roomName?: string | null,
  ) {
    if (!row.roomId) {
      return { ...this.formatDates(row), roomName: 'All Campus Rooms' };
    }
    return {
      ...this.formatDates(row),
      roomName: roomName ?? (await this.roomNameFor(row.roomId)),
    };
  }

  async create(dto: CreateBlackoutDto, user: AuthUser) {
    const start = parseClosureDateInput(dto.startDate);
    const end = parseClosureDateInput(dto.endDate);
    if (start > end) {
      throw new BadRequestException('endDate must not be before startDate');
    }

    const roomId = dto.roomId === undefined ? null : dto.roomId;
    if (roomId !== null && !roomId.trim()) {
      throw new BadRequestException('roomId must not be blank');
    }
    if (roomId) {
      const [room] = await this.dbService.db
        .select({ id: rooms.id })
        .from(rooms)
        .where(eq(rooms.id, roomId))
        .limit(1);
      if (!room) throw new NotFoundException(`Room ${roomId} not found`);
    }

    const created = await this.dbService.db.transaction(async (tx) => {
      // A closure can block a slot an approval is about to grant. A room
      // closure locks that room; a campus-wide closure locks every room.
      await lockOccupancyScope(tx, roomId);
      const [row] = await tx
        .insert(blackoutPeriods)
        .values({
          id: `bo-${Bun.randomUUIDv7()}`,
          roomId,
          title: dto.title.trim(),
          reason: dto.reason.trim(),
          startDate: closureDateToStored(start),
          endDate: closureDateToStored(end),
          isActive: dto.isActive ?? true,
          createdBy: dto.createdBy?.trim() || user.name,
        })
        .returning();
      return row;
    });

    return this.toRow(created);
  }

  async update(id: string, dto: UpdateBlackoutDto) {
    const existing = await this.findRaw(id);
    const start =
      dto.startDate !== undefined
        ? parseClosureDateInput(dto.startDate)
        : formatClosureDate(existing.startDate);
    const end =
      dto.endDate !== undefined
        ? parseClosureDateInput(dto.endDate)
        : formatClosureDate(existing.endDate);
    if (start > end) {
      throw new BadRequestException('endDate must not be before startDate');
    }

    const roomId =
      dto.roomId !== undefined
        ? dto.roomId === null || dto.roomId.trim() === ''
          ? null
          : dto.roomId
        : undefined;
    if (dto.roomId !== undefined && dto.roomId !== null && !dto.roomId.trim()) {
      throw new BadRequestException('roomId must not be blank');
    }
    if (roomId) {
      const [room] = await this.dbService.db
        .select({ id: rooms.id })
        .from(rooms)
        .where(eq(rooms.id, roomId))
        .limit(1);
      if (!room) throw new NotFoundException(`Room ${roomId} not found`);
    }

    const updated = await this.dbService.db.transaction(async (tx) => {
      // Both the old and the new scope are locked so a closure move cannot
      // slip past an approval on either side.
      await lockOccupancyScope(tx, existing.roomId);
      const nextScope = roomId === undefined ? existing.roomId : roomId;
      if (nextScope !== existing.roomId) {
        await lockOccupancyScope(tx, nextScope);
      }
      const [row] = await tx
        .update(blackoutPeriods)
        .set({
          ...(roomId !== undefined ? { roomId } : {}),
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
          ...(dto.startDate !== undefined
            ? { startDate: closureDateToStored(start) }
            : {}),
          ...(dto.endDate !== undefined
            ? { endDate: closureDateToStored(end) }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.createdBy !== undefined
            ? { createdBy: dto.createdBy.trim() }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(blackoutPeriods.id, id))
        .returning();
      return row;
    });

    return this.toRow(updated);
  }

  async toggleStatus(id: string) {
    const existing = await this.findRaw(id);
    const updated = await this.dbService.db.transaction(async (tx) => {
      await lockOccupancyScope(tx, existing.roomId);
      const [row] = await tx
        .update(blackoutPeriods)
        .set({ isActive: !existing.isActive, updatedAt: new Date() })
        .where(eq(blackoutPeriods.id, id))
        .returning();
      return row;
    });
    return this.toRow(updated);
  }

  async remove(id: string) {
    await this.findRaw(id);
    await this.dbService.db
      .delete(blackoutPeriods)
      .where(eq(blackoutPeriods.id, id));
    return { deleted: true, id };
  }
}
