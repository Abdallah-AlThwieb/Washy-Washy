import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SlotStatus, SubscriptionStatus } from '@prisma/client';
import { addMonths } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { SubscriptionsService } from './subscriptions.service';
import { PaymentsService } from '../payments/payments.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  LOW_USAGE_ALERT_BPS,
  MAX_SUBSCRIPTION_CHARGE_FAILURES,
  SUBSCRIPTION_DUNNING_HOURS,
} from '../../common/business-rules';

/**
 * Recurring billing and the slot pipeline.
 *
 * Three scheduled jobs:
 *   • renew   — charge subscriptions whose period has ended
 *   • dun     — retry failed charges on a decaying schedule
 *   • hydrate — turn upcoming slots into bookings a day ahead
 *
 * All of them take a Redis lock so a multi-instance deployment charges each
 * customer exactly once.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly subscriptions: SubscriptionsService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** 02:00 UTC (05:00 Amman) — quiet hours, before the morning shift. */
  @Cron('0 2 * * *', { name: 'renew-subscriptions' })
  async renewDue(): Promise<void> {
    await this.redis.withLock('subscription-renewal', 15 * 60_000, async () => {
      const due = await this.prisma.subscription.findMany({
        where: {
          status: SubscriptionStatus.ACTIVE,
          cancelAtPeriodEnd: false,
          nextBillingAt: { lte: new Date() },
        },
        include: { plan: true, user: { select: { locale: true } } },
        take: 500,
      });

      this.logger.log(`Renewing ${due.length} subscription(s)`);

      for (const subscription of due) {
        await this.chargeCycle(subscription.id).catch((err) =>
          this.logger.error(`Renewal failed for ${subscription.id}: ${err.message}`),
        );
      }

      // Subscriptions the customer cancelled at period end simply lapse.
      await this.prisma.subscription.updateMany({
        where: {
          status: SubscriptionStatus.ACTIVE,
          cancelAtPeriodEnd: true,
          currentPeriodEnd: { lte: new Date() },
        },
        data: { status: SubscriptionStatus.CANCELLED, cancelledAt: new Date() },
      });
    });
  }

  /**
   * Charge one cycle.
   *
   * On success the period rolls forward and a fresh batch of slots is
   * generated. On failure the subscription goes PAST_DUE and enters dunning —
   * we do NOT cut service on the first decline, because a Jordanian card
   * failing once is very often a daily-limit issue, not a dead card.
   */
  async chargeCycle(subscriptionId: string): Promise<boolean> {
    const subscription = await this.prisma.subscription.findUniqueOrThrow({
      where: { id: subscriptionId },
      include: { plan: true },
    });

    const result = await this.payments.chargeSubscription(subscription);

    if (result.success) {
      const newStart = subscription.currentPeriodEnd;
      const newEnd = addMonths(newStart, 1);

      await this.prisma.subscription.update({
        where: { id: subscriptionId },
        data: {
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: newStart,
          currentPeriodEnd: newEnd,
          nextBillingAt: newEnd,
          failedChargeCount: 0,
          // Entitlements reset with the cycle — unused washes do not roll over.
          washesUsedThisCycle: 0,
          reschedulesUsedThisCycle: 0,
          pauseCyclesUsed: 0,
        },
      });

      await this.flagLowUsage(subscription.id, subscription.washesUsedThisCycle, subscription.plan.washesPerMonth);
      await this.subscriptions.generateSlots(subscriptionId);
      await this.notifications.notifySubscriptionRenewed(subscription, result.paymentId);
      return true;
    }

    const failures = subscription.failedChargeCount + 1;
    const exhausted = failures >= MAX_SUBSCRIPTION_CHARGE_FAILURES;

    await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: {
        status: exhausted ? SubscriptionStatus.CANCELLED : SubscriptionStatus.PAST_DUE,
        failedChargeCount: failures,
        cancelledAt: exhausted ? new Date() : null,
        cancellationReason: exhausted ? 'Payment failed after all retries' : null,
        nextBillingAt: exhausted
          ? null
          : new Date(Date.now() + SUBSCRIPTION_DUNNING_HOURS[failures] * 3_600_000),
      },
    });

    await this.notifications.notifyPaymentFailed(subscription, failures, exhausted, result.failureMessage);

    if (exhausted) {
      this.logger.warn(`Subscription ${subscriptionId} cancelled after ${failures} failed charges`);
      await this.prisma.subscriptionSlot.updateMany({
        where: { subscriptionId, status: SlotStatus.PLANNED },
        data: { status: SlotStatus.FORFEITED },
      });
    }

    return false;
  }

  /** Hourly dunning sweep for PAST_DUE subscriptions whose retry is due. */
  @Cron('30 * * * *', { name: 'dun-past-due' })
  async runDunning(): Promise<void> {
    await this.redis.withLock('subscription-dunning', 10 * 60_000, async () => {
      const due = await this.prisma.subscription.findMany({
        where: { status: SubscriptionStatus.PAST_DUE, nextBillingAt: { lte: new Date() } },
        select: { id: true },
        take: 200,
      });

      for (const subscription of due) {
        await this.chargeCycle(subscription.id).catch((err) =>
          this.logger.error(`Dunning retry failed for ${subscription.id}: ${err.message}`),
        );
      }
    });
  }

  /**
   * Turn slots due in the next ~30 hours into bookings.
   *
   * Runs hourly and well ahead of the 6-hour freeze so a night route builder
   * at 21:00 always sees the bookings it needs to plan.
   */
  @Cron('15 * * * *', { name: 'hydrate-slots' })
  async hydrateUpcomingSlots(): Promise<void> {
    await this.redis.withLock('slot-hydration', 5 * 60_000, async () => {
      const horizon = new Date(Date.now() + 30 * 3_600_000);

      const slots = await this.prisma.subscriptionSlot.findMany({
        where: {
          status: SlotStatus.PLANNED,
          bookingId: null,
          scheduledFor: { lte: horizon, gte: new Date() },
          subscription: { status: SubscriptionStatus.ACTIVE },
        },
        select: { id: true },
        take: 500,
      });

      let created = 0;
      for (const slot of slots) {
        const bookingId = await this.subscriptions
          .materialiseSlot(slot.id)
          .catch((err) => {
            this.logger.error(`Slot ${slot.id} materialisation failed: ${err.message}`);
            return null;
          });
        if (bookingId) created++;
      }

      if (created) this.logger.log(`Materialised ${created} subscription slot(s) into bookings`);
    });
  }

  /**
   * Mark subscriptions where the customer barely used their entitlement.
   * A silent renewal on an unused plan is the fastest route to a chargeback.
   */
  private async flagLowUsage(subscriptionId: string, used: number, entitled: number): Promise<void> {
    if (entitled === 0) return;
    const usageBps = Math.round((used / entitled) * 10_000);
    if (usageBps >= LOW_USAGE_ALERT_BPS) return;

    this.logger.warn(
      `Subscription ${subscriptionId} used ${used}/${entitled} washes last cycle — churn risk`,
    );
    await this.redis.client.setex(`churn-risk:${subscriptionId}`, 30 * 86_400, String(usageBps));
  }

  /** Lock slots that have entered the freeze window so the UI is honest. */
  @Cron('*/10 * * * *', { name: 'lock-frozen-slots' })
  async lockFrozenSlots(): Promise<void> {
    const boundary = new Date(Date.now() + 6 * 3_600_000);
    await this.prisma.subscriptionSlot.updateMany({
      where: { status: SlotStatus.PLANNED, lockedAt: null, scheduledFor: { lte: boundary } },
      data: { lockedAt: new Date() },
    });
  }
}
