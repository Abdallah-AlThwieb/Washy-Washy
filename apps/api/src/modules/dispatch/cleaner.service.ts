import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { BookingStatus, UserRole, VanStatus } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { ZonesService } from '../zones/zones.service';
import { RoutingService } from './routing.service';
import { BookingsService } from '../bookings/bookings.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CLEANER_ACTIVE_STATUSES } from '../bookings/booking-state-machine';
import { UNREACHABLE_FEE_BPS, UNREACHABLE_WAIT_MINUTES, applyBps } from '../../common/business-rules';

/**
 * Everything the Cleaner/Van app does.
 *
 * Written defensively: field technicians work in basements with no signal, so
 * every action must be safe to retry, and none of them may depend on the app
 * having stayed online since the last step.
 */
@Injectable()
export class CleanerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly zones: ZonesService,
    private readonly routing: RoutingService,
    private readonly bookings: BookingsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Resolve the caller's cleaner profile, or refuse. */
  async profileFor(userId: string) {
    const profile = await this.prisma.cleanerProfile.findUnique({
      where: { userId },
      include: {
        van: { select: { id: true, code: true, waterRemainingL: true, waterCapacityL: true, capability: true } },
        user: { select: { fullName: true, phone: true, avatarKey: true } },
      },
    });
    if (!profile) throw new ForbiddenException('No cleaner profile is linked to this account');
    return profile;
  }

  // ────────────────────────────── Shift ─────────────────────────────────────

  async startShift(userId: string, vanId: string | undefined, lat: number, lng: number) {
    const profile = await this.profileFor(userId);
    const targetVanId = vanId ?? profile.vanId;

    if (!targetVanId) {
      throw new BadRequestException({ code: 'NO_VAN', message: 'Select a van before starting your shift.' });
    }

    // One van, one active driver.
    const conflict = await this.prisma.cleanerProfile.findFirst({
      where: { vanId: targetVanId, isOnShift: true, id: { not: profile.id } },
      select: { id: true },
    });
    if (conflict) {
      throw new BadRequestException({
        code: 'VAN_IN_USE',
        message: 'This van is already assigned to another cleaner on shift.',
      });
    }

    const updated = await this.prisma.cleanerProfile.update({
      where: { id: profile.id },
      data: {
        isOnShift: true,
        shiftStartedAt: new Date(),
        vanId: targetVanId,
        lastLat: lat,
        lastLng: lng,
        lastPingAt: new Date(),
      },
    });

    await Promise.all([
      this.zones.syncCleanerGeo(profile.id, lat, lng),
      this.prisma.van.update({ where: { id: targetVanId }, data: { status: VanStatus.IDLE } }),
    ]);

    return updated;
  }

  async endShift(userId: string) {
    const profile = await this.profileFor(userId);

    const open = await this.prisma.booking.count({
      where: { cleanerId: profile.id, status: { in: CLEANER_ACTIVE_STATUSES } },
    });
    if (open > 0) {
      throw new BadRequestException({
        code: 'OPEN_JOBS',
        message: `You still have ${open} open job(s). Complete or hand them over first.`,
      });
    }

    const updated = await this.prisma.cleanerProfile.update({
      where: { id: profile.id },
      data: { isOnShift: false, shiftStartedAt: null },
    });

    if (profile.vanId) {
      await this.prisma.van.update({
        where: { id: profile.vanId },
        data: { status: VanStatus.OFFLINE },
      });
    }
    return updated;
  }

  /**
   * Location ping.
   *
   * Hot path — fires every ~15s per active cleaner. Redis absorbs the writes
   * and the database is updated at most once every 30s, which is plenty for
   * dispatch proximity and keeps Cloud SQL write IOPS flat.
   */
  async ping(userId: string, lat: number, lng: number, heading?: number, speedKph?: number) {
    const profile = await this.profileFor(userId);

    await this.redis.client.setex(
      `cleaner:pos:${profile.id}`,
      120,
      JSON.stringify({ lat, lng, heading, speedKph, at: Date.now() }),
    );

    const shouldPersist = await this.redis.client.set(
      `cleaner:persist:${profile.id}`,
      '1',
      'EX',
      30,
      'NX',
    );

    if (shouldPersist) {
      await this.prisma.cleanerProfile.update({
        where: { id: profile.id },
        data: { lastLat: lat, lastLng: lng, lastPingAt: new Date() },
      });
      await this.zones.syncCleanerGeo(profile.id, lat, lng);
      if (profile.vanId) {
        await this.prisma.van.update({
          where: { id: profile.vanId },
          data: { lastLat: lat, lastLng: lng, lastPingAt: new Date() },
        });
        await this.zones.syncVanGeo(profile.vanId, lat, lng);
      }
    }

    // Push the position to any customer watching a live job.
    const active = await this.prisma.booking.findMany({
      where: { cleanerId: profile.id, status: { in: [BookingStatus.EN_ROUTE, BookingStatus.ARRIVED] } },
      select: { id: true, trackingToken: true, snapshotLat: true, snapshotLng: true },
    });

    for (const booking of active) {
      const eta = await this.routing.liveEtaMinutes(
        { lat, lng },
        { lat: Number(booking.snapshotLat), lng: Number(booking.snapshotLng) },
      );
      this.realtime.publishCleanerPosition(booking.trackingToken, { lat, lng, heading, etaMinutes: eta });
    }

    return { ok: true, persisted: Boolean(shouldPersist) };
  }

  // ─────────────────────────────── Jobs ─────────────────────────────────────

  async myJobs(userId: string) {
    const profile = await this.profileFor(userId);

    const [active, offers, route] = await Promise.all([
      this.prisma.booking.findMany({
        where: { cleanerId: profile.id, status: { in: CLEANER_ACTIVE_STATUSES } },
        include: {
          package: { select: { nameEn: true, nameAr: true, durationMin: true, includesInterior: true, includesWax: true, includesTyreShine: true } },
          location: { select: { addressLine: true, buildingName: true, parkingFloor: true, parkingSpot: true, isCovered: true } },
          proofs: { select: { kind: true } },
          customer: { select: { fullName: true, phone: true } },
        },
        orderBy: [{ routeSequence: 'asc' }, { scheduledStart: 'asc' }],
      }),
      this.prisma.dispatchOffer.findMany({
        where: { cleanerId: profile.id, acceptedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
        include: {
          booking: {
            select: {
              id: true,
              reference: true,
              scheduledStart: true,
              window: true,
              totalFils: true,
              snapshotCarLabel: true,
              snapshotParkingFloor: true,
              snapshotParkingSpot: true,
              package: { select: { nameEn: true, nameAr: true, durationMin: true } },
            },
          },
        },
      }),
      this.prisma.nightRoute.findFirst({
        where: { cleanerId: profile.id, finishedAt: null },
        select: {
          id: true,
          code: true,
          plannedStops: true,
          completedStops: true,
          windowStart: true,
          windowEnd: true,
          polyline: true,
        },
      }),
    ]);

    return { profile, active, offers, nightRoute: route };
  }

  /**
   * Full job detail. This is the screen the cleaner works from, so it carries
   * everything needed to physically find the car — including the decrypted
   * access notes, which are released only to the assigned cleaner.
   */
  async jobDetail(userId: string, bookingId: string) {
    const profile = await this.profileFor(userId);
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, cleanerId: profile.id },
      include: {
        package: true,
        location: true,
        vehicle: { select: { plateNumber: true, make: true, model: true, color: true, photoKey: true } },
        customer: { select: { fullName: true, phone: true, locale: true } },
        proofs: true,
      },
    });
    if (!booking) throw new NotFoundException('Job not found or not assigned to you');
    return booking;
  }

  // ─────────────────────── Job status transitions ───────────────────────────

  async startDriving(userId: string, bookingId: string, lat: number, lng: number) {
    const profile = await this.profileFor(userId);
    await this.bookings.assertOwnedByCleaner(bookingId, profile.id);

    if (profile.vanId) {
      await this.prisma.van.update({ where: { id: profile.vanId }, data: { status: VanStatus.ON_ROUTE } });
    }
    return this.bookings.transition(bookingId, BookingStatus.EN_ROUTE, { id: userId, role: UserRole.CLEANER }, {
      lat,
      lng,
      reason: 'Cleaner started driving',
    });
  }

  async markArrived(userId: string, bookingId: string, lat: number, lng: number) {
    const profile = await this.profileFor(userId);
    await this.bookings.assertOwnedByCleaner(bookingId, profile.id);
    return this.bookings.transition(bookingId, BookingStatus.ARRIVED, { id: userId, role: UserRole.CLEANER }, {
      lat,
      lng,
      reason: 'Cleaner arrived at the parking spot',
    });
  }

  async startWash(userId: string, bookingId: string, lat: number, lng: number) {
    const profile = await this.profileFor(userId);
    await this.bookings.assertOwnedByCleaner(bookingId, profile.id);

    // The BEFORE photo is the gate — it is the customer's protection against
    // a pre-existing scratch being blamed on us, and ours against the reverse.
    const before = await this.prisma.bookingProof.count({ where: { bookingId, kind: 'BEFORE' } });
    if (before === 0) {
      throw new BadRequestException({
        code: 'BEFORE_PHOTO_REQUIRED',
        message: 'Take the BEFORE photo before starting the wash.',
      });
    }

    if (profile.vanId) {
      await this.prisma.van.update({ where: { id: profile.vanId }, data: { status: VanStatus.WASHING } });
    }
    return this.bookings.transition(bookingId, BookingStatus.IN_PROGRESS, { id: userId, role: UserRole.CLEANER }, {
      lat,
      lng,
      reason: 'Wash started',
    });
  }

  /**
   * Complete the job. Requires BEFORE + AFTER photos and an explicit
   * confirmation that the parking spot was left dry — in an underground
   * garage a wet floor is a genuine liability, not a nicety.
   */
  async completeWash(
    userId: string,
    bookingId: string,
    payload: { lat: number; lng: number; areaLeftDry: boolean; note?: string },
  ) {
    const profile = await this.profileFor(userId);
    await this.bookings.assertOwnedByCleaner(bookingId, profile.id);

    await this.prisma.booking.update({
      where: { id: bookingId },
      data: { areaLeftDry: payload.areaLeftDry, cleanerNote: payload.note?.slice(0, 500) },
    });

    const booking = await this.bookings.transition(
      bookingId,
      BookingStatus.COMPLETED,
      { id: userId, role: UserRole.CLEANER },
      { lat: payload.lat, lng: payload.lng, reason: 'Wash completed with proof' },
    );

    if (profile.vanId) {
      await this.prisma.van.update({ where: { id: profile.vanId }, data: { status: VanStatus.IDLE } });
    }
    return booking;
  }

  /**
   * The car is not there, is blocked in, or the garage is inaccessible.
   * Charged at half rate after a mandatory on-site wait, and only with a
   * photo of the empty spot as evidence.
   */
  async markUnreachable(userId: string, bookingId: string, reason: string, lat: number, lng: number) {
    const profile = await this.profileFor(userId);
    const booking = await this.bookings.assertOwnedByCleaner(bookingId, profile.id);

    if (!booking.arrivedAt) {
      throw new BadRequestException({
        code: 'NOT_ARRIVED',
        message: 'Mark yourself as arrived first.',
      });
    }

    const waitedMinutes = Math.floor((Date.now() - booking.arrivedAt.getTime()) / 60_000);
    if (waitedMinutes < UNREACHABLE_WAIT_MINUTES) {
      throw new BadRequestException({
        code: 'WAIT_PERIOD',
        message: `Please wait ${UNREACHABLE_WAIT_MINUTES - waitedMinutes} more minute(s) and try contacting the customer.`,
      });
    }

    const evidence = await this.prisma.bookingProof.count({
      where: { bookingId, kind: { in: ['BEFORE', 'DAMAGE_NOTE'] } },
    });
    if (evidence === 0) {
      throw new BadRequestException({
        code: 'EVIDENCE_REQUIRED',
        message: 'Upload a photo of the parking spot as evidence.',
      });
    }

    const feeFils = applyBps(booking.totalFils, UNREACHABLE_FEE_BPS);

    return this.bookings.transition(
      bookingId,
      BookingStatus.FAILED_UNREACHABLE,
      { id: userId, role: UserRole.CLEANER },
      {
        lat,
        lng,
        reason: reason.slice(0, 255),
        metadata: { waitedMinutes, feeFils },
        extraData: { failureReason: reason.slice(0, 255), cancellationFeeFils: feeFils },
      },
    );
  }
}
