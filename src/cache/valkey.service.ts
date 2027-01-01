import {
  Injectable,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisClient } from 'bun';

@Injectable()
export class ValkeyService implements OnModuleDestroy {
  private readonly logger = new Logger(ValkeyService.name);
  private readonly client: RedisClient;

  constructor(private readonly configService: ConfigService) {
    const url =
      this.configService.get<string>('VALKEY_URL') ?? 'redis://localhost:6379';
    this.client = new RedisClient(url);
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.warn(`Valkey get failed for key "${key}": ${String(error)}`);
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds > 0) {
        await this.client.set(key, serialized, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, serialized);
      }
    } catch (error) {
      this.logger.warn(`Valkey set failed for key "${key}": ${String(error)}`);
    }
  }

  /**
   * Session-critical writes: unlike best-effort `set`, a failure is surfaced
   * as 503 so callers never believe a session was persisted when it was not.
   */
  async setRequired(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds > 0) {
        await this.client.set(key, serialized, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, serialized);
      }
    } catch (error) {
      this.logger.error(`Valkey required set failed for key "${key}": ${String(error)}`);
      throw new ServiceUnavailableException('Session store unavailable');
    }
  }

  /**
   * Atomically read and delete a key. Returns null when the key is absent.
   * Throws 503 when the cache itself is unreachable, so callers can tell a
   * cache miss from an outage.
   */
  async take<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.getdel(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.error(`Valkey take failed for key "${key}": ${String(error)}`);
      throw new ServiceUnavailableException('Session store unavailable');
    }
  }

  /**
   * Session-critical read: throws 503 on cache failure instead of returning
   * null, so a revocation check can never silently pass during an outage.
   */
  async getRequired<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logger.error(`Valkey required get failed for key "${key}": ${String(error)}`);
      throw new ServiceUnavailableException('Session store unavailable');
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.client.del(...keys);
    } catch (error) {
      this.logger.warn(`Valkey del failed: ${String(error)}`);
    }
  }

  async delRequired(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.client.del(...keys);
    } catch (error) {
      this.logger.error(`Valkey required del failed: ${String(error)}`);
      throw new ServiceUnavailableException('Session store unavailable');
    }
  }

  async delByPrefix(prefix: string): Promise<void> {
    try {
      const keys = await this.client.keys(`${prefix}*`);
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
    } catch (error) {
      this.logger.warn(
        `Valkey delByPrefix failed for "${prefix}": ${String(error)}`,
      );
    }
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch (error) {
      this.logger.warn(`Valkey ping failed: ${String(error)}`);
      return false;
    }
  }

  onModuleDestroy(): void {
    try {
      this.client.close();
    } catch (error) {
      this.logger.warn(`Error closing Valkey client: ${String(error)}`);
    }
  }
}
