import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { RATE_LIMIT_KEY, RateLimitOptions } from '../decorators';
import { RedisService } from '../../infra/redis/redis.service';
import { pepperedHash } from '../utils/crypto.util';

/** Trust the first hop only — Cloud Run / the LB sets X-Forwarded-For. */
export function clientIp(req: any): string {
  const xff: string | undefined = req.headers?.['x-forwarded-for'];
  if (xff) return xff.split(',')[0].trim();
  return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!options) return true;

    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    const pepper = this.config.getOrThrow<string>('HASH_PEPPER');

    let bucket: string;
    switch (options.by ?? 'ip') {
      case 'user':
        bucket = `u:${req.user?.id ?? 'anon'}`;
        break;
      case 'phone':
        bucket = `p:${pepperedHash(String(req.body?.phone ?? ''), pepper)}`;
        break;
      default:
        bucket = `i:${pepperedHash(clientIp(req), pepper)}`;
    }

    const route = `${req.method}:${req.routeOptions?.url ?? req.url}`;
    const remaining = await this.redis.consume(
      `${route}:${bucket}`,
      options.limit,
      options.windowSeconds,
    );

    res.header?.('X-RateLimit-Limit', String(options.limit));
    res.header?.('X-RateLimit-Remaining', String(Math.max(0, remaining)));

    if (remaining < 0) {
      res.header?.('Retry-After', String(options.windowSeconds));
      throw new HttpException(
        { message: 'Too many requests. Please try again later.', code: 'RATE_LIMITED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
