import { Module, OnModuleInit, forwardRef } from '@nestjs/common';

import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { BillingService } from './billing.service';

import { ZonesModule } from '../zones/zones.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { PaymentsService } from '../payments/payments.service';

@Module({
  imports: [ZonesModule, NotificationsModule, forwardRef(() => PaymentsModule)],
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, BillingService],
  exports: [SubscriptionsService, BillingService],
})
export class SubscriptionsModule implements OnModuleInit {
  constructor(
    private readonly payments: PaymentsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /**
   * Generate the first month of slots the moment the first charge settles,
   * so the customer sees their schedule immediately instead of waiting for
   * the hourly hydration sweep.
   */
  onModuleInit(): void {
    this.payments.subscriptionActivated$.on(async (subscriptionId) => {
      await this.subscriptions.generateSlots(subscriptionId);
    });
  }
}
