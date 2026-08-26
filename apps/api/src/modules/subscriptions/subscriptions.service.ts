import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingKind,
  BookingStatus,
  Prisma,
  SlotStatus,
  SubscriptionStatus,
  TimeWindow,
  UserRole,
} from '@prisma/client';
import { addMonths } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { ZonesService } from '../zones/zones.service';
import { NotificationsService } from '../notifications/notifications.service';
import { generateBookingReference } from '../../common/utils/crypto.util';
import { nextWeeklyOccurrences, resolveWindowUtc } from '../../common/utils/time.util';
import {
  MAX_CONSECUTIVE_PAUSE_CYCLES,
  SLOT_FREEZE_HOURS,
  SLOT_GENERATION_HORIZON_DAYS,
  SUBSCRIPTION_PRORATA_REFUND,
  isSlotFrozen,
  minutesUntilFreeze,
} from '../../common/business-rules';
import { CreateSubscriptionDto, RescheduleSlotDto } from './dto/subscription.dto';

/**
 * Monthly plans.
 *
 * The interesting rule is the 6-hour freeze: a subscriber may move, relocate
 * or skip an upcoming weekly wash right up until 6 hours before it starts.
 * After that the night route is already optimised and the van is loaded, so
 * the slot is locked. Every mutation below re-checks the freeze — the client
 * countdown is a convenience, never the authority.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: ZonesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────────────────────────── Plans ────────────────────────────────────

  async listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      include: {
        packages: {
          include: {
            package: {
              select: {
                code: true,
                nameEn: true,
                nameAr: true,
                includesInterior: true,
                includesWax: true,
                includesTyreShine: true,
                durationMin: true,
              },
            },
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });
  }

  // ───────────────────────────── Subscribe ──────────────────────────────────

  async create(userId: string, dto: CreateSubscriptionDto) {
    const [plan, vehicle, location] = await Promise.all([
      this.prisma.subscriptionPlan.findFirst({ where: { id: dto.planId, isActive: true } }),
      this.prisma.vehicle.findFirst({ where: { id: dto.vehicleId, ownerId: userId, deletedAt: null } }),
      this.prisma.savedLocation.findFirst({
        where: { id: dto.locationId, userId, deletedAt: null },
      }),
    ]);

    if (!plan) throw new NotFoundException('Plan not found');
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    if (!location) throw new NotFoundException('Location not found');

    if (!location.parkingSpot?.trim()) {
      throw new BadRequestException({
        code: 'PARKING_DETAIL_REQUIRED',
        message: 'Add the parking spot number before subscribing.',
      });
    }

    // One live subscription per vehicle — two plans on one car is always a
    // mistake, and it would double-book the same parking spot.
    const existing = await this.prisma.subscription.findFirst({
      where: {
        vehicleId: dto.vehicleId,
        status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED, SubscriptionStatus.PENDING_PAYMENT] },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'ALREADY_SUBSCRIBED',
        message: 'This vehicle already has an active plan.',
      });
    }

    if (dto.preferredWindow === TimeWindow.NIGHT && !plan.nightIncluded) {
      throw new BadRequestException({
        code: 'NIGHT_NOT_IN_PLAN',
        message: 'Night service is not included in this plan.',
      });
    }

    const zoneId =
      location.zoneId ??
      (await this.zones.resolveZoneForPoint(Number(location.lat), Number(location.lng)));
    if (!zoneId) {
      throw new BadRequestException({
        code: 'OUT_OF_SERVICE_AREA',
        message: 'We do not cover this area yet.',
      });
    }

    const periodStart = new Date();
    const periodEnd = addMonths(periodStart, 1);

    const subscription = await this.prisma.subscription.create({
      data: {
        userId,
        planId: plan.id,
        vehicleId: vehicle.id,
        locationId: location.id,
        status: SubscriptionStatus.PENDING_PAYMENT,
        preferredDow: dto.preferredDow,
        preferredWindow: dto.preferredWindow,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        priceFilsLocked: plan.monthlyPriceFils,
        nextBillingAt: periodEnd,
      },
    });

    // Slots are generated only once payment settles — see activate().
    return subscription;
  }

  /** Called by the payments module once the first charge is captured. */
  async activate(subscriptionId: string, providerRefs?: {
    provider: Prisma.SubscriptionUpdateInput['paymentProvider'];
    customerRef?: string;
    tokenRef?: string;
    cardLast4?: string;
    cardBrand?: string;
  }) {
    const subscription = await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: {
        status: SubscriptionStatus.ACTIVE,
        failedChargeCount: 0,
        ...(providerRefs
          ? {
              paymentProvider: providerRefs.provider,
              providerCustomerRef: providerRefs.customerRef,
              providerTokenRef: providerRefs.tokenRef,
              cardLast4: providerRefs.cardLast4,
              cardBrand: providerRefs.cardBrand,
            }
          : {}),
      },
      include: { plan: true },
    });

    await this.generateSlots(subscriptionId);
    await this.notifications.notifySubscriptionActivated(subscription);
    return subscription;
  }

  // ─────────────────────────────── Slots ────────────────────────────────────

  /**
   * Materialise the weekly slots for the current cycle.
   *
   * Generated ahead of time rather than computed on read, because the customer
   * needs stable ids to move an individual week without touching the others.
   */
  async generateSlots(subscriptionId: string): Promise<number> {
    const subscription = await this.prisma.subscription.findUniqueOrThrow({
      where: { id: subscriptionId },
      include: { plan: true },
    });

    if (subscription.status !== SubscriptionStatus.ACTIVE) return 0;

    const horizon = new Date(Date.now() + SLOT_GENERATION_HORIZON_DAYS * 86_400_000);
    const existing = await this.prisma.subscriptionSlot.findMany({
      where: { subscriptionId, scheduledFor: { gte: new Date() } },
      select: { scheduledFor: true },
    });
    const taken = new Set(existing.map((s) => s.scheduledFor.toISOString()));

    const occurrences = nextWeeklyOccurrences(
      new Date(),
      subscription.preferredDow,
      subscription.preferredWindow,
      subscription.plan.washesPerMonth,
    ).filter((d) => d <= horizon && !taken.has(d.toISOString()));

    if (occurrences.length === 0) return 0;

    const startIndex = existing.length;
    await this.prisma.subscriptionSlot.createMany({
      data: occurrences.map((scheduledFor, i) => ({
        subscriptionId,
        scheduledFor,
        window: subscription.preferredWindow,
        cycleIndex: startIndex + i + 1,
        status: SlotStatus.PLANNED,
      })),
      skipDuplicates: true,
    });

    return occurrences.length;
  }

  async listSlots(userId: string, subscriptionId: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, userId },
      select: { id: true },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');

    const slots = await this.prisma.subscriptionSlot.findMany({
      where: { subscriptionId },
      orderBy: { scheduledFor: 'asc' },
      include: {
        booking: {
          select: { id: true, reference: true, status: true, cleanerId: true },
        },
      },
    });

    const now = new Date();
    return slots.map((slot) => ({
      ...slot,
      // The app renders a live "you can still change this for 4h 12m" countdown.
      isFrozen: isSlotFrozen(slot.scheduledFor, now),
      minutesUntilFreeze: minutesUntilFreeze(slot.scheduledFor, now),
      canReschedule:
        !isSlotFrozen(slot.scheduledFor, now) &&
        ([SlotStatus.PLANNED, SlotStatus.BOOKED] as SlotStatus[]).includes(slot.status),
    }));
  }

  /**
   * Move a single week's wash — a new date, a different location, or both.
   * This is the flagship flexibility promise, so the failure messages tell the
   * customer exactly why it was refused.
   */
  async rescheduleSlot(userId: string, slotId: string, dto: RescheduleSlotDto) {
    return this.prisma.serializable(async (tx) => {
      const slot = await tx.subscriptionSlot.findFirst({
        where: { id: slotId, subscription: { userId } },
        include: { subscription: { include: { plan: true } }, booking: true },
      });
      if (!slot) throw new NotFoundException('Slot not found');

      this.assertMutable(slot.scheduledFor, slot.status);

      const { subscription } = slot;

      if (
        subscription.reschedulesUsedThisCycle >= subscription.plan.freeReschedules &&
        !dto.acceptFee
      ) {
        throw new BadRequestException({
          code: 'RESCHEDULE_LIMIT',
          message: `You have used all ${subscription.plan.freeReschedules} free changes this month.`,
          details: {
            used: subscription.reschedulesUsedThisCycle,
            allowed: subscription.plan.freeReschedules,
          },
        });
      }

      let newScheduledFor = slot.scheduledFor;
      let newWindow = slot.window;

      if (dto.serviceDate || dto.window) {
        newWindow = dto.window ?? slot.window;
        const target = dto.serviceDate ? new Date(dto.serviceDate) : slot.scheduledFor;
        newScheduledFor = resolveWindowUtc(target, newWindow).startUtc;

        if (newScheduledFor <= new Date()) {
          throw new BadRequestException({
            code: 'PAST_DATE',
            message: 'Choose a future date and time.',
          });
        }
        // Moving into a slot that is itself already frozen defeats the point.
        if (isSlotFrozen(newScheduledFor)) {
          throw new BadRequestException({
            code: 'TARGET_TOO_SOON',
            message: `Choose a time at least ${SLOT_FREEZE_HOURS} hours from now.`,
          });
        }
        // A move must stay inside the paid cycle.
        if (newScheduledFor > subscription.currentPeriodEnd) {
          throw new BadRequestException({
            code: 'OUTSIDE_CYCLE',
            message: 'Choose a date within your current billing cycle.',
          });
        }
      }

      let overrideLocationId = slot.overrideLocationId;
      if (dto.locationId) {
        const location = await tx.savedLocation.findFirst({
          where: { id: dto.locationId, userId, deletedAt: null },
          select: { id: true, parkingSpot: true, lat: true, lng: true, zoneId: true },
        });
        if (!location) throw new NotFoundException('Location not found');
        if (!location.parkingSpot?.trim()) {
          throw new BadRequestException({
            code: 'PARKING_DETAIL_REQUIRED',
            message: 'Add the parking spot number for this address first.',
          });
        }
        overrideLocationId = location.id;
      }

      const updated = await tx.subscriptionSlot.update({
        where: { id: slotId },
        data: {
          scheduledFor: newScheduledFor,
          window: newWindow,
          overrideLocationId,
          status: SlotStatus.PLANNED,
        },
      });

      // If a booking had already been materialised for this slot, cancel it —
      // the new one is created when the slot is materialised again.
      if (slot.booking && slot.booking.status === BookingStatus.SCHEDULED) {
        await tx.booking.update({
          where: { id: slot.booking.id },
          data: {
            status: BookingStatus.CANCELLED_BY_CUSTOMER,
            cancelledAt: new Date(),
            cancelReason: 'Rescheduled by subscriber',
            cancellationFeeFils: 0,
          },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: slot.booking.id,
            fromStatus: BookingStatus.SCHEDULED,
            toStatus: BookingStatus.CANCELLED_BY_CUSTOMER,
            actorId: userId,
            actorRole: UserRole.CUSTOMER,
            reason: 'Subscription slot rescheduled',
          },
        });
      }

      await tx.subscription.update({
        where: { id: subscription.id },
        data: { reschedulesUsedThisCycle: { increment: 1 } },
      });

      return updated;
    });
  }

  /** Skip one week without touching the rest of the plan. */
  async skipSlot(userId: string, slotId: string) {
    const slot = await this.prisma.subscriptionSlot.findFirst({
      where: { id: slotId, subscription: { userId } },
      include: { booking: true },
    });
    if (!slot) throw new NotFoundException('Slot not found');

    this.assertMutable(slot.scheduledFor, slot.status);

    return this.prisma.$transaction(async (tx) => {
      if (slot.booking && slot.booking.status === BookingStatus.SCHEDULED) {
        await tx.booking.update({
          where: { id: slot.booking.id },
          data: {
            status: BookingStatus.CANCELLED_BY_CUSTOMER,
            cancelledAt: new Date(),
            cancelReason: 'Subscriber skipped this week',
          },
        });
      }
      return tx.subscriptionSlot.update({
        where: { id: slotId },
        data: { status: SlotStatus.SKIPPED, bookingId: null },
      });
    });
  }

  // ───────────────────────── Pause / resume / cancel ────────────────────────

  async pause(userId: string, subscriptionId: string, resumeAt?: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, userId },
      include: { plan: true },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');
    if (subscription.status !== SubscriptionStatus.ACTIVE) {
      throw new BadRequestException({
        code: 'NOT_ACTIVE',
        message: 'Only an active subscription can be paused.',
      });
    }

    const maxPause = subscription.plan.maxPauseCycles ?? MAX_CONSECUTIVE_PAUSE_CYCLES;
    if (subscription.pauseCyclesUsed >= maxPause) {
      throw new BadRequestException({
        code: 'PAUSE_LIMIT',
        message: `You can pause at most ${maxPause} cycle(s) in a row. Cancel instead if you need longer.`,
      });
    }

    const resumeDate = resumeAt ? new Date(resumeAt) : subscription.currentPeriodEnd;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.subscription.update({
        where: { id: subscriptionId },
        data: {
          status: SubscriptionStatus.PAUSED,
          pausedAt: new Date(),
          pauseResumesAt: resumeDate,
          pauseCyclesUsed: { increment: 1 },
          // Billing stops while paused. This is the whole point of pausing.
          nextBillingAt: resumeDate,
        },
      });

      // Only unfrozen future slots are skipped — a slot inside the freeze
      // window is already on a van's route and still runs.
      const freezeBoundary = new Date(Date.now() + SLOT_FREEZE_HOURS * 3_600_000);
      await tx.subscriptionSlot.updateMany({
        where: {
          subscriptionId,
          scheduledFor: { gt: freezeBoundary },
          status: { in: [SlotStatus.PLANNED, SlotStatus.BOOKED] },
        },
        data: { status: SlotStatus.SKIPPED },
      });

      return updated;
    });
  }

  async resume(userId: string, subscriptionId: string) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, userId },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');
    if (subscription.status !== SubscriptionStatus.PAUSED) {
      throw new BadRequestException({ code: 'NOT_PAUSED', message: 'This plan is not paused.' });
    }

    const updated = await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: {
        status: SubscriptionStatus.ACTIVE,
        pausedAt: null,
        pauseResumesAt: null,
        nextBillingAt: subscription.currentPeriodEnd,
      },
    });

    await this.generateSlots(subscriptionId);
    return updated;
  }

  /**
   * Cancellation.
   *
   * Default policy: access continues to the end of the paid period and no
   * pro-rata refund is given, because the slot reservation has already cost us
   * capacity. Flip SUBSCRIPTION_PRORATA_REFUND if the business decides
   * otherwise — the branch is here rather than scattered.
   */
  async cancel(userId: string, subscriptionId: string, reason?: string, immediate = false) {
    const subscription = await this.prisma.subscription.findFirst({
      where: { id: subscriptionId, userId },
      include: { plan: true },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');
    if (subscription.status === SubscriptionStatus.CANCELLED) {
      throw new BadRequestException({ code: 'ALREADY_CANCELLED', message: 'Already cancelled.' });
    }

    const washesRemaining = Math.max(
      0,
      subscription.plan.washesPerMonth - subscription.washesUsedThisCycle,
    );

    let refundFils = 0;
    if (immediate && SUBSCRIPTION_PRORATA_REFUND) {
      refundFils = Math.round(
        (subscription.priceFilsLocked * washesRemaining) / subscription.plan.washesPerMonth,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.update({
        where: { id: subscriptionId },
        data: {
          status: immediate ? SubscriptionStatus.CANCELLED : SubscriptionStatus.ACTIVE,
          cancelAtPeriodEnd: !immediate,
          cancelledAt: immediate ? new Date() : null,
          cancellationReason: reason?.slice(0, 255),
          nextBillingAt: null,
        },
      });

      if (immediate) {
        const freezeBoundary = new Date(Date.now() + SLOT_FREEZE_HOURS * 3_600_000);
        await tx.subscriptionSlot.updateMany({
          where: {
            subscriptionId,
            scheduledFor: { gt: freezeBoundary },
            status: { in: [SlotStatus.PLANNED, SlotStatus.BOOKED] },
          },
          data: { status: SlotStatus.FORFEITED },
        });
      }

      return sub;
    });

    await this.notifications.notifySubscriptionCancelled(updated, immediate, washesRemaining);

    return {
      subscription: updated,
      washesRemaining,
      refundFils,
      accessUntil: immediate ? new Date() : subscription.currentPeriodEnd,
      policy: immediate
        ? SUBSCRIPTION_PRORATA_REFUND
          ? 'IMMEDIATE_PRORATA_REFUND'
          : 'IMMEDIATE_NO_REFUND'
        : 'CANCEL_AT_PERIOD_END',
    };
  }

  // ──────────────────────── Slot → Booking materialisation ──────────────────

  /**
   * Turn a due slot into a real booking so it enters the normal dispatch flow.
   * Run by the subscription worker roughly a day ahead of each slot.
   */
  async materialiseSlot(slotId: string): Promise<string | null> {
    return this.prisma.serializable(async (tx) => {
      const slot = await tx.subscriptionSlot.findUnique({
        where: { id: slotId },
        include: {
          subscription: {
            include: { plan: { include: { packages: true } }, vehicle: true, location: true },
          },
        },
      });

      if (!slot || slot.status !== SlotStatus.PLANNED || slot.bookingId) return null;
      if (slot.subscription.status !== SubscriptionStatus.ACTIVE) return null;

      const { subscription } = slot;
      const packageId = subscription.plan.packages[0]?.packageId;
      if (!packageId) {
        this.logger.error(`Plan ${subscription.planId} has no service package configured`);
        return null;
      }

      const locationId = slot.overrideLocationId ?? subscription.locationId;
      const location =
        locationId === subscription.locationId
          ? subscription.location
          : await tx.savedLocation.findUniqueOrThrow({ where: { id: locationId } });

      const { startUtc, endUtc } = resolveWindowUtc(slot.scheduledFor, slot.window);
      const vehicle = subscription.vehicle;

      const booking = await tx.booking.create({
        data: {
          reference: generateBookingReference(),
          customerId: subscription.userId,
          vehicleId: vehicle.id,
          locationId: location.id,
          packageId,
          zoneId: location.zoneId,
          kind: BookingKind.SUBSCRIPTION_OCCURRENCE,
          subscriptionId: subscription.id,
          // Already paid for by the monthly charge, so it goes straight in.
          status: BookingStatus.SCHEDULED,
          window: slot.window,
          scheduledStart: startUtc,
          scheduledEnd: endUtc,

          siteWaterAvailable: location.hasWaterOutlet,
          sitePowerAvailable: location.hasPowerOutlet,

          snapshotPlate: vehicle.plateNumber,
          snapshotCarLabel: `${vehicle.color} ${vehicle.make} ${vehicle.model}`,
          snapshotParkingFloor: location.parkingFloor,
          snapshotParkingSpot: location.parkingSpot,
          snapshotLat: location.lat,
          snapshotLng: location.lng,

          // Zero-value booking: the money was collected by the subscription.
          basePriceFils: 0,
          totalFils: 0,
          taxFils: 0,
        },
      });

      await tx.subscriptionSlot.update({
        where: { id: slotId },
        data: { status: SlotStatus.BOOKED, bookingId: booking.id, lockedAt: new Date() },
      });

      await tx.subscription.update({
        where: { id: subscription.id },
        data: { washesUsedThisCycle: { increment: 1 } },
      });

      await tx.bookingEvent.create({
        data: {
          bookingId: booking.id,
          toStatus: BookingStatus.SCHEDULED,
          reason: `Subscription slot ${slot.cycleIndex} materialised`,
          metadata: { subscriptionId: subscription.id, slotId },
        },
      });

      return booking.id;
    });
  }

  // ─────────────────────────────── Reads ────────────────────────────────────

  async listForUser(userId: string) {
    return this.prisma.subscription.findMany({
      where: { userId, status: { not: SubscriptionStatus.EXPIRED } },
      include: {
        plan: true,
        vehicle: { select: { plateNumber: true, make: true, model: true, color: true } },
        location: { select: { label: true, addressLine: true, parkingFloor: true, parkingSpot: true } },
        slots: {
          where: { scheduledFor: { gte: new Date() } },
          orderBy: { scheduledFor: 'asc' },
          take: 6,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ────────────────────────────── Internals ─────────────────────────────────

  /** The single freeze check every mutation shares. */
  private assertMutable(scheduledFor: Date, status: SlotStatus): void {
    if (!([SlotStatus.PLANNED, SlotStatus.BOOKED] as SlotStatus[]).includes(status)) {
      throw new BadRequestException({
        code: 'SLOT_NOT_EDITABLE',
        message: 'This wash can no longer be changed.',
      });
    }
    if (isSlotFrozen(scheduledFor)) {
      throw new BadRequestException({
        code: 'SLOT_FROZEN',
        message: `Changes close ${SLOT_FREEZE_HOURS} hours before a wash. The van is already loaded for this run.`,
        details: { freezeHours: SLOT_FREEZE_HOURS, scheduledFor },
      });
    }
  }
}
