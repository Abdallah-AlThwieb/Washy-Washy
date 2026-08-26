import { Injectable, Logger } from '@nestjs/common';
import {
  Booking,
  NotificationChannel,
  Subscription,
  SubscriptionPlan,
  TimeWindow,
} from '@prisma/client';
import { format } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { FirebaseService } from '../../infra/firebase/firebase.service';
import { TEMPLATES, TemplateKey, Vars, render } from './notification-templates';
import { TIMEZONE } from '../../common/business-rules';
import { formatFils } from '../../common/utils/money.util';

/**
 * Every outbound message goes through here.
 *
 * Two reasons for the indirection: the copy is bilingual and lives in one
 * file, and every send is logged so support can answer "did they get told?"
 * without guessing.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly firebase: FirebaseService,
  ) {}

  // ─────────────────────────────── Core ─────────────────────────────────────

  async send(
    userId: string,
    key: TemplateKey,
    vars: Vars,
    data: Record<string, string> = {},
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { locale: true, devices: { select: { id: true, fcmToken: true } } },
    });
    if (!user) return;

    const locale = user.locale as 'ar' | 'en';
    const rendered = render(key, locale, vars);
    const template = TEMPLATES[key] as { timeSensitive?: boolean };

    // Log first, deliver second — a push that fails still leaves a trace, and
    // the in-app inbox works even when the device token is dead.
    const log = await this.prisma.notificationLog.create({
      data: {
        userId,
        channel: NotificationChannel.PUSH,
        templateKey: key,
        titleAr: render(key, 'ar', vars).title,
        titleEn: render(key, 'en', vars).title,
        bodyAr: render(key, 'ar', vars).body,
        bodyEn: render(key, 'en', vars).body,
        data,
        bookingId: data.bookingId,
      },
    });

    const tokens = user.devices.map((d) => d.fcmToken);
    if (tokens.length === 0) return;

    const { successCount, deadTokens } = await this.firebase.sendToTokens(tokens, {
      title: rendered.title,
      body: rendered.body,
      data: { ...data, templateKey: key, notificationId: log.id },
      channelId: rendered.channelId,
      timeSensitive: template.timeSensitive,
    });

    if (deadTokens.length) {
      await this.prisma.deviceToken.deleteMany({ where: { fcmToken: { in: deadTokens } } });
      this.logger.debug(`Pruned ${deadTokens.length} dead device token(s)`);
    }

    await this.prisma.notificationLog.update({
      where: { id: log.id },
      data: { sentAt: successCount > 0 ? new Date() : null },
    });
  }

  // ────────────────────── Booking lifecycle notifications ───────────────────

  async notifyBookingConfirmed(booking: Booking): Promise<void> {
    await this.send(
      booking.customerId,
      'BOOKING_CONFIRMED',
      {
        carLabel: booking.snapshotCarLabel,
        reference: booking.reference,
        time: this.formatLocal(booking.scheduledStart, booking.window),
      },
      { bookingId: booking.id, deeplink: `bariq://booking/${booking.id}` },
    );
  }

  async notifyEnRoute(booking: Booking): Promise<void> {
    const cleaner = booking.cleanerId
      ? await this.prisma.cleanerProfile.findUnique({
          where: { id: booking.cleanerId },
          select: { user: { select: { fullName: true } } },
        })
      : null;

    await this.send(
      booking.customerId,
      'CLEANER_EN_ROUTE',
      {
        cleanerName: cleaner?.user.fullName ?? 'Your cleaner',
        etaMinutes: booking.etaMinutes ?? 15,
      },
      { bookingId: booking.id, deeplink: `bariq://track/${booking.trackingToken}` },
    );
  }

  async notifyWashStarted(booking: Booking): Promise<void> {
    await this.send(
      booking.customerId,
      'WASH_STARTED',
      { carLabel: booking.snapshotCarLabel },
      { bookingId: booking.id },
    );
  }

  /**
   * Completion. A night job gets the "Good morning" variant on a silent
   * channel — waking someone at 3 AM to tell them their car is clean would
   * undermine the entire proposition.
   */
  async notifyCompleted(booking: Booking): Promise<void> {
    const isNight = booking.window === TimeWindow.NIGHT;
    await this.send(
      booking.customerId,
      isNight ? 'NIGHT_COMPLETED' : 'WASH_COMPLETED',
      { carLabel: booking.snapshotCarLabel, reference: booking.reference },
      { bookingId: booking.id, deeplink: `bariq://booking/${booking.id}/photos` },
    );
  }

  async notifyUnreachable(booking: Booking): Promise<void> {
    await this.send(
      booking.customerId,
      'CAR_UNREACHABLE',
      {
        parkingSpot: [booking.snapshotParkingFloor, booking.snapshotParkingSpot]
          .filter(Boolean)
          .join(' · '),
        reference: booking.reference,
      },
      { bookingId: booking.id },
    );
  }

  async notifyOpsCancelled(booking: Booking, reason: string): Promise<void> {
    await this.send(
      booking.customerId,
      'OPS_CANCELLED',
      { reference: booking.reference, reason },
      { bookingId: booking.id },
    );
  }

  async notifyNightDeferred(bookingId: string, newStart: Date): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { customerId: true, id: true },
    });
    if (!booking) return;
    await this.send(
      booking.customerId,
      'NIGHT_DEFERRED',
      { time: this.formatLocal(newStart, TimeWindow.MORNING) },
      { bookingId },
    );
  }

  // ──────────────────────── Subscription notifications ──────────────────────

  async notifySubscriptionActivated(
    subscription: Subscription & { plan: SubscriptionPlan },
  ): Promise<void> {
    const firstSlot = await this.prisma.subscriptionSlot.findFirst({
      where: { subscriptionId: subscription.id },
      orderBy: { scheduledFor: 'asc' },
      select: { scheduledFor: true, window: true },
    });

    await this.send(
      subscription.userId,
      'SUBSCRIPTION_ACTIVE',
      {
        planName: subscription.plan.nameEn,
        time: firstSlot
          ? this.formatLocal(firstSlot.scheduledFor, firstSlot.window)
          : 'your chosen day',
      },
      { subscriptionId: subscription.id },
    );
  }

  async notifySubscriptionRenewed(
    subscription: Subscription & { plan: SubscriptionPlan },
    paymentId?: string,
  ): Promise<void> {
    await this.send(
      subscription.userId,
      'SUBSCRIPTION_RENEWED',
      {
        planName: subscription.plan.nameEn,
        amount: formatFils(subscription.priceFilsLocked),
        count: subscription.plan.washesPerMonth,
      },
      { subscriptionId: subscription.id, paymentId: paymentId ?? '' },
    );
  }

  async notifyPaymentFailed(
    subscription: Subscription & { plan: SubscriptionPlan },
    attempt: number,
    final: boolean,
    reason?: string,
  ): Promise<void> {
    await this.send(
      subscription.userId,
      final ? 'PAYMENT_FAILED_FINAL' : 'PAYMENT_FAILED',
      {
        amount: formatFils(subscription.priceFilsLocked),
        attempts: attempt,
        planName: subscription.plan.nameEn,
        reason,
      },
      { subscriptionId: subscription.id, deeplink: 'bariq://payment-methods' },
    );
  }

  async notifySubscriptionCancelled(
    subscription: Subscription,
    immediate: boolean,
    washesRemaining: number,
  ): Promise<void> {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: subscription.planId },
      select: { nameEn: true },
    });
    await this.send(
      subscription.userId,
      'SUBSCRIPTION_CANCELLED',
      { planName: plan?.nameEn ?? 'Your plan', count: immediate ? 0 : washesRemaining },
      { subscriptionId: subscription.id },
    );
  }

  // ─────────────────────── Cleaner-facing notifications ─────────────────────

  async notifyJobOffer(
    cleanerUserId: string,
    booking: Booking,
    distanceM: number,
    ttlSeconds: number,
  ): Promise<void> {
    await this.send(
      cleanerUserId,
      'JOB_OFFER',
      { carLabel: booking.snapshotCarLabel, count: distanceM, etaMinutes: ttlSeconds },
      {
        bookingId: booking.id,
        reference: booking.reference,
        deeplink: `bariq-cleaner://offer/${booking.id}`,
        expiresAt: String(Date.now() + ttlSeconds * 1000),
      },
    );
  }

  async notifyCleanerAssigned(booking: Booking): Promise<void> {
    if (!booking.cleanerId) return;
    const cleaner = await this.prisma.cleanerProfile.findUnique({
      where: { id: booking.cleanerId },
      select: { userId: true },
    });
    if (!cleaner) return;

    await this.send(
      cleaner.userId,
      'JOB_ASSIGNED',
      {
        reference: booking.reference,
        carLabel: booking.snapshotCarLabel,
        parkingSpot: [booking.snapshotParkingFloor, booking.snapshotParkingSpot]
          .filter(Boolean)
          .join(' · '),
      },
      { bookingId: booking.id, deeplink: `bariq-cleaner://job/${booking.id}` },
    );
  }

  async notifyCleanerJobCancelled(booking: Booking): Promise<void> {
    if (!booking.cleanerId) return;
    const cleaner = await this.prisma.cleanerProfile.findUnique({
      where: { id: booking.cleanerId },
      select: { userId: true },
    });
    if (!cleaner) return;
    await this.send(
      cleaner.userId,
      'JOB_CANCELLED',
      { reference: booking.reference },
      { bookingId: booking.id },
    );
  }

  async notifyNightRouteAssigned(
    cleanerUserId: string,
    routeCode: string,
    stops: number,
    startsAt: Date,
  ): Promise<void> {
    await this.send(
      cleanerUserId,
      'NIGHT_ROUTE_ASSIGNED',
      { count: stops, time: this.formatLocal(startsAt, TimeWindow.NIGHT), reference: routeCode },
      { routeCode, deeplink: 'bariq-cleaner://route/tonight' },
    );
  }

  /**
   * Ops escalation. Deliberately not a push to customers — it goes to the
   * dispatcher dashboard's alert feed via the notification log.
   */
  async notifyOpsEscalation(bookingId: string, reference: string): Promise<void> {
    const dispatchers = await this.prisma.user.findMany({
      where: { role: { in: ['DISPATCHER', 'ADMIN'] }, status: 'ACTIVE' },
      select: { id: true },
    });

    await Promise.all(
      dispatchers.map((d) =>
        this.prisma.notificationLog.create({
          data: {
            userId: d.id,
            channel: NotificationChannel.IN_APP,
            templateKey: 'OPS_ESCALATION',
            titleEn: 'Manual dispatch required',
            bodyEn: `Booking ${reference} could not be auto-assigned to any van.`,
            bookingId,
            data: { bookingId, severity: 'high' },
          },
        }),
      ),
    );
  }

  // ─────────────────────────────── Helpers ──────────────────────────────────

  /**
   * Format a UTC instant as the customer experiences it.
   * The night window reads as a range, not a clock time — "tonight, 12–6 AM"
   * is honest about a batched route in a way "01:47" would not be.
   */
  private formatLocal(utc: Date, window: TimeWindow): string {
    const local = toZonedTime(utc, TIMEZONE);
    const day = format(local, 'EEEE d MMM');
    const ranges: Record<TimeWindow, string> = {
      MORNING: '8 AM – 12 PM',
      AFTERNOON: '12 – 5 PM',
      EVENING: '5 – 10 PM',
      NIGHT: '12 – 6 AM',
    };
    return `${day}, ${ranges[window]}`;
  }

  /** Unread in-app inbox for the mobile bell icon. */
  async inbox(userId: string, take = 30) {
    const items = await this.prisma.notificationLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take,
    });
    const unread = await this.prisma.notificationLog.count({ where: { userId, readAt: null } });
    return { items, unread };
  }

  async markRead(userId: string, ids?: string[]) {
    await this.prisma.notificationLog.updateMany({
      where: { userId, readAt: null, ...(ids?.length ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}
