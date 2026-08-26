import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { BookingStatus, TimeWindow } from '@prisma/client';

import { DispatchService } from './dispatch.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WINDOW_HOURS } from '../../common/business-rules';

interface DispatchJobData {
  bookingId: string;
  round?: number;
}

/**
 * The dispatch worker.
 *
 * Kept deliberately thin — all the decision-making lives in DispatchService so
 * it can be unit-tested without a Redis instance. The worker's only job is to
 * translate queue semantics (retries, backoff, dead-lettering) into calls.
 */
@Processor('dispatch', { concurrency: 8 })
export class DispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(DispatchProcessor.name);

  constructor(
    private readonly dispatch: DispatchService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job<DispatchJobData>): Promise<unknown> {
    switch (job.name) {
      case 'dispatch-booking':
        return this.dispatch.runRound(job.data.bookingId, job.data.round ?? 1);

      case 'scan-due-bookings':
        return this.scanDueBookings();

      case 'expire-stale-bookings':
        return this.expireStaleBookings();

      default:
        this.logger.warn(`Unknown dispatch job: ${job.name}`);
        return null;
    }
  }

  /**
   * Sweep for scheduled daytime bookings whose window is about to open and
   * push them into dispatch. Night bookings are excluded — those are handled
   * as batched routes by NightDispatcherService, not one at a time.
   */
  private async scanDueBookings(): Promise<{ queued: number }> {
    const horizon = new Date(Date.now() + 45 * 60_000);

    const due = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.SCHEDULED,
        window: { not: TimeWindow.NIGHT },
        scheduledStart: { lte: horizon },
        cleanerId: null,
      },
      select: { id: true },
      take: 200,
    });

    for (const booking of due) {
      await this.dispatch.runRound(booking.id, 1).catch((err) =>
        this.logger.error(`Dispatch failed for ${booking.id}: ${err.message}`),
      );
    }

    return { queued: due.length };
  }

  /**
   * Anything still unassigned once its window has closed is expired and
   * refunded. Leaving these SCHEDULED forever is how a customer ends up
   * waiting for a van that is never coming.
   */
  private async expireStaleBookings(): Promise<{ expired: number }> {
    const stale = await this.prisma.booking.findMany({
      where: {
        status: { in: [BookingStatus.SCHEDULED, BookingStatus.DISPATCHING] },
        scheduledEnd: { lt: new Date() },
      },
      select: { id: true, reference: true },
      take: 100,
    });

    for (const booking of stale) {
      this.logger.warn(`Expiring undispatched booking ${booking.reference}`);
      await this.prisma.booking
        .update({
          where: { id: booking.id },
          data: { status: BookingStatus.EXPIRED },
        })
        .then(() =>
          this.prisma.bookingEvent.create({
            data: {
              bookingId: booking.id,
              toStatus: BookingStatus.EXPIRED,
              reason: 'Service window closed without an available van — full refund due',
            },
          }),
        )
        .catch((err) => this.logger.error(`Expiry failed for ${booking.reference}: ${err.message}`));
    }

    return { expired: stale.length };
  }

  /** Sanity check used by the health endpoint. */
  static nightWindowHours(): { startHour: number; endHour: number } {
    return WINDOW_HOURS.NIGHT;
  }
}
