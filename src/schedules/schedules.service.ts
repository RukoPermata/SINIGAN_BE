import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { lockOccupancyScope } from '../common/availability';
import { isValidInterval } from '../common/utils/time.util';
import { DatabaseService } from '../database/database.service';
import { regularSchedules, rooms } from '../database/schema';
import {
  CreateScheduleDto,
  QuerySchedulesDto,
  UpdateScheduleDto,
} from './dto/schedule.dto';

type ScheduleRow = typeof regularSchedules.$inferSelect;

@Injectable()
export class SchedulesService {
  constructor(private readonly dbService: DatabaseService) {}

  async findAll(query: QuerySchedulesDto) {
    const conditions = [];
    if (query.roomId) conditions.push(eq(regularSchedules.roomId, query.roomId));
    if (query.dayOfWeek !== undefined)
      conditions.push(eq(regularSchedules.dayOfWeek, query.dayOfWeek));
    if (query.isActive !== undefined)
      conditions.push(eq(regularSchedules.isActive, query.isActive));

    const rows = await this.dbService.db
      .select({
        schedule: regularSchedules,
        roomName: rooms.name,
      })
      .from(regularSchedules)
      .leftJoin(rooms, eq(regularSchedules.roomId, rooms.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(regularSchedules.dayOfWeek), asc(regularSchedules.startTime));

    return rows.map((r) => ({
      ...r.schedule,
      roomName: r.roomName ?? '',
    }));
  }

  async findOne(id: string) {
    return this.toRow(await this.findRaw(id));
  }

  private async findRaw(id: string): Promise<ScheduleRow> {
    const [row] = await this.dbService.db
      .select()
      .from(regularSchedules)
      .where(eq(regularSchedules.id, id))
      .limit(1);
    if (!row) throw new NotFoundException(`Schedule ${id} not found`);
    return row;
  }

  private async roomNameFor(roomId: string): Promise<string> {
    const [room] = await this.dbService.db
      .select({ name: rooms.name })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);
    return room?.name ?? '';
  }

  private async toRow(row: ScheduleRow, roomName?: string | null) {
    return {
      ...row,
      roomName: roomName ?? (await this.roomNameFor(row.roomId)),
    };
  }

  private async assertRoomExists(roomId: string) {
    const [room] = await this.dbService.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.id, roomId))
      .limit(1);
    if (!room) throw new NotFoundException(`Room ${roomId} not found`);
  }

  private assertInterval(startTime: string, endTime: string) {
    if (!isValidInterval(startTime, endTime)) {
      throw new BadRequestException('endTime must be after startTime');
    }
  }

  async create(dto: CreateScheduleDto) {
    this.assertInterval(dto.startTime, dto.endTime);
    const roomId = dto.roomId.trim();
    await this.assertRoomExists(roomId);

    const created = await this.dbService.db.transaction(async (tx) => {
      // A class change can occupy a slot an approval is about to grant, so it
      // takes the same room lock the approval path uses.
      await lockOccupancyScope(tx, roomId);
      const [row] = await tx
        .insert(regularSchedules)
        .values({
          id: `sched-${Bun.randomUUIDv7()}`,
          roomId,
          courseCode: dto.courseCode.trim(),
          courseName: dto.courseName.trim(),
          lecturerName: dto.lecturerName.trim(),
          classGroup: dto.classGroup.trim(),
          dayOfWeek: dto.dayOfWeek,
          startTime: dto.startTime,
          endTime: dto.endTime,
          semester: dto.semester.trim(),
          isActive: dto.isActive ?? true,
        })
        .returning();
      return row;
    });

    return this.toRow(created);
  }

  async update(id: string, dto: UpdateScheduleDto) {
    const existing = await this.findRaw(id);
    const start = dto.startTime ?? existing.startTime;
    const end = dto.endTime ?? existing.endTime;
    this.assertInterval(start, end);

    const roomId = dto.roomId?.trim();
    if (dto.roomId !== undefined) {
      if (!roomId) {
        throw new BadRequestException('roomId must not be empty');
      }
      await this.assertRoomExists(roomId);
    }

    const updated = await this.dbService.db.transaction(async (tx) => {
      // Lock both the old and the new room so a moved class serializes with
      // approvals on either side.
      await lockOccupancyScope(tx, existing.roomId);
      if (roomId !== undefined && roomId !== existing.roomId) {
        await lockOccupancyScope(tx, roomId);
      }
      const [row] = await tx
        .update(regularSchedules)
        .set({
          ...(roomId !== undefined ? { roomId } : {}),
        ...(dto.courseCode !== undefined
          ? { courseCode: dto.courseCode.trim() }
          : {}),
        ...(dto.courseName !== undefined
          ? { courseName: dto.courseName.trim() }
          : {}),
        ...(dto.lecturerName !== undefined
          ? { lecturerName: dto.lecturerName.trim() }
          : {}),
        ...(dto.classGroup !== undefined
          ? { classGroup: dto.classGroup.trim() }
          : {}),
        ...(dto.dayOfWeek !== undefined ? { dayOfWeek: dto.dayOfWeek } : {}),
        ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
        ...(dto.endTime !== undefined ? { endTime: dto.endTime } : {}),
        ...(dto.semester !== undefined
          ? { semester: dto.semester.trim() }
          : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(eq(regularSchedules.id, id))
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
        .update(regularSchedules)
        .set({ isActive: !existing.isActive, updatedAt: new Date() })
        .where(eq(regularSchedules.id, id))
        .returning();
      return row;
    });
    return this.toRow(updated);
  }

  async remove(id: string) {
    await this.findRaw(id);
    await this.dbService.db
      .delete(regularSchedules)
      .where(eq(regularSchedules.id, id));
    return { deleted: true, id };
  }
}
