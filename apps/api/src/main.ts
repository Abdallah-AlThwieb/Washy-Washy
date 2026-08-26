import 'reflect-metadata';
import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import multipart from '@fastify/multipart';
import { randomUUID } from 'crypto';

import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { corsOrigins, loadConfiguration } from './infra/config/configuration';
import { PrismaService } from './infra/prisma/prisma.service';
import { MAX_PROOF_BYTES } from './common/business-rules';

async function bootstrap(): Promise<void> {
  // Validate the environment before Nest touches anything.
  const config = loadConfiguration();
  process.env.TZ = 'UTC'; // Server runs in UTC; Amman conversion is explicit.

  const adapter = new FastifyAdapter({
    trustProxy: true, // behind Cloud Run's LB
    bodyLimit: MAX_PROOF_BYTES + 1024 * 1024,
    genReqId: (req: { headers: Record<string, unknown> }) =>
      (req.headers['x-request-id'] as string) ?? randomUUID(),
    // Jordanian mobile networks are lossy — a generous keep-alive cuts reconnects.
    keepAliveTimeout: 65_000,
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
  });

  await app.register(helmet, {
    contentSecurityPolicy: config.NODE_ENV === 'production' ? undefined : false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
  });
  await app.register(compress, { global: true, threshold: 1024 });
  await app.register(multipart, {
    limits: { fileSize: MAX_PROOF_BYTES, files: 5 },
  });

  app.enableCors({
    origin: corsOrigins(config),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'Idempotency-Key',
      'X-Request-Id',
      'Accept-Language',
      'X-App-Version',
      'X-Device-Id',
    ],
    exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'Retry-After'],
    maxAge: 86_400,
  });

  app.setGlobalPrefix(config.API_PREFIX, { exclude: ['health', 'health/ready', 'metrics'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown properties
      forbidNonWhitelisted: true, // and reject requests that send them
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      stopAtFirstError: false,
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());

  // Swagger is never exposed in production — the spec is published to Postman instead.
  if (config.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Washy Washy API')
      .setDescription('Mobile car wash platform for Jordan — customer, cleaner and admin surfaces.')
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
      .addTag('auth', 'Phone/OTP authentication and session management')
      .addTag('bookings', 'One-time and subscription wash bookings')
      .addTag('subscriptions', 'Monthly plans, slots, pause and reschedule')
      .addTag('dispatch', 'Cleaner-facing job flow and night routes')
      .addTag('payments', 'Checkout, wallet, webhooks')
      .addTag('admin', 'Operations dashboard')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  app.get(PrismaService).enableShutdownHooks(app);
  app.enableShutdownHooks();

  await app.listen(config.PORT, '0.0.0.0');
  Logger.log(`Washy Washy API listening on :${config.PORT} (${config.NODE_ENV})`, 'Bootstrap');
}

void bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Fatal boot error:', err);
  process.exit(1);
});
