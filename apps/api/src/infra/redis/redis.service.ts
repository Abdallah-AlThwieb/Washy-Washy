import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(config: ConfigService) {
    this.client = new Redis(config.getOrThrow<string>('REDIS_URL'), {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 200, 3_000),
    });
    this.client.on('error', (e) => this.logger.error(`Redis: ${e.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }

  /**
   * Sliding-window rate limiter backed by a sorted set.
   * Returns the remaining allowance; -1 means the caller is over the limit.
   */
  async consume(key: string, limit: number, windowSeconds: number): Promise<number> {
    const now = Date.now();
    const windowStart = now - windowSeconds * 1000;
    const redisKey = `rl:${key}`;

    const pipeline = this.client.multi();
    pipeline.zremrangebyscore(redisKey, 0, windowStart);
    pipeline.zadd(redisKey, now, `${now}-${Math.random().toString(36).slice(2, 8)}`);
    pipeline.zcard(redisKey);
    pipeline.expire(redisKey, windowSeconds);

    const results = await pipeline.exec();
    const count = (results?.[2]?.[1] as number) ?? 0;
    return count > limit ? -1 : limit - count;
  }

  /**
   * Best-effort distributed lock. Used to stop two dispatcher workers from
   * assigning the same booking.
   */
  async withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T | null> {
    const token = `${process.pid}-${Date.now()}-${Math.random()}`;
    const acquired = await this.client.set(`lock:${key}`, token, 'PX', ttlMs, 'NX');
    if (!acquired) return null;
    try {
      return await fn();
    } finally {
      // Only release the lock if we still hold it.
      await this.client.eval(
        `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`,
        1,
        `lock:${key}`,
        token,
      );
    }
  }
}
