import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import type { AuthUser } from '../common/decorators/current-user.decorator';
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

    return rows.map((r) => ({
      ...r.blackout,
      roomName: r.blackout.roomId ? (r.roomName ?? '') : 'All Campus Rooms',
    }));
  }

  async findOne(id: string) {
    const [row] = await this.dbService.db
      .select()
      .from(blackoutPeriods)
      .where(eq(blackoutPeriods.id, id))
      .limit(1);
    if (!row) throw new NotFoundException(`Blackout period ${id} not found`);
    return row;
  }

  async create(dto: CreateBlackoutDto, user: AuthUser) {
    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (start >= end) {
      throw new BadRequestException('endDate must be after startDate');
    }

    if (dto.roomId) {
      const [room] = await this.dbService.db
        .select({ id: rooms.id })
        .from(rooms)
        .where(eq(rooms.id, dto.roomId))
        .limit(1);
      if (!room) throw new NotFoundException(`Room ${dto.roomId} not found`);
    }

    const [created] = await this.dbService.db
      .insert(blackoutPeriods)
      .values({
        id: `bo-${Bun.randomUUIDv7()}`,
        roomId: dto.roomId ?? null,
        title: dto.title.trim(),
        reason: dto.reason.trim(),
        startDate: start,
        endDate: end,
        isActive: dto.isActive ?? true,
        createdBy: dto.createdBy?.trim() || user.name,
      })
      .returning();

    return created;
  }

  async update(id: string, dto: UpdateBlackoutDto) {
    const existing = await this.findOne(id);
    const start = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const end = dto.endDate ? new Date(dto.endDate) : existing.endDate;
    if (start >= end) {
      throw new BadRequestException('endDate must be after startDate');
    }

    const [updated] = await this.dbService.db
      .update(blackoutPeriods)
      .set({
        ...(dto.roomId !== undefined ? { roomId: dto.roomId } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
        ...(dto.startDate !== undefined ? { startDate: start } : {}),
        ...(dto.endDate !== undefined ? { endDate: end } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.createdBy !== undefined ? { createdBy: dto.createdBy.trim() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(blackoutPeriods.id, id))
      .returning();

    return updated;
  }

  async toggleStatus(id: string) {
    const existing = await this.findOne(id);
    const [updated] = await this.dbService.db
      .update(blackoutPeriods)
      .set({ isActive: !existing.isActive, updatedAt: new Date() })
      .where(eq(blackoutPeriods.id, id))
      .returning();
    return updated;
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.dbService.db
      .delete(blackoutPeriods)
      .where(eq(blackoutPeriods.id, id));
    return { deleted: true, id };
  }
}
