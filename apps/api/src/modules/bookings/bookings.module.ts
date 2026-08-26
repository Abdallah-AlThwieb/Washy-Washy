import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { PricingService } from './pricing.service';
import { AvailabilityService } from './availability.service';

import { ZonesModule } from '../zones/zones.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'dispatch' }),
    ZonesModule,
    NotificationsModule,
    WalletModule,
  ],
  controllers: [BookingsController],
  providers: [BookingsService, PricingService, AvailabilityService],
  exports: [BookingsService, PricingService],
})
export class BookingsModule {}
