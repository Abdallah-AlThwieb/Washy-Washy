import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { BookingStatus, TimeWindow, UserRole } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { ZonesService, NearbyCleaner } from '../zones/zones.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingsService } from '../bookings/bookings.service';
import {
  DISPATCH_RADIUS_M,
  DISPATCH_WEIGHTS_DAY,
  DISPATCH_WEIGHTS_NIGHT,
  MAX_DISPATCH_ROUNDS,
  OFFER_FANOUT,
  OFFER_TTL_SECONDS,
} from '../../common/business-rules';

/**
 * Daytime / instant dispatch.
 *
 * A job is offered to a small ranked set of cleaners; the first to accept wins
 * and the rest are voided. If nobody accepts, the radius and fan-out widen and
 * we go again. After the final round the job escalates to a human dispatcher
 * rather than silently rotting in the queue.
 */
@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly zones: ZonesService,
    private readonly notifications: NotificationsService,
    private readonly bookings: BookingsService,
    @InjectQueue('dispatch') private readonly queue: Queue,
  ) {}

  /**
   * Run one dispatch round for a booking.
   * Called by the BullMQ worker, and re-queued by itself between rounds.
   */
  async runRound(bookingId: string, round = 1): Promise<{ offered: number; escalated: boolean }> {
    // A lock means a retry storm cannot double-offer the same job.
    const result = await this.redis.withLock(`dispatch:${bookingId}`, 30_000, async () => {
      const booking = await this.prisma.booking.findUnique({
        where: { id: bookingId },
        include: { package: { select: { waterUsageL: true, durationMin: true } } },
      });
      if (!booking) throw new NotFoundException('Booking not found');

      // Someone already took it, or it was cancelled while we queued.
      if (
        !([BookingStatus.SCHEDULED, BookingStatus.DISPATCHING] as BookingStatus[]).includes(
          booking.status,
        )
      ) {
        return { offered: 0, escalated: false };
      }

      if (round > MAX_DISPATCH_ROUNDS) {
        await this.escalate(bookingId);
        return { offered: 0, escalated: true };
      }

      if (booking.status === BookingStatus.SCHEDULED) {
        await this.bookings.transition(bookingId, BookingStatus.DISPATCHING, { role: 'SYSTEM' }, {
          reason: `Dispatch round ${round}`,
        });
      }

      const isNight = booking.window === TimeWindow.NIGHT;
      const waterNeeded = booking.siteWaterAvailable
        ? Math.round(booking.package.waterUsageL * 0.4)
        : booking.package.waterUsageL;

      const candidates = await this.zones.findNearbyCleaners(
        Number(booking.snapshotLat),
        Number(booking.snapshotLng),
        DISPATCH_RADIUS_M[Math.min(round - 1, DISPATCH_RADIUS_M.length - 1)],
        { requireNightCertified: isNight, minWaterL: waterNeeded, limit: 25 },
      );

      // Exclude anyone who already declined this job or is mid-wash elsewhere.
      const excluded = await this.excludedCleaners(bookingId);
      const eligible = candidates.filter((c) => !excluded.has(c.cleanerId));

      if (eligible.length === 0) {
        this.logger.warn(`No eligible cleaner for ${booking.reference} in round ${round}`);
        await this.scheduleNextRound(bookingId, round);
        return { offered: 0, escalated: false };
      }

      const ranked = this.rank(eligible, isNight, booking.zoneId);
      const fanout = OFFER_FANOUT[Math.min(round - 1, OFFER_FANOUT.length - 1)];
      const chosen = ranked.slice(0, fanout);

      const expiresAt = new Date(Date.now() + OFFER_TTL_SECONDS * 1000);

      await this.prisma.dispatchOffer.createMany({
        data: chosen.map((c) => ({
          bookingId,
          cleanerId: c.cleaner.cleanerId,
          round,
          scoreBps: c.score,
          distanceM: c.cleaner.distanceM,
          expiresAt,
        })),
        skipDuplicates: true,
      });

      await Promise.all(
        chosen.map((c) =>
          this.notifications.notifyJobOffer(c.cleaner.userId, booking, c.cleaner.distanceM, OFFER_TTL_SECONDS),
        ),
      );

      await this.scheduleNextRound(bookingId, round);
      return { offered: chosen.length, escalated: false };
    });

    return result ?? { offered: 0, escalated: false };
  }

  /**
   * Rank candidates. Weights differ by shift because the operational
   * constraint differs: by day it is response time, at night it is keeping a
   * van inside one zone so the batched run stays efficient.
   */
  private rank(
    candidates: NearbyCleaner[],
    isNight: boolean,
    _zoneId: string | null,
  ): Array<{ cleaner: NearbyCleaner; score: number }> {
    const weights = isNight ? DISPATCH_WEIGHTS_NIGHT : DISPATCH_WEIGHTS_DAY;
    const maxDistance = Math.max(...candidates.map((c) => c.distanceM), 1);
    const maxIdle = Math.max(...candidates.map((c) => c.idleSeconds), 1);
    const maxWater = Math.max(...candidates.map((c) => c.waterRemainingL), 1);

    return candidates
      .map((cleaner) => {
        // Each component is normalised to 0..1, then weighted in basis points.
        const proximity = 1 - cleaner.distanceM / maxDistance;
        const rating = Math.min(1, cleaner.ratingAvg / 5);
        const idle = cleaner.idleSeconds / maxIdle; // fairness: longest wait first
        const water = cleaner.waterRemainingL / maxWater;

        let score =
          proximity * weights.proximity +
          rating * weights.rating +
          idle * weights.idleTime +
          water * weights.waterRemaining;

        if (isNight && 'zoneCohesion' in weights) {
          // Cohesion is applied by the night route builder, not here; this
          // path only runs for a late night walk-in, so treat it as neutral.
          score += 0.5 * weights.zoneCohesion;
        }

        return { cleaner, score: Math.round(score) };
      })
      .sort((a, b) => b.score - a.score);
  }

  private async excludedCleaners(bookingId: string): Promise<Set<string>> {
    const [declined, busy] = await Promise.all([
      this.prisma.dispatchOffer.findMany({
        where: { bookingId, OR: [{ declinedAt: { not: null } }, { expiresAt: { lt: new Date() } }] },
        select: { cleanerId: true },
      }),
      this.prisma.booking.findMany({
        where: {
          status: { in: [BookingStatus.ARRIVED, BookingStatus.IN_PROGRESS] },
          cleanerId: { not: null },
        },
        select: { cleanerId: true },
      }),
    ]);
    return new Set([
      ...declined.map((d) => d.cleanerId),
      ...busy.map((b) => b.cleanerId!).filter(Boolean),
    ]);
  }

  private async scheduleNextRound(bookingId: string, round: number): Promise<void> {
    await this.queue.add(
      'dispatch-booking',
      { bookingId, round: round + 1 },
      { delay: OFFER_TTL_SECONDS * 1000 + 2_000, jobId: `dispatch:${bookingId}:${round + 1}` },
    );
  }

  private async escalate(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { reference: true, zoneId: true, window: true, scheduledStart: true },
    });
    this.logger.error(`Booking ${booking?.reference} exhausted all dispatch rounds — escalating to ops`);

    await this.prisma.bookingEvent.create({
      data: {
        bookingId,
        toStatus: BookingStatus.DISPATCHING,
        reason: 'All automatic dispatch rounds exhausted — manual assignment required',
      },
    });
    await this.notifications.notifyOpsEscalation(bookingId, booking?.reference ?? bookingId);
  }

  // ────────────────────────── Cleaner-side actions ──────────────────────────

  /**
   * Accept an offer.
   *
   * The winner is decided by a single conditional UPDATE, so two cleaners
   * tapping "accept" at the same millisecond cannot both win.
   */
  async acceptOffer(bookingId: string, cleanerId: string, userId: string) {
    const offer = await this.prisma.dispatchOffer.findFirst({
      where: { bookingId, cleanerId, acceptedAt: null, declinedAt: null },
      orderBy: { round: 'desc' },
    });

    if (!offer) throw new NotFoundException('This job offer is no longer available');
    if (offer.expiresAt < new Date()) {
      throw new BadRequestException({ code: 'OFFER_EXPIRED', message: 'This offer has expired.' });
    }

    const cleaner = await this.prisma.cleanerProfile.findUnique({
      where: { id: cleanerId },
      select: { vanId: true, isOnShift: true },
    });
    if (!cleaner?.isOnShift) {
      throw new BadRequestException({ code: 'NOT_ON_SHIFT', message: 'Start your shift first.' });
    }

    // Conditional claim — only succeeds if the booking is still unassigned.
    const claimed = await this.prisma.booking.updateMany({
      where: { id: bookingId, status: BookingStatus.DISPATCHING, cleanerId: null },
      data: {
        cleanerId,
        vanId: cleaner.vanId,
        status: BookingStatus.ASSIGNED,
        assignedAt: new Date(),
      },
    });

    if (claimed.count === 0) {
      throw new BadRequestException({
        code: 'JOB_TAKEN',
        message: 'Another cleaner just took this job.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.dispatchOffer.update({
        where: { id: offer.id },
        data: { acceptedAt: new Date() },
      }),
      // Void every sibling offer so nobody else's app keeps ringing.
      this.prisma.dispatchOffer.updateMany({
        where: { bookingId, id: { not: offer.id }, acceptedAt: null, declinedAt: null },
        data: { declinedAt: new Date(), declineReason: 'Taken by another cleaner' },
      }),
      this.prisma.bookingEvent.create({
        data: {
          bookingId,
          fromStatus: BookingStatus.DISPATCHING,
          toStatus: BookingStatus.ASSIGNED,
          actorId: userId,
          actorRole: UserRole.CLEANER,
          reason: `Offer accepted (round ${offer.round}, ${offer.distanceM}m away)`,
        },
      }),
    ]);

    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    await this.notifications.notifyCleanerAssigned(booking);
    return booking;
  }

  async declineOffer(bookingId: string, cleanerId: string, reason?: string) {
    const offer = await this.prisma.dispatchOffer.findFirst({
      where: { bookingId, cleanerId, acceptedAt: null, declinedAt: null },
      orderBy: { round: 'desc' },
    });
    if (!offer) throw new NotFoundException('Offer not found');

    await this.prisma.dispatchOffer.update({
      where: { id: offer.id },
      data: { declinedAt: new Date(), declineReason: reason?.slice(0, 120) },
    });

    // Do not wait for the TTL — re-offer immediately when everyone has passed.
    const outstanding = await this.prisma.dispatchOffer.count({
      where: { bookingId, round: offer.round, acceptedAt: null, declinedAt: null },
    });
    if (outstanding === 0) {
      await this.queue.add('dispatch-booking', { bookingId, round: offer.round + 1 }, { delay: 500 });
    }

    return { ok: true };
  }

  /** Manual assignment from the dispatcher dashboard. */
  async assignManually(bookingId: string, cleanerId: string, actorId: string, role: UserRole) {
    const cleaner = await this.prisma.cleanerProfile.findUnique({
      where: { id: cleanerId },
      select: { vanId: true, userId: true },
    });
    if (!cleaner) throw new NotFoundException('Cleaner not found');

    const booking = await this.bookings.transition(bookingId, BookingStatus.ASSIGNED, {
      id: actorId,
      role,
    }, {
      reason: 'Manually assigned by dispatcher',
      extraData: { cleanerId, vanId: cleaner.vanId, assignedAt: new Date() },
    });

    await this.notifications.notifyCleanerAssigned(booking);
    return booking;
  }
}
