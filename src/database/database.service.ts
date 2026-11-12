import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SQL } from 'bun';
import { drizzle, BunSQLDatabase } from 'drizzle-orm/bun-sql';
import * as schema from './schema';

export type DrizzleDB = BunSQLDatabase<typeof schema>;

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly client: SQL;
  public readonly db: DrizzleDB;

  constructor(private readonly configService: ConfigService) {
    const url =
      this.configService.get<string>('DATABASE_URL') ??
      'postgresql://sinigan:sinigan_secret@localhost:5432/sinigan';

    this.client = new SQL(url);
    this.db = drizzle(this.client, { schema });
  }

  async ping(): Promise<boolean> {
    try {
      await this.client`SELECT 1`;
      return true;
    } catch (error) {
      this.logger.error('PostgreSQL ping failed', error);
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.close();
    } catch (error) {
      this.logger.warn('Error closing PostgreSQL client', error);
    }
  }
}
