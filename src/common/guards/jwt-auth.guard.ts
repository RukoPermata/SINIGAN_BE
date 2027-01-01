import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ValkeyService } from '../../cache/valkey.service';
import type { AuthUser } from '../decorators/current-user.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly reflector: Reflector,
    private readonly valkey: ValkeyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: AuthUser;
    }>();

    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid Authorization header');
    }

    const token = authHeader.slice(7).trim();
    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        email: string;
        role: 'student' | 'admin';
        name: string;
        identityNumber: string;
        jti?: string;
        exp?: number;
      }>(token, {
        secret:
          this.configService.get<string>('JWT_SECRET') ??
          'change-me-access-secret-min-32-chars',
      });

      if (payload.jti) {
        const blacklisted = await this.valkey.getRequired<boolean>(`bl:${payload.jti}`);
        if (blacklisted) {
          throw new UnauthorizedException('Token has been revoked');
        }
      }

      request.user = {
        id: payload.sub,
        email: payload.email,
        role: payload.role,
        name: payload.name,
        identityNumber: payload.identityNumber,
        jti: payload.jti,
        exp: payload.exp,
      };
      return true;
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
