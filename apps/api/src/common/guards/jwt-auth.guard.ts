import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UserStatus } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../decorators';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';

interface AccessTokenPayload {
  sub: string;
  role: string;
  phone: string;
  sid: string;
  jti: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token');

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(header.slice(7), {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Denylist check — logout and forced revocation take effect immediately
    // instead of waiting for the 15-minute access token to expire.
    if (await this.redis.client.exists(`revoked:${payload.jti}`)) {
      throw new UnauthorizedException('Token revoked');
    }

    // A suspended user must lose access mid-session, so we verify status.
    // Cached for 30s to keep this off the hot path of every request.
    const cacheKey = `usr:status:${payload.sub}`;
    let status = await this.redis.client.get(cacheKey);
    if (!status) {
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: { status: true },
      });
      status = user?.status ?? 'DELETED';
      await this.redis.client.setex(cacheKey, 30, status);
    }
    if (status !== UserStatus.ACTIVE) throw new UnauthorizedException('Account is not active');

    req.user = { id: payload.sub, role: payload.role, phone: payload.phone, sessionId: payload.sid };
    return true;
  }
}
