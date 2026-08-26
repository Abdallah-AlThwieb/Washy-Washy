import { INestApplication, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      log: [
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
        ...(process.env.NODE_ENV === 'development'
          ? ([{ emit: 'event', level: 'query' }] as const)
          : []),
      ],
      errorFormat: 'minimal',
    });
  }

  async onModuleInit(): Promise<void> {
    (this as any).$on('warn', (e: Prisma.LogEvent) => this.logger.warn(e.message));
    (this as any).$on('error', (e: Prisma.LogEvent) => this.logger.error(e.message));

    if (process.env.NODE_ENV === 'development') {
      (this as any).$on('query', (e: Prisma.QueryEvent) => {
        // Surface slow queries early rather than discovering them in production.
        if (e.duration > 200) this.logger.warn(`SLOW ${e.duration}ms :: ${e.query}`);
      });
    }

    await this.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  enableShutdownHooks(app: INestApplication): void {
    process.on('beforeExit', () => void app.close());
  }

  /**
   * Run work inside a SERIALIZABLE transaction with bounded retries.
   *
   * Money movement and slot claiming both race under load; serialisable +
   * retry is simpler to reason about than hand-rolled row locks.
   */
  async serializable<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, retries = 3): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await this.$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5_000,
          timeout: 15_000,
        });
      } catch (err) {
        lastError = err;
        const code = (err as Prisma.PrismaClientKnownRequestError)?.code;
        // 40001 serialisation failure surfaces as P2034 write conflict.
        if (code !== 'P2034' || attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, 25 * 2 ** attempt + Math.random() * 25));
      }
    }
    throw lastError;
  }
}
