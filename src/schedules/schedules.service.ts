import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { toMinutes } from '../common/utils/time.util';
import { DatabaseService } from '../database/database.service';
import { regularSchedules, rooms } from '../database/schema';
import {
  CreateScheduleDto,
  QuerySchedulesDto,
  UpdateScheduleDto,
} from './dto/schedule.dto';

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
    const [row] = await this.dbService.db
      .select()
      .from(regularSchedules)
      .where(eq(regularSchedules.id, id))
      .limit(1);
    if (!row) throw new NotFoundException(`Schedule ${id} not found`);
    return row;
  }

  async create(dto: CreateScheduleDto) {
    if (toMinutes(dto.startTime) >= toMinutes(dto.endTime)) {
      throw new BadRequestException('endTime must be after startTime');
    }

    const [room] = await this.dbService.db
      .select({ id: rooms.id })
      .from(rooms)
      .where(eq(rooms.id, dto.roomId))
      .limit(1);
    if (!room) throw new NotFoundException(`Room ${dto.roomId} not found`);

    const [created] = await this.dbService.db
      .insert(regularSchedules)
      .values({
        id: `sched-${Bun.randomUUIDv7()}`,
        roomId: dto.roomId,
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

    return created;
  }

  async update(id: string, dto: UpdateScheduleDto) {
    const existing = await this.findOne(id);
    const start = dto.startTime ?? existing.startTime;
    const end = dto.endTime ?? existing.endTime;
    if (toMinutes(start) >= toMinutes(end)) {
      throw new BadRequestException('endTime must be after startTime');
    }

    const [updated] = await this.dbService.db
      .update(regularSchedules)
      .set({ ...dto, updatedAt: new Date() })
      .where(eq(regularSchedules.id, id))
      .returning();
    return updated;
  }

  async toggleStatus(id: string) {
    const existing = await this.findOne(id);
    const [updated] = await this.dbService.db
      .update(regularSchedules)
      .set({ isActive: !existing.isActive, updatedAt: new Date() })
      .where(eq(regularSchedules.id, id))
      .returning();
    return updated;
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.dbService.db
      .delete(regularSchedules)
      .where(eq(regularSchedules.id, id));
    return { deleted: true, id };
  }
}
