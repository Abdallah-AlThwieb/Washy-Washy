import { Injectable, Logger } from '@nestjs/common';
import { BookingStatus, Prisma, TimeWindow, UserRole } from '@prisma/client';
import { subDays } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { ACTIVE_STATUSES } from '../bookings/booking-state-machine';

/**
 * Operations dashboard queries.
 *
 * These are read-heavy and run on every dashboard refresh, so they are written
 * as explicit aggregate SQL rather than N+1 Prisma reads.
 */
@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ────────────────────────── Live dispatcher board ─────────────────────────

  /** Everything the dispatcher's map needs in one call. */
  async liveBoard() {
    const [active, vans, cleaners, alerts] = await Promise.all([
      this.prisma.booking.findMany({
        where: { status: { in: ACTIVE_STATUSES } },
        select: {
          id: true,
          reference: true,
          status: true,
          window: true,
          scheduledStart: true,
          etaMinutes: true,
          snapshotLat: true,
          snapshotLng: true,
          snapshotCarLabel: true,
          snapshotParkingFloor: true,
          snapshotParkingSpot: true,
          routeSequence: true,
          zone: { select: { nameEn: true, nameAr: true } },
          cleaner: { select: { id: true, user: { select: { fullName: true } } } },
          van: { select: { code: true } },
        },
        orderBy: { scheduledStart: 'asc' },
        take: 300,
      }),

      this.prisma.van.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          status: true,
          capability: true,
          lastLat: true,
          lastLng: true,
          lastPingAt: true,
          waterRemainingL: true,
          waterCapacityL: true,
          homeZone: { select: { nameEn: true } },
        },
      }),

      this.prisma.cleanerProfile.findMany({
        where: { isOnShift: true },
        select: {
          id: true,
          employeeCode: true,
          lastLat: true,
          lastLng: true,
          lastPingAt: true,
          ratingAvg: true,
          nightShiftCertified: true,
          user: { select: { fullName: true, phone: true } },
          van: { select: { code: true } },
          _count: { select: { bookings: { where: { status: { in: ACTIVE_STATUSES } } } } },
        },
      }),

      // Jobs the auto-dispatcher gave up on.
      this.prisma.booking.findMany({
        where: {
          status: BookingStatus.DISPATCHING,
          cleanerId: null,
          createdAt: { lt: new Date(Date.now() - 5 * 60_000) },
        },
        select: {
          id: true,
          reference: true,
          scheduledStart: true,
          window: true,
          zone: { select: { nameEn: true } },
        },
        take: 50,
      }),
    ]);

    return {
      active,
      vans,
      cleaners,
      needsAttention: alerts,
      counts: {
        active: active.length,
        onShift: cleaners.length,
        vansAvailable: vans.filter((v) => v.status === 'IDLE').length,
        unassigned: alerts.length,
      },
    };
  }

  // ─────────────────────────────── Analytics ────────────────────────────────

  /**
   * The numbers the business actually runs on.
   * `days` bounds the window so a dashboard refresh cannot table-scan a year.
   */
  async overview(days = 30) {
    const since = subDays(new Date(), days);

    const [revenue, byStatus, byWindow, subs, ratings, topZones] = await Promise.all([
      this.prisma.$queryRaw<Array<{ day: string; revenueFils: number; jobs: number }>>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', completed_at AT TIME ZONE 'Asia/Amman'), 'YYYY-MM-DD') AS day,
          SUM(total_fils)::int AS "revenueFils",
          COUNT(*)::int        AS jobs
        FROM bookings
        WHERE status = 'COMPLETED' AND completed_at >= ${since}
        GROUP BY 1
        ORDER BY 1 ASC
      `,

      this.prisma.booking.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),

      this.prisma.booking.groupBy({
        by: ['window'],
        where: { createdAt: { gte: since }, status: 'COMPLETED' },
        _count: { _all: true },
        _sum: { totalFils: true },
      }),

      this.prisma.subscription.groupBy({
        by: ['status'],
        _count: { _all: true },
        _sum: { priceFilsLocked: true },
      }),

      this.prisma.review.aggregate({
        where: { createdAt: { gte: since } },
        _avg: { rating: true },
        _count: { _all: true },
      }),

      this.prisma.$queryRaw<Array<{ zone: string; jobs: number; revenueFils: number }>>`
        SELECT z.name_en AS zone, COUNT(*)::int AS jobs, SUM(b.total_fils)::int AS "revenueFils"
        FROM bookings b
        JOIN zones z ON z.id = b.zone_id
        WHERE b.status = 'COMPLETED' AND b.completed_at >= ${since}
        GROUP BY z.name_en
        ORDER BY jobs DESC
        LIMIT 10
      `,
    ]);

    const completed = byStatus.find((s) => s.status === 'COMPLETED')?._count._all ?? 0;
    const cancelled =
      (byStatus.find((s) => s.status === 'CANCELLED_BY_CUSTOMER')?._count._all ?? 0) +
      (byStatus.find((s) => s.status === 'CANCELLED_BY_OPS')?._count._all ?? 0);
    const failed = byStatus.find((s) => s.status === 'FAILED_UNREACHABLE')?._count._all ?? 0;
    const total = byStatus.reduce((sum, s) => sum + s._count._all, 0);

    const activeSubs = subs.find((s) => s.status === 'ACTIVE');

    return {
      periodDays: days,
      revenueByDay: revenue,
      totalRevenueFils: revenue.reduce((sum, r) => sum + r.revenueFils, 0),
      jobs: { total, completed, cancelled, failed },
      completionRate: total ? Math.round((completed / total) * 100) : 0,
      byWindow: byWindow.map((w) => ({
        window: w.window,
        jobs: w._count._all,
        revenueFils: w._sum.totalFils ?? 0,
      })),
      // The number that tells us whether the USP is working.
      nightShare: (() => {
        const night = byWindow.find((w) => w.window === 'NIGHT')?._count._all ?? 0;
        return completed ? Math.round((night / completed) * 100) : 0;
      })(),
      subscriptions: {
        active: activeSubs?._count._all ?? 0,
        mrrFils: activeSubs?._sum.priceFilsLocked ?? 0,
        byStatus: subs.map((s) => ({ status: s.status, count: s._count._all })),
      },
      rating: { average: Number(ratings._avg.rating?.toFixed(2) ?? 0), count: ratings._count._all },
      topZones,
    };
  }

  /** Proof-of-work compliance — the metric that protects us in a dispute. */
  async proofCompliance(days = 7) {
    const since = subDays(new Date(), days);
    return this.prisma.$queryRaw<
      Array<{ cleaner: string; jobs: number; withBoth: number; compliancePct: number }>
    >`
      SELECT
        u.full_name AS cleaner,
        COUNT(DISTINCT b.id)::int AS jobs,
        COUNT(DISTINCT b.id) FILTER (
          WHERE EXISTS (SELECT 1 FROM booking_proofs p WHERE p.booking_id = b.id AND p.kind = 'BEFORE')
            AND EXISTS (SELECT 1 FROM booking_proofs p WHERE p.booking_id = b.id AND p.kind = 'AFTER')
        )::int AS "withBoth",
        ROUND(
          100.0 * COUNT(DISTINCT b.id) FILTER (
            WHERE EXISTS (SELECT 1 FROM booking_proofs p WHERE p.booking_id = b.id AND p.kind = 'BEFORE')
              AND EXISTS (SELECT 1 FROM booking_proofs p WHERE p.booking_id = b.id AND p.kind = 'AFTER')
          ) / NULLIF(COUNT(DISTINCT b.id), 0)
        )::int AS "compliancePct"
      FROM bookings b
      JOIN cleaner_profiles cp ON cp.id = b.cleaner_id
      JOIN users u ON u.id = cp.user_id
      WHERE b.status = 'COMPLETED' AND b.completed_at >= ${since}
      GROUP BY u.full_name
      ORDER BY "compliancePct" ASC
    `;
  }

  // ──────────────────────────── Audited writes ──────────────────────────────

  /**
   * Every staff mutation writes an audit row in the same transaction as the
   * change. If the audit write fails, the change is rolled back — an
   * unattributable admin action is worse than a failed one.
   */
  async auditedUpdate<T>(
    actor: { id: string; role: UserRole; ipHash?: string; userAgent?: string },
    entity: { type: string; id: string },
    action: string,
    before: unknown,
    mutate: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const result = await mutate(tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action,
          entityType: entity.type,
          entityId: entity.id,
          before: before as Prisma.InputJsonValue,
          after: result as Prisma.InputJsonValue,
          ipHash: actor.ipHash,
          userAgent: actor.userAgent?.slice(0, 255),
        },
      });
      return result;
    });
  }

  async auditTrail(entityType: string, entityId: string, take = 50) {
    return this.prisma.auditLog.findMany({
      where: { entityType, entityId },
      include: { actor: { select: { fullName: true, email: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  // ───────────────────────────── Fleet & zones ──────────────────────────────

  async refillVan(vanId: string, litres?: number) {
    const van = await this.prisma.van.findUniqueOrThrow({ where: { id: vanId } });
    return this.prisma.van.update({
      where: { id: vanId },
      data: {
        waterRemainingL: Math.min(van.waterCapacityL, litres ?? van.waterCapacityL),
        status: 'IDLE',
      },
    });
  }

  async setZoneCapacity(zoneId: string, dayOfWeek: number, window: TimeWindow, maxJobs: number) {
    return this.prisma.zoneCapacity.upsert({
      where: { zoneId_dayOfWeek_window: { zoneId, dayOfWeek, window } },
      create: { zoneId, dayOfWeek, window, maxJobs },
      update: { maxJobs },
    });
  }
}
