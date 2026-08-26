import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  Booking,
  BookingKind,
  BookingStatus,
  CancellationActor,
  Prisma,
  TimeWindow,
  UserRole,
} from '@prisma/client';
import { addMinutes } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { PricingService } from './pricing.service';
import { ZonesService } from '../zones/zones.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WalletService } from '../wallet/wallet.service';
import { generateBookingReference } from '../../common/utils/crypto.util';
import { isWindowBookable, resolveWindowUtc } from '../../common/utils/time.util';
import {
  ACTIVE_STATUSES,
  CUSTOMER_CANCELLABLE,
  assertTransition,
} from './booking-state-machine';
import {
  REQUIRED_PROOFS,
  REQUIRE_AREA_DRIED_CONFIRMATION,
  resolveCancellationFee,
} from '../../common/business-rules';
import { CreateBookingDto, QuoteDto } from './dto/booking.dto';

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly pricing: PricingService,
    private readonly zones: ZonesService,
    private readonly notifications: NotificationsService,
    private readonly wallet: WalletService,
    @InjectQueue('dispatch') private readonly dispatchQueue: Queue,
  ) {}

  // ────────────────────────────── Quoting ───────────────────────────────────

  async quote(userId: string, dto: QuoteDto) {
    const location = await this.prisma.savedLocation.findFirst({
      where: { id: dto.locationId, userId, deletedAt: null },
      select: { zoneId: true, hasWaterOutlet: true, hasPowerOutlet: true },
    });
    if (!location) throw new NotFoundException('Location not found');

    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: dto.vehicleId, ownerId: userId, deletedAt: null },
      select: { sizeClass: true },
    });
    if (!vehicle) throw new NotFoundException('Vehicle not found');

    return this.pricing.quote({
      packageId: dto.packageId,
      sizeClass: vehicle.sizeClass,
      window: dto.window,
      isInstant: dto.isInstant ?? false,
      zoneId: location.zoneId,
      siteWaterAvailable: dto.siteWaterAvailable ?? location.hasWaterOutlet,
      sitePowerAvailable: dto.sitePowerAvailable ?? location.hasPowerOutlet,
      promoCode: dto.promoCode,
      userId,
    });
  }

  // ────────────────────────────── Creation ──────────────────────────────────

  /**
   * Create a booking and reserve capacity atomically.
   *
   * The whole thing runs SERIALIZABLE because two customers booking the last
   * night slot in Abdoun at the same instant must not both succeed. Prices are
   * always recomputed here — a client-sent total is never trusted.
   */
  async create(userId: string, dto: CreateBookingDto): Promise<Booking> {
    const [vehicle, location, pkg] = await Promise.all([
      this.prisma.vehicle.findFirst({ where: { id: dto.vehicleId, ownerId: userId, deletedAt: null } }),
      this.prisma.savedLocation.findFirst({
        where: { id: dto.locationId, userId, deletedAt: null },
      }),
      this.prisma.servicePackage.findFirst({ where: { id: dto.packageId, isActive: true } }),
    ]);

    if (!vehicle) throw new NotFoundException('Vehicle not found');
    if (!location) throw new NotFoundException('Location not found');
    if (!pkg) throw new BadRequestException('Wash package unavailable');

    // A pin without parking detail is the single biggest cause of a failed
    // night job — the cleaner arrives at a tower with 400 identical cars.
    if (!location.parkingSpot?.trim()) {
      throw new BadRequestException({
        code: 'PARKING_DETAIL_REQUIRED',
        message: 'Please add the parking spot number before booking.',
      });
    }

    // Resolve the zone from the pin if it has not been resolved yet.
    const zoneId =
      location.zoneId ??
      (await this.zones.resolveZoneForPoint(Number(location.lat), Number(location.lng)));

    if (!zoneId) {
      throw new BadRequestException({
        code: 'OUT_OF_SERVICE_AREA',
        message: 'We do not cover this area yet. Join the waiting list and we will notify you.',
      });
    }

    const { startUtc, endUtc } = this.resolveSchedule(dto);

    if (!dto.isInstant && !isWindowBookable(startUtc, dto.window)) {
      throw new BadRequestException({
        code: 'WINDOW_CLOSED',
        message: 'This time slot is no longer accepting bookings. Please pick another.',
      });
    }

    const quote = await this.pricing.quote({
      packageId: dto.packageId,
      sizeClass: vehicle.sizeClass,
      window: dto.window,
      isInstant: dto.isInstant ?? false,
      zoneId,
      siteWaterAvailable: dto.siteWaterAvailable,
      sitePowerAvailable: dto.sitePowerAvailable,
      promoCode: dto.promoCode,
      userId,
    });

    return this.prisma.serializable(async (tx) => {
      await this.assertCapacity(tx, zoneId, dto.window, startUtc);

      const booking = await tx.booking.create({
        data: {
          reference: generateBookingReference(),
          customerId: userId,
          vehicleId: vehicle.id,
          locationId: location.id,
          packageId: pkg.id,
          zoneId,
          kind: BookingKind.ONE_TIME,
          status: BookingStatus.DRAFT,
          window: dto.window,
          isInstant: dto.isInstant ?? false,
          scheduledStart: startUtc,
          scheduledEnd: endUtc,

          siteWaterAvailable: dto.siteWaterAvailable ?? location.hasWaterOutlet,
          sitePowerAvailable: dto.sitePowerAvailable ?? location.hasPowerOutlet,
          utilityDiscountFils: quote.utilityDiscountFils,

          snapshotPlate: vehicle.plateNumber,
          snapshotCarLabel: `${vehicle.color} ${vehicle.make} ${vehicle.model}${vehicle.year ? ` ${vehicle.year}` : ''}`,
          snapshotParkingFloor: location.parkingFloor,
          snapshotParkingSpot: location.parkingSpot,
          snapshotLat: location.lat,
          snapshotLng: location.lng,

          basePriceFils: quote.basePriceFils,
          sizeUpliftFils: quote.sizeUpliftFils,
          zoneSurchargeFils: quote.zoneSurchargeFils,
          nightSurchargeFils: quote.nightSurchargeFils + quote.instantSurchargeFils,
          discountFils: quote.promoDiscountFils,
          promoCodeId: quote.promoCodeId,
          taxFils: quote.taxFils,
          totalFils: quote.totalFils,

          customerNote: dto.customerNote,
        },
      });

      await tx.bookingEvent.create({
        data: {
          bookingId: booking.id,
          toStatus: BookingStatus.DRAFT,
          actorId: userId,
          actorRole: UserRole.CUSTOMER,
          reason: 'Booking created',
          metadata: { quote: quote.lines as unknown as Prisma.InputJsonValue },
        },
      });

      if (quote.promoCodeId) {
        await tx.promoCode.update({
          where: { id: quote.promoCodeId },
          data: { redemptionCount: { increment: 1 } },
        });
      }

      return booking;
    });
  }

  // ───────────────────────── Status transitions ─────────────────────────────

  /**
   * The only way a booking's status ever changes.
   *
   * Validates the edge, writes the event row, and fires the side effects
   * (push notification, dispatch job) in one place so no caller can forget.
   */
  async transition(
    bookingId: string,
    to: BookingStatus,
    actor: { id?: string; role: UserRole | 'SYSTEM' },
    options: {
      reason?: string;
      lat?: number;
      lng?: number;
      metadata?: Prisma.InputJsonValue;
      tx?: Prisma.TransactionClient;
      extraData?: Prisma.BookingUncheckedUpdateInput;
    } = {},
  ): Promise<Booking> {
    const run = async (tx: Prisma.TransactionClient): Promise<Booking> => {
      const current = await tx.booking.findUnique({ where: { id: bookingId } });
      if (!current) throw new NotFoundException('Booking not found');

      // Idempotent no-op: a retried webhook should not explode.
      if (current.status === to) return current;

      assertTransition(current.status, to, actor.role);

      if (to === BookingStatus.COMPLETED) {
        await this.assertProofComplete(tx, bookingId, current.areaLeftDry);
      }

      const timestamps: Prisma.BookingUncheckedUpdateInput = {};
      const now = new Date();
      if (to === BookingStatus.ASSIGNED) timestamps.assignedAt = now;
      if (to === BookingStatus.EN_ROUTE) timestamps.enRouteAt = now;
      if (to === BookingStatus.ARRIVED) timestamps.arrivedAt = now;
      if (to === BookingStatus.IN_PROGRESS) timestamps.startedAt = now;
      if (to === BookingStatus.COMPLETED) timestamps.completedAt = now;

      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: { status: to, ...timestamps, ...options.extraData },
      });

      await tx.bookingEvent.create({
        data: {
          bookingId,
          fromStatus: current.status,
          toStatus: to,
          actorId: actor.id,
          actorRole: actor.role === 'SYSTEM' ? null : actor.role,
          reason: options.reason,
          metadata: options.metadata,
          lat: options.lat,
          lng: options.lng,
        },
      });

      return updated;
    };

    const booking = options.tx ? await run(options.tx) : await this.prisma.serializable(run);

    // Side effects run outside the transaction so a slow FCM call can never
    // hold a database lock or roll back a legitimate status change.
    void this.afterTransition(booking, to).catch((err) =>
      this.logger.error(`Post-transition side effect failed for ${booking.reference}: ${err.message}`),
    );

    return booking;
  }

  private async afterTransition(booking: Booking, to: BookingStatus): Promise<void> {
    switch (to) {
      case BookingStatus.SCHEDULED:
        // Instant jobs go straight to the dispatcher; scheduled jobs are picked
        // up by the window scanner (or the 21:00 night route builder).
        if (booking.isInstant) {
          await this.dispatchQueue.add('dispatch-booking', { bookingId: booking.id }, { priority: 1 });
        }
        await this.notifications.notifyBookingConfirmed(booking);
        break;

      case BookingStatus.EN_ROUTE:
        await this.notifications.notifyEnRoute(booking);
        break;

      case BookingStatus.IN_PROGRESS:
        await this.notifications.notifyWashStarted(booking);
        break;

      case BookingStatus.COMPLETED:
        await this.notifications.notifyCompleted(booking);
        await this.onCompleted(booking);
        break;

      case BookingStatus.FAILED_UNREACHABLE:
        await this.notifications.notifyUnreachable(booking);
        break;

      default:
        break;
    }
  }

  private async onCompleted(booking: Booking): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (booking.cleanerId) {
        await tx.cleanerProfile.update({
          where: { id: booking.cleanerId },
          data: { completedJobs: { increment: 1 } },
        });
      }
      if (booking.vanId) {
        const pkg = await tx.servicePackage.findUnique({
          where: { id: booking.packageId },
          select: { waterUsageL: true },
        });
        // Site water means the van barely draws on its own tank.
        const used = booking.siteWaterAvailable
          ? Math.round((pkg?.waterUsageL ?? 18) * 0.4)
          : (pkg?.waterUsageL ?? 18);
        await tx.van.update({
          where: { id: booking.vanId },
          data: { waterRemainingL: { decrement: used } },
        });
      }
      if (booking.nightRouteId) {
        await tx.nightRoute.update({
          where: { id: booking.nightRouteId },
          data: { completedStops: { increment: 1 } },
        });
      }
      if (booking.subscriptionId) {
        await tx.subscriptionSlot.updateMany({
          where: { bookingId: booking.id },
          data: { status: 'CONSUMED' },
        });
      }
    });
  }

  // ───────────────────────────── Cancellation ───────────────────────────────

  /**
   * Customer-initiated cancellation.
   *
   * The fee ladder in business-rules decides what is kept. Refunds always go
   * back to the original tender when it was a card, and to the wallet when it
   * was wallet or cash — you cannot refund cash through an app.
   */
  async cancelByCustomer(
    bookingId: string,
    userId: string,
    reason?: string,
  ): Promise<{ booking: Booking; feeFils: number; refundFils: number; policy: string }> {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerId: userId },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (!CUSTOMER_CANCELLABLE.includes(booking.status)) {
      throw new BadRequestException({
        code: 'NOT_CANCELLABLE',
        message: 'This booking can no longer be cancelled. Please contact support.',
      });
    }

    const minutesUntilStart = Math.floor(
      (booking.scheduledStart.getTime() - Date.now()) / 60_000,
    );
    const { feeFils, refundFils, policy } = resolveCancellationFee(
      booking.totalFils,
      minutesUntilStart,
      booking.status,
    );

    const updated = await this.transition(bookingId, BookingStatus.CANCELLED_BY_CUSTOMER, {
      id: userId,
      role: UserRole.CUSTOMER,
    }, {
      reason: reason ?? 'Cancelled by customer',
      metadata: { policy, feeFils, refundFils, minutesUntilStart },
      extraData: {
        cancelledAt: new Date(),
        cancelledBy: CancellationActor.CUSTOMER,
        cancelReason: reason?.slice(0, 255),
        cancellationFeeFils: feeFils,
      },
    });

    if (refundFils > 0) {
      await this.wallet.refundForBooking(booking, refundFils, 'Cancellation refund');
    }
    // Free the offer so the dispatcher stops chasing a dead job.
    await this.prisma.dispatchOffer.updateMany({
      where: { bookingId, acceptedAt: null, declinedAt: null },
      data: { declinedAt: new Date(), declineReason: 'Booking cancelled' },
    });

    if (booking.cleanerId) await this.notifications.notifyCleanerJobCancelled(updated);

    return { booking: updated, feeFils, refundFils, policy };
  }

  /** Ops cancellation — always a full refund, always audited. */
  async cancelByOps(bookingId: string, actorId: string, role: UserRole, reason: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException('Booking not found');

    const updated = await this.transition(bookingId, BookingStatus.CANCELLED_BY_OPS, {
      id: actorId,
      role,
    }, {
      reason,
      extraData: {
        cancelledAt: new Date(),
        cancelledBy: CancellationActor.OPS,
        cancelReason: reason.slice(0, 255),
        cancellationFeeFils: 0,
      },
    });

    await this.wallet.refundForBooking(booking, booking.totalFils, `Ops cancellation: ${reason}`);
    await this.notifications.notifyOpsCancelled(updated, reason);
    return updated;
  }

  // ─────────────────────────────── Reads ────────────────────────────────────

  async findForCustomer(userId: string, filter: { status?: BookingStatus[]; take?: number; cursor?: string }) {
    const take = Math.min(filter.take ?? 20, 50);
    const rows = await this.prisma.booking.findMany({
      where: {
        customerId: userId,
        ...(filter.status?.length ? { status: { in: filter.status } } : {}),
      },
      include: {
        package: { select: { nameEn: true, nameAr: true, iconKey: true, durationMin: true } },
        vehicle: { select: { plateNumber: true, make: true, model: true, color: true } },
        location: { select: { label: true, addressLine: true, parkingFloor: true, parkingSpot: true } },
        proofs: { select: { id: true, kind: true, objectKey: true, createdAt: true } },
        cleaner: {
          select: {
            ratingAvg: true,
            user: { select: { fullName: true, avatarKey: true } },
          },
        },
        review: { select: { rating: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(filter.cursor ? { cursor: { id: filter.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > take;
    return { items: hasMore ? rows.slice(0, take) : rows, nextCursor: hasMore ? rows[take - 1].id : null };
  }

  async findOneForCustomer(bookingId: string, userId: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerId: userId },
      include: {
        package: true,
        vehicle: true,
        location: true,
        proofs: true,
        events: { orderBy: { createdAt: 'asc' } },
        payments: {
          select: { id: true, provider: true, status: true, amountFils: true, cardLast4: true },
        },
        cleaner: {
          select: {
            id: true,
            ratingAvg: true,
            lastLat: true,
            lastLng: true,
            lastPingAt: true,
            user: { select: { fullName: true, avatarKey: true, phone: true } },
          },
        },
        van: { select: { code: true, capability: true } },
        review: true,
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  /** Public, token-scoped tracking view — safe to share over WhatsApp. */
  async findByTrackingToken(token: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { trackingToken: token },
      select: {
        reference: true,
        status: true,
        scheduledStart: true,
        etaMinutes: true,
        snapshotCarLabel: true,
        enRouteAt: true,
        arrivedAt: true,
        startedAt: true,
        completedAt: true,
        package: { select: { nameEn: true, nameAr: true } },
        cleaner: {
          select: {
            lastLat: true,
            lastLng: true,
            lastPingAt: true,
            ratingAvg: true,
            user: { select: { fullName: true } },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException('Tracking link is invalid or has expired');
    return booking;
  }

  // ────────────────────────────── Internals ─────────────────────────────────

  private resolveSchedule(dto: CreateBookingDto): { startUtc: Date; endUtc: Date } {
    if (dto.isInstant) {
      const start = addMinutes(new Date(), 15); // realistic minimum lead time
      return { startUtc: start, endUtc: addMinutes(start, 90) };
    }
    if (!dto.serviceDate) {
      throw new BadRequestException('serviceDate is required for scheduled bookings');
    }
    return resolveWindowUtc(new Date(dto.serviceDate), dto.window);
  }

  /**
   * Refuse the booking if the zone/window is already at its supply cap.
   * Runs inside the caller's serializable transaction so the count is honest.
   */
  private async assertCapacity(
    tx: Prisma.TransactionClient,
    zoneId: string,
    window: TimeWindow,
    startUtc: Date,
  ): Promise<void> {
    const dayOfWeek = startUtc.getUTCDay();
    const capacity = await tx.zoneCapacity.findUnique({
      where: { zoneId_dayOfWeek_window: { zoneId, dayOfWeek, window } },
      select: { maxJobs: true },
    });
    if (!capacity) return; // no cap configured = unlimited

    const booked = await tx.booking.count({
      where: {
        zoneId,
        window,
        scheduledStart: startUtc,
        status: { in: ACTIVE_STATUSES },
      },
    });

    if (booked >= capacity.maxJobs) {
      throw new BadRequestException({
        code: 'SLOT_FULL',
        message: 'This time slot is fully booked in your area. Please choose another.',
      });
    }
  }

  /** COMPLETED is gated on real evidence, not on the cleaner's word. */
  private async assertProofComplete(
    tx: Prisma.TransactionClient,
    bookingId: string,
    areaLeftDry: boolean,
  ): Promise<void> {
    const proofs = await tx.bookingProof.findMany({
      where: { bookingId, kind: { in: [...REQUIRED_PROOFS] } },
      select: { kind: true },
    });
    const present = new Set(proofs.map((p) => p.kind));
    const missing = REQUIRED_PROOFS.filter((k) => !present.has(k));

    if (missing.length) {
      throw new BadRequestException({
        code: 'PROOF_MISSING',
        message: `Upload the ${missing.join(' and ').toLowerCase()} photo before completing.`,
        details: { missing },
      });
    }

    if (REQUIRE_AREA_DRIED_CONFIRMATION && !areaLeftDry) {
      throw new BadRequestException({
        code: 'AREA_NOT_CONFIRMED',
        message: 'Confirm the parking spot was left dry and clean before completing.',
      });
    }
  }

  /** Guard used by cleaner-facing routes. */
  async assertOwnedByCleaner(bookingId: string, cleanerProfileId: string): Promise<Booking> {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.cleanerId !== cleanerProfileId) {
      throw new ForbiddenException('This job is not assigned to you');
    }
    return booking;
  }
}
