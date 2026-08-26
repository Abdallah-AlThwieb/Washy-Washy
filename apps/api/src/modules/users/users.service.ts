import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Everything the app needs on cold start, in one round trip. */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        phone: true,
        email: true,
        fullName: true,
        role: true,
        locale: true,
        avatarKey: true,
        referralCode: true,
        marketingOptIn: true,
        createdAt: true,
        vehicles: {
          where: { deletedAt: null },
          select: {
            id: true,
            plateNumber: true,
            make: true,
            model: true,
            year: true,
            color: true,
            sizeClass: true,
            isDefault: true,
            photoKey: true,
          },
          orderBy: { isDefault: 'desc' },
        },
        locations: {
          where: { deletedAt: null },
          select: {
            id: true,
            label: true,
            lat: true,
            lng: true,
            addressLine: true,
            buildingName: true,
            parkingFloor: true,
            parkingSpot: true,
            hasWaterOutlet: true,
            hasPowerOutlet: true,
            isDefault: true,
            zoneId: true,
          },
          orderBy: { isDefault: 'desc' },
        },
        wallet: { select: { balanceFils: true, currency: true, isFrozen: true } },
        subscriptions: {
          where: { status: { in: ['ACTIVE', 'PAUSED', 'PAST_DUE'] } },
          select: {
            id: true,
            status: true,
            preferredDow: true,
            preferredWindow: true,
            currentPeriodEnd: true,
            washesUsedThisCycle: true,
            plan: { select: { tier: true, nameEn: true, nameAr: true, washesPerMonth: true } },
          },
        },
        cleanerProfile: {
          select: {
            id: true,
            employeeCode: true,
            isOnShift: true,
            nightShiftCertified: true,
            ratingAvg: true,
            completedJobs: true,
            van: { select: { code: true, waterRemainingL: true, waterCapacityL: true } },
          },
        },
      },
    });

    if (!user) throw new NotFoundException('User not found');

    const [activeBookings, unreadCount] = await Promise.all([
      this.prisma.booking.count({
        where: {
          customerId: userId,
          status: { in: ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'] },
        },
      }),
      this.prisma.notificationLog.count({ where: { userId, readAt: null } }),
    ]);

    return { ...user, activeBookings, unreadNotifications: unreadCount };
  }

  async updateProfile(
    userId: string,
    data: { fullName?: string; email?: string; locale?: 'ar' | 'en'; marketingOptIn?: boolean },
  ) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.fullName !== undefined ? { fullName: data.fullName.trim().slice(0, 120) } : {}),
        ...(data.email !== undefined ? { email: data.email.toLowerCase().trim() } : {}),
        ...(data.locale !== undefined ? { locale: data.locale } : {}),
        ...(data.marketingOptIn !== undefined ? { marketingOptIn: data.marketingOptIn } : {}),
      },
      select: { id: true, fullName: true, email: true, locale: true, marketingOptIn: true },
    });
    await this.redis.client.del(`usr:status:${userId}`);
    return updated;
  }

  async registerDevice(
    userId: string,
    dto: { fcmToken: string; platform: string; appVersion?: string },
  ) {
    // One token belongs to one user — reassigning on conflict handles the case
    // where two accounts share a handset.
    return this.prisma.deviceToken.upsert({
      where: { fcmToken: dto.fcmToken },
      create: {
        userId,
        fcmToken: dto.fcmToken,
        platform: dto.platform,
        appVersion: dto.appVersion,
      },
      update: { userId, appVersion: dto.appVersion, lastSeenAt: new Date() },
      select: { id: true, platform: true, lastSeenAt: true },
    });
  }

  /**
   * Account deletion under Jordan's Personal Data Protection Law.
   *
   * Not a hard delete: financial records must be retained for the statutory
   * period, and orphaning bookings would corrupt the ledger. Instead the
   * personal data is scrubbed and the row is kept as an opaque shell, so
   * "who was this booking for?" becomes unanswerable while the money still
   * reconciles.
   */
  async requestDeletion(userId: string) {
    const openBookings = await this.prisma.booking.count({
      where: {
        customerId: userId,
        status: { in: ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'] },
      },
    });
    if (openBookings > 0) {
      throw new NotFoundException({
        code: 'OPEN_BOOKINGS',
        message: `You have ${openBookings} upcoming booking(s). Cancel them first.`,
      });
    }

    const anonId = randomUUID().replace(/-/g, '').slice(0, 12);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          // Placeholder values keep the unique constraints satisfied.
          phone: `+000${anonId}`,
          email: null,
          fullName: null,
          avatarKey: null,
          passwordHash: null,
          totpSecretEnc: null,
          referralCode: null,
          marketingOptIn: false,
          status: UserStatus.DELETED,
          deletedAt: new Date(),
        },
      }),
      this.prisma.savedLocation.updateMany({
        where: { userId },
        data: { addressLine: null, buildingName: null, accessNotesEnc: null, deletedAt: new Date() },
      }),
      this.prisma.vehicle.updateMany({ where: { ownerId: userId }, data: { deletedAt: new Date() } }),
      this.prisma.deviceToken.deleteMany({ where: { userId } }),
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.subscription.updateMany({
        where: { userId, status: { in: ['ACTIVE', 'PAUSED', 'PAST_DUE'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancellationReason: 'Account deleted' },
      }),
    ]);

    await this.redis.client.del(`usr:status:${userId}`);
    this.logger.log(`Account ${userId} anonymised under PDPL erasure request`);

    return {
      status: 'DELETED',
      message:
        'Your personal data has been erased. Transaction records are retained without identifying ' +
        'information, as required by Jordanian tax law.',
    };
  }
}
