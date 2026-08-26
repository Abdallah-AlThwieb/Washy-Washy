import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

import { DispatchController } from './dispatch.controller';
import { DispatchService } from './dispatch.service';
import { CleanerService } from './cleaner.service';
import { NightDispatcherService } from './night-dispatcher.service';
import { RoutingService } from './routing.service';
import { DispatchProcessor } from './dispatch.processor';

import { ZonesModule } from '../zones/zones.module';
import { BookingsModule } from '../bookings/bookings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'dispatch' }),
    ZonesModule,
    BookingsModule,
    NotificationsModule,
    RealtimeModule,
  ],
  controllers: [DispatchController],
  providers: [
    DispatchService,
    CleanerService,
    NightDispatcherService,
    RoutingService,
    DispatchProcessor,
  ],
  exports: [DispatchService, NightDispatcherService, RoutingService, CleanerService],
})
export class DispatchModule implements OnModuleInit {
  constructor(@InjectQueue('dispatch') private readonly queue: Queue) {}

  /**
   * Register the repeatable sweeps once at boot.
   *
   * BullMQ deduplicates repeatable jobs by key, so this is safe to run on
   * every instance — a Cloud Run scale-out will not create duplicate timers.
   */
  async onModuleInit(): Promise<void> {
    await this.queue.add(
      'scan-due-bookings',
      {},
      { repeat: { pattern: '*/2 * * * *' }, jobId: 'repeat:scan-due' },
    );
    await this.queue.add(
      'expire-stale-bookings',
      {},
      { repeat: { pattern: '*/15 * * * *' }, jobId: 'repeat:expire-stale' },
    );
  }
}
