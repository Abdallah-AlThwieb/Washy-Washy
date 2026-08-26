import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, of, switchMap } from 'rxjs';
import { tap } from 'rxjs/operators';
import { IDEMPOTENT_KEY } from '../decorators';
import { RedisService } from '../../infra/redis/redis.service';

const TTL_SECONDS = 24 * 60 * 60;

/**
 * HTTP-level idempotency for money-moving endpoints.
 *
 * Mobile clients retry aggressively on flaky Jordanian mobile data. Without
 * this, a retried checkout double-charges. The client sends a stable
 * `Idempotency-Key`; we replay the first response for any repeat.
 *
 * In-flight duplicates get a 409 rather than a second execution.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const required = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required) return next.handle();

    const req = ctx.switchToHttp().getRequest();
    const key: string | undefined = req.headers?.['idempotency-key'];

    if (!key || key.length < 8 || key.length > 80) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'An Idempotency-Key header of 8-80 characters is required.',
      });
    }

    // Scope by user so one client cannot replay another's response.
    const cacheKey = `idem:${req.user?.id ?? 'anon'}:${key}`;

    return from(this.redis.client.get(cacheKey)).pipe(
      switchMap((cached) => {
        if (cached === 'IN_FLIGHT') {
          throw new ConflictException({
            code: 'REQUEST_IN_FLIGHT',
            message: 'An identical request is still being processed.',
          });
        }
        if (cached) return of(JSON.parse(cached));

        return from(this.redis.client.set(cacheKey, 'IN_FLIGHT', 'EX', 60, 'NX')).pipe(
          switchMap((acquired) => {
            if (!acquired) {
              throw new ConflictException({
                code: 'REQUEST_IN_FLIGHT',
                message: 'An identical request is still being processed.',
              });
            }
            return next.handle().pipe(
              tap({
                next: (body) => {
                  void this.redis.client.setex(cacheKey, TTL_SECONDS, JSON.stringify(body));
                },
                // Failures must NOT be cached — the client should be able to retry.
                error: () => {
                  void this.redis.client.del(cacheKey);
                },
              }),
            );
          }),
        );
      }),
    );
  }
}
