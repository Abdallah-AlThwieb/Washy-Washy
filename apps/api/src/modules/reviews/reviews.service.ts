import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';

const ALLOWED_TAGS = [
  'punctual',
  'spotless',
  'friendly',
  'careful_with_car',
  'left_area_dry',
  'good_communication',
  'late',
  'missed_spots',
  'left_water',
  'damaged_something',
] as const;

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Leave a review.
   *
   * Only after a completed job, only once, and only by the customer who paid.
   * The cleaner's running average is recomputed in the same transaction so the
   * dispatcher's ranking never reads a stale figure.
   */
  async create(
    userId: string,
    bookingId: string,
    dto: { rating: number; comment?: string; tags?: string[] },
  ) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerId: userId },
      select: { id: true, status: true, cleanerId: true, completedAt: true },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (booking.status !== BookingStatus.COMPLETED) {
      throw new BadRequestException({
        code: 'NOT_COMPLETED',
        message: 'You can review a wash once it is complete.',
      });
    }

    // A 30-day window keeps ratings representative of current performance.
    const ageDays = (Date.now() - (booking.completedAt?.getTime() ?? 0)) / 86_400_000;
    if (ageDays > 30) {
      throw new BadRequestException({
        code: 'REVIEW_WINDOW_CLOSED',
        message: 'Reviews close 30 days after a wash.',
      });
    }

    const existing = await this.prisma.review.findUnique({ where: { bookingId } });
    if (existing) {
      throw new BadRequestException({
        code: 'ALREADY_REVIEWED',
        message: 'You have already reviewed this wash.',
      });
    }

    const tags = (dto.tags ?? []).filter((t) =>
      (ALLOWED_TAGS as readonly string[]).includes(t),
    );

    return this.prisma.$transaction(async (tx) => {
      const review = await tx.review.create({
        data: {
          bookingId,
          authorId: userId,
          rating: Math.max(1, Math.min(5, Math.round(dto.rating))),
          comment: dto.comment?.slice(0, 600),
          tags,
        },
      });

      if (booking.cleanerId) {
        const cleaner = await tx.cleanerProfile.findUniqueOrThrow({
          where: { id: booking.cleanerId },
          select: { ratingAvg: true, ratingCount: true },
        });

        // Incremental mean — avoids re-aggregating every review on each write.
        const count = cleaner.ratingCount + 1;
        const avg = (Number(cleaner.ratingAvg) * cleaner.ratingCount + review.rating) / count;

        await tx.cleanerProfile.update({
          where: { id: booking.cleanerId },
          data: { ratingAvg: Number(avg.toFixed(2)), ratingCount: count },
        });
      }

      return review;
    });
  }

  async forCleaner(cleanerId: string, take = 20) {
    return this.prisma.review.findMany({
      where: { booking: { cleanerId }, isHidden: false },
      select: {
        rating: true,
        comment: true,
        tags: true,
        createdAt: true,
        author: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  static get allowedTags(): readonly string[] {
    return ALLOWED_TAGS;
  }
}
