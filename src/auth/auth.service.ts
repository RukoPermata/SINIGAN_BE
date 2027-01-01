import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { and, eq, gte, lte, ne, or, sql } from 'drizzle-orm';
import { ValkeyService } from '../cache/valkey.service';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { wibMonthBounds } from '../common/utils/time.util';
import { DatabaseService } from '../database/database.service';
import { bookings, users, UserRow } from '../database/schema';
import {
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  UpdatePreferencesDto,
} from './dto/auth.dto';

const MONTHLY_BOOKING_LIMIT = 10;
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class AuthService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly valkey: ValkeyService,
  ) {}

  /** Injectable clock so the quota month can be pinned in tests. */
  private clock: () => Date = () => new Date();

  /** Test hook: fix the quota clock at [instant]. */
  setClockForTest(clock: () => Date): void {
    this.clock = clock;
  }

  private sanitizeUser(user: UserRow) {
    const { passwordHash: _removed, ...rest } = user;
    return rest;
  }

  private async issueTokens(user: UserRow) {
    const accessJti = Bun.randomUUIDv7();
    const refreshJti = Bun.randomUUIDv7();

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      identityNumber: user.identityNumber,
    };

    const accessSecret =
      this.configService.get<string>('JWT_SECRET') ??
      'change-me-access-secret-min-32-chars';
    const refreshSecret =
      this.configService.get<string>('JWT_REFRESH_SECRET') ??
      'change-me-refresh-secret-min-32-chars';

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        { ...payload, jti: accessJti },
        {
          secret: accessSecret,
          expiresIn: (this.configService.get<string>('JWT_ACCESS_EXPIRES_IN') ??
            '15m') as any,
        },
      ),
      this.jwtService.signAsync(
        { ...payload, jti: refreshJti },
        {
          secret: refreshSecret,
          expiresIn: (this.configService.get<string>('JWT_REFRESH_EXPIRES_IN') ??
            '7d') as any,
        },
      ),
    ]);

    await this.valkey.setRequired(
      `rt:${user.id}:${refreshJti}`,
      true,
      REFRESH_TTL_SECONDS,
    );

    return { accessToken, refreshToken };
  }

  async register(dto: RegisterDto) {
    // TODO(revert-before-submit): Admin self-registration is temporarily
    // enabled for testing only. Restore ForbiddenException + hardcoded
    // `role: 'student'` before final submission.
    const role = dto.role ?? 'student';

    const existing = await this.dbService.db
      .select({ id: users.id })
      .from(users)
      .where(
        or(
          eq(users.email, dto.email.toLowerCase().trim()),
          eq(users.identityNumber, dto.identityNumber.trim()),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictException('Email or NIM/NIP already registered');
    }

    const passwordHash = await Bun.password.hash(dto.password, {
      algorithm: 'argon2id',
    });

    const [created] = await this.dbService.db
      .insert(users)
      .values({
        id: `user-${Bun.randomUUIDv7()}`,
        name: dto.name.trim(),
        identityNumber: dto.identityNumber.trim(),
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        role,
        program: dto.program?.trim() ?? null,
        unit: dto.unit?.trim() ?? null,
      })
      .returning();

    const tokens = await this.issueTokens(created);
    return {
      user: this.sanitizeUser(created),
      ...tokens,
    };
  }

  async login(dto: LoginDto) {
    const identity = dto.identity.trim();
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(
        or(
          eq(users.email, identity.toLowerCase()),
          eq(users.identityNumber, identity),
        ),
      )
      .limit(1);

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const valid = await Bun.password.verify(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const tokens = await this.issueTokens(user);
    return {
      user: this.sanitizeUser(user),
      ...tokens,
    };
  }

  async refresh(dto: RefreshTokenDto) {
    const refreshSecret =
      this.configService.get<string>('JWT_REFRESH_SECRET') ??
      'change-me-refresh-secret-min-32-chars';

    let payload: { sub: string; jti?: string };
    try {
      payload = await this.jwtService.verifyAsync<{ sub: string; jti?: string }>(
        dto.refreshToken,
        { secret: refreshSecret },
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (!payload.jti) {
      throw new UnauthorizedException('Malformed refresh token');
    }

    const key = `rt:${payload.sub}:${payload.jti}`;

    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    // Consume only after the user is known and the new session can be stored:
    // an outage must never burn the last valid refresh credential.
    const tokens = await this.issueTokens(user);
    const issuedKey = `rt:${user.id}:${this.jtiOf(tokens.refreshToken)}`;
    let consumed: boolean | null;
    try {
      consumed = await this.valkey.take<boolean>(key);
    } catch (error) {
      await this.valkey.del(issuedKey);
      throw error;
    }
    if (!consumed) {
      await this.valkey.delRequired(issuedKey);
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    return {
      user: this.sanitizeUser(user),
      ...tokens,
    };
  }

  private jtiOf(refreshToken: string): string {
    const decoded = this.jwtService.decode<{ jti?: string }>(refreshToken);
    if (!decoded?.jti) throw new Error('Issued refresh token has no jti');
    return decoded.jti;
  }

  async logout(user: AuthUser, refreshToken?: string) {
    if (user.jti) {
      const nowSec = Math.floor(Date.now() / 1000);
      const ttl = user.exp ? Math.max(user.exp - nowSec, 60) : 900;
      await this.valkey.setRequired(`bl:${user.jti}`, true, ttl);
    }

    if (refreshToken) {
      try {
        const refreshSecret =
          this.configService.get<string>('JWT_REFRESH_SECRET') ??
          'change-me-refresh-secret-min-32-chars';
        const payload = await this.jwtService.verifyAsync<{
          sub: string;
          jti?: string;
        }>(refreshToken, { secret: refreshSecret });
        if (payload.jti) {
          await this.valkey.delRequired(`rt:${payload.sub}:${payload.jti}`);
        }
      } catch {
        // Ignore invalid refresh token during logout
      }
    }

    return { message: 'Logged out successfully' };
  }

  async getMe(userId: string) {
    const [user] = await this.dbService.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // The displayed quota is the current *WIB* month, matching the write
    // check: pending and approved count, rejection releases the unit.
    const { start: monthStart, end: monthEnd } = wibMonthBounds(this.clock());

    const [{ count }] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookings)
      .where(
        and(
          eq(bookings.userId, userId),
          ne(bookings.status, 'rejected'),
          gte(bookings.bookingDate, monthStart),
          lte(bookings.bookingDate, monthEnd),
        ),
      );

    const used = Number(count ?? 0);
    return {
      ...this.sanitizeUser(user),
      monthlyQuota: {
        used,
        limit: MONTHLY_BOOKING_LIMIT,
        remaining: Math.max(0, MONTHLY_BOOKING_LIMIT - used),
      },
    };
  }

  async updatePreferences(userId: string, dto: UpdatePreferencesDto) {
    const [updated] = await this.dbService.db
      .update(users)
      .set({
        notificationsEnabled: dto.notificationsEnabled,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();

    return this.sanitizeUser(updated);
  }
}
