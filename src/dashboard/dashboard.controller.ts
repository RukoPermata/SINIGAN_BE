import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, eq, sql } from 'drizzle-orm';
import { ValkeyService } from '../cache/valkey.service';
import { Roles } from '../common/decorators/roles.decorator';
import { DatabaseService } from '../database/database.service';
import { bookings, rooms } from '../database/schema';

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly valkey: ValkeyService,
  ) {}

  @Roles('admin')
  @Get('stats')
  @ApiOperation({ summary: 'Get admin dashboard operational metrics' })
  async getStats() {
    const cached = await this.valkey.get('dashboard:stats');
    if (cached) return cached;

    const today = new Date().toISOString().slice(0, 10);

    const [
      [{ pendingCount }],
      [{ approvedTodayCount }],
      [{ activeRoomCount }],
      [{ totalRoomCount }],
      [{ pendingInspectionCount }],
    ] = await Promise.all([
      this.dbService.db
        .select({ pendingCount: sql<number>`count(*)::int` })
        .from(bookings)
        .where(eq(bookings.status, 'pending')),
      this.dbService.db
        .select({ approvedTodayCount: sql<number>`count(*)::int` })
        .from(bookings)
        .where(
          and(
            eq(bookings.status, 'approved'),
            eq(bookings.bookingDate, today),
          ),
        ),
      this.dbService.db
        .select({ activeRoomCount: sql<number>`count(*)::int` })
        .from(rooms)
        .where(eq(rooms.isActive, true)),
      this.dbService.db
        .select({ totalRoomCount: sql<number>`count(*)::int` })
        .from(rooms),
      this.dbService.db
        .select({ pendingInspectionCount: sql<number>`count(*)::int` })
        .from(bookings)
        .where(
          and(
            eq(bookings.status, 'approved'),
            eq(bookings.inspectionStatus, 'pending'),
          ),
        ),
    ]);

    const stats = {
      pendingCount: Number(pendingCount ?? 0),
      approvedTodayCount: Number(approvedTodayCount ?? 0),
      activeRoomCount: Number(activeRoomCount ?? 0),
      totalRoomCount: Number(totalRoomCount ?? 0),
      pendingInspectionCount: Number(pendingInspectionCount ?? 0),
    };

    await this.valkey.set('dashboard:stats', stats, 30);
    return stats;
  }
}
