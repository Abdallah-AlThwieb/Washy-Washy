import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { Public } from '../../common/decorators';

@ApiExcludeController()
// VERSION_NEUTRAL: the probes must live at /health and /health/ready. They are
// excluded from the global prefix in main.ts, but URI versioning would still
// push them to /v1/health, which is not what the load balancer is configured
// to poll.
@Controller({ version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Liveness. Must stay dependency-free — if this checked the database, a
   * brief Cloud SQL blip would make Cloud Run kill every healthy container.
   */
  @Public()
  @Get('health')
  live() {
    return { status: 'ok', uptime: Math.round(process.uptime()), version: process.env.APP_VERSION ?? 'dev' };
  }

  /**
   * Readiness. This one does check dependencies — an instance that cannot
   * reach Postgres should be pulled out of the load balancer, not restarted.
   */
  @Public()
  @Get('health/ready')
  async ready() {
    const checks: Record<string, { ok: boolean; latencyMs?: number; error?: string }> = {};

    const timed = async (name: string, fn: () => Promise<unknown>) => {
      const started = Date.now();
      try {
        await fn();
        checks[name] = { ok: true, latencyMs: Date.now() - started };
      } catch (err) {
        checks[name] = { ok: false, error: (err as Error).message.slice(0, 120) };
      }
    };

    await Promise.all([
      timed('postgres', () => this.prisma.$queryRaw`SELECT 1`),
      timed('postgis', () => this.prisma.$queryRaw`SELECT PostGIS_Version()`),
      timed('redis', () => this.redis.client.ping()),
    ]);

    const ok = Object.values(checks).every((c) => c.ok);
    return { status: ok ? 'ready' : 'degraded', checks };
  }
}
