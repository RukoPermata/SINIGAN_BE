import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { notifications } from '../database/schema';

/**
 * Executor for a notification write: the pool or a transaction handle, so a
 * booking write and its notice commit or roll back together.
 */
export type NotificationExecutor = Pick<DatabaseService['db'], 'insert'>;

export type NotificationType =
  | 'booking_created'
  | 'booking_approved'
  | 'booking_rejected'
  | 'inspection_verified'
  | 'inspection_flagged'
  | 'system';

@Injectable()
export class NotificationsService {
  constructor(private readonly dbService: DatabaseService) {}

  async create(
    params: {
      userId: string;
      bookingId?: string;
      title: string;
      message: string;
      type: NotificationType;
    },
    executor: NotificationExecutor = this.dbService.db,
  ) {
    const [created] = await executor
      .insert(notifications)
      .values({
        id: `notif-${Bun.randomUUIDv7()}`,
        userId: params.userId,
        bookingId: params.bookingId ?? null,
        title: params.title,
        message: params.message,
        type: params.type,
      })
      .returning();
    return created;
  }

  async findForUser(userId: string) {
    const [items, [{ unreadCount }]] = await Promise.all([
      this.dbService.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(50),
      this.dbService.db
        .select({ unreadCount: sql<number>`count(*)::int` })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            eq(notifications.isRead, false),
          ),
        ),
    ]);

    return {
      items,
      unreadCount: Number(unreadCount ?? 0),
    };
  }

  async markRead(id: string, userId: string) {
    const [updated] = await this.dbService.db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning();
    return updated ?? { id, isRead: true };
  }

  async markAllRead(userId: string) {
    await this.dbService.db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(eq(notifications.userId, userId), eq(notifications.isRead, false)),
      );
    return { message: 'All notifications marked as read' };
  }
}
