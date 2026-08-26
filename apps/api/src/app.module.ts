import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bullmq';
import { JwtModule } from '@nestjs/jwt';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'crypto';

import { loadConfiguration } from './infra/config/configuration';
import { PrismaModule } from './infra/prisma/prisma.module';
import { RedisModule } from './infra/redis/redis.module';
import { StorageModule } from './infra/storage/storage.module';
import { FirebaseModule } from './infra/firebase/firebase.module';

import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';

import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';
import { LocationsModule } from './modules/locations/locations.module';
import { ZonesModule } from './modules/zones/zones.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ProofsModule } from './modules/proofs/proofs.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { PromoModule } from './modules/promo/promo.module';
import { AdminModule } from './modules/admin/admin.module';
import { HealthModule } from './modules/health/health.module';
import { RealtimeModule } from './modules/realtime/realtime.module';


/** Is pino-pretty resolvable from here? False in the production image. */
function prettyTransportAvailable(): boolean {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // validate, not load: ConfigService.get() reads the validated object
      // BEFORE process.env, but with load the raw env string wins, so every
      // config.get<number>() silently returned a string. expandVariables lets
      // Cloud Run inject composed connection strings.
      validate: () => loadConfiguration() as unknown as Record<string, unknown>,
      expandVariables: true,
    }),

    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('LOG_LEVEL', 'info'),
          genReqId: (req) => (req.headers['x-request-id'] as string) ?? randomUUID(),
          // Never let a token or a phone number reach the log sink.
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["idempotency-key"]',
              'req.body.phone',
              'req.body.code',
              'req.body.password',
              'req.body.accessNotes',
              'res.headers["set-cookie"]',
            ],
            censor: '[redacted]',
          },
          // Pretty logs in development only, and only if pino-pretty is
          // actually installed. The production image ships without dev
          // dependencies, so a stray NODE_ENV=development there would
          // otherwise take the whole process down at boot rather than just
          // logging as JSON.
          transport:
            config.get('NODE_ENV') === 'development' && prettyTransportAvailable()
              ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
              : undefined,
        },
      }),
    }),

    ScheduleModule.forRoot(),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = new URL(config.getOrThrow<string>('REDIS_URL'));
        return {
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            password: url.password || undefined,
            maxRetriesPerRequest: null,
          },
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 2_000 },
            removeOnComplete: { age: 3_600, count: 1_000 },
            removeOnFail: { age: 7 * 24 * 3_600 },
          },
        };
      },
    }),

    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        signOptions: {
          expiresIn: config.get<string>('JWT_ACCESS_TTL', '15m'),
          issuer: 'washywashy.jo',
          audience: 'washy-clients',
        },
      }),
    }),

    PrismaModule,
    RedisModule,
    StorageModule,
    FirebaseModule,

    AuthModule,
    UsersModule,
    VehiclesModule,
    LocationsModule,
    ZonesModule,
    CatalogModule,
    BookingsModule,
    SubscriptionsModule,
    DispatchModule,
    PaymentsModule,
    WalletModule,
    NotificationsModule,
    ProofsModule,
    ReviewsModule,
    PromoModule,
    AdminModule,
    RealtimeModule,
    HealthModule,
  ],
  providers: [
    // Order matters: authenticate → authorise → throttle.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}
