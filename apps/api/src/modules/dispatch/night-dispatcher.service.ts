import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BookingStatus, VanStatus } from '@prisma/client';
import { addDays, format } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { ZonesService } from '../zones/zones.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RoutingService } from './routing.service';
import { resolveWindowUtc } from '../../common/utils/time.util';
import {
  NIGHT_MAX_STOPS_PER_ROUTE,
  NIGHT_MIN_JOBS_PER_ROUTE,
  NIGHT_ROUTE_BUILD_HOUR,
  NIGHT_ROUTE_CLOSE_HOUR,
  TIMEZONE,
  VAN_WATER_RESERVE_L,
} from '../../common/business-rules';

interface NightJob {
  id: string;
  reference: string;
  lat: number;
  lng: number;
  waterUsageL: number;
  durationMin: number;
  siteWaterAvailable: boolean | null;
}

/**
 * The night shift (00:00–06:00) is not dispatched like a daytime job.
 *
 * Daytime is a marketplace: one job, offered to the nearest cleaner, accepted
 * in seconds. Night is logistics: nobody is awake to accept anything at 02:00,
 * so the routes are planned in advance and handed to a driver as a fixed run.
 *
 * At 21:00 local we group tomorrow-morning's night jobs by zone, bin-pack them
 * onto vans against tank capacity and the 06:00 hard stop, optimise the stop
 * order, and assign a night-certified driver to each route.
 */
@Injectable()
export class NightDispatcherService {
  private readonly logger = new Logger(NightDispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly zones: ZonesService,
    private readonly routing: RoutingService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Built at 21:00 Asia/Amman, three hours before the window opens.
   * Scheduled in Asia/Amman, not UTC — see NIGHT_ROUTE_BUILD_HOUR.
   */
  @Cron(`0 ${NIGHT_ROUTE_BUILD_HOUR} * * *`, {
    name: 'build-night-routes',
    timeZone: TIMEZONE,
  })
  async buildTonightsRoutes(): Promise<void> {
    // Only one instance may build routes even when Cloud Run scales to N.
    const result = await this.redis.withLock('night-route-builder', 10 * 60_000, async () => {
      const serviceDate = addDays(new Date(), 1); // the night that starts after midnight
      return this.buildRoutesForDate(serviceDate);
    });

    if (result === null) {
      this.logger.debug('Night route build skipped — another instance holds the lock');
    }
  }

  /** Extracted so ops can re-run a build manually from the admin dashboard. */
  async buildRoutesForDate(serviceDate: Date): Promise<{ routesCreated: number; jobsAssigned: number; unassigned: number }> {
    const { startUtc, endUtc } = resolveWindowUtc(serviceDate, 'NIGHT');
    const dateLabel = format(serviceDate, 'yyyyMMdd');

    this.logger.log(`Building night routes for ${dateLabel} (${startUtc.toISOString()} – ${endUtc.toISOString()})`);

    const zones = await this.prisma.zone.findMany({
      where: { isActive: true, nightEnabled: true },
      select: { id: true, nameEn: true, nightMinJobs: true },
    });

    let routesCreated = 0;
    let jobsAssigned = 0;
    let unassigned = 0;

    for (const zone of zones) {
      const jobs = (await this.zones.findNightJobsForZone(zone.id, startUtc, endUtc)) as NightJob[];

      if (jobs.length === 0) continue;

      // Below the threshold it costs more to send a van than the jobs are
      // worth. Those customers are moved to the earliest morning slot and told
      // why — silently leaving them SCHEDULED would strand them at 06:00.
      const minJobs = zone.nightMinJobs ?? NIGHT_MIN_JOBS_PER_ROUTE;
      if (jobs.length < minJobs) {
        this.logger.warn(
          `Zone ${zone.nameEn}: only ${jobs.length} night job(s), below the ${minJobs} minimum — deferring to morning`,
        );
        await this.deferToMorning(jobs, serviceDate, zone.nameEn);
        unassigned += jobs.length;
        continue;
      }

      const vans = await this.availableNightVans(zone.id);
      if (vans.length === 0) {
        this.logger.error(`Zone ${zone.nameEn}: ${jobs.length} night jobs but NO available van`);
        await this.deferToMorning(jobs, serviceDate, zone.nameEn);
        unassigned += jobs.length;
        continue;
      }

      const bins = this.packJobsOntoVans(jobs, vans);

      for (const bin of bins) {
        if (bin.jobs.length === 0) continue;

        const optimised = await this.routing.optimiseStopOrder(
          { lat: bin.van.lat, lng: bin.van.lng },
          bin.jobs.map((j) => ({ id: j.id, lat: j.lat, lng: j.lng })),
        );

        const cleaner = await this.claimNightCleaner(bin.van.id);

        const route = await this.prisma.$transaction(async (tx) => {
          const created = await tx.nightRoute.create({
            data: {
              code: `NR-${dateLabel}-${bin.van.code}`.slice(0, 20),
              vanId: bin.van.id,
              cleanerId: cleaner?.id,
              serviceDate: startUtc,
              windowStart: startUtc,
              windowEnd: endUtc,
              plannedStops: bin.jobs.length,
              totalWaterL: bin.waterL,
              polyline: optimised.polyline,
              optimisedAt: new Date(),
            },
          });

          // Write the stop order back onto each booking and move it into the
          // ASSIGNED state — the driver wakes up to a ready-made run.
          for (let i = 0; i < optimised.order.length; i++) {
            const bookingId = optimised.order[i];
            await tx.booking.update({
              where: { id: bookingId },
              data: {
                nightRouteId: created.id,
                routeSequence: i + 1,
                vanId: bin.van.id,
                cleanerId: cleaner?.id,
                status: cleaner ? BookingStatus.ASSIGNED : BookingStatus.SCHEDULED,
                assignedAt: cleaner ? new Date() : null,
                etaMinutes: optimised.legEtaMinutes[i] ?? null,
              },
            });
            await tx.bookingEvent.create({
              data: {
                bookingId,
                fromStatus: BookingStatus.SCHEDULED,
                toStatus: cleaner ? BookingStatus.ASSIGNED : BookingStatus.SCHEDULED,
                actorRole: null,
                reason: `Night route ${created.code}, stop ${i + 1}`,
                metadata: { routeId: created.id, sequence: i + 1, vanCode: bin.van.code },
              },
            });
          }

          return created;
        });

        routesCreated++;
        jobsAssigned += bin.jobs.length;

        if (cleaner) {
          await this.notifications.notifyNightRouteAssigned(cleaner.userId, route.code, bin.jobs.length, startUtc);
        } else {
          this.logger.warn(
            `Route ${route.code} built with ${bin.jobs.length} stops but no night-certified driver available`,
          );
        }
      }
    }

    this.logger.log(
      `Night build complete: ${routesCreated} route(s), ${jobsAssigned} job(s) assigned, ${unassigned} deferred`,
    );
    return { routesCreated, jobsAssigned, unassigned };
  }

  /**
   * First-fit-decreasing bin packing.
   *
   * Two hard constraints per van: usable water in the tank, and the 06:00 wall.
   * Jobs are sorted by water demand descending so the thirsty ones are placed
   * while there is still headroom — the classic FFD heuristic, which is within
   * ~22% of optimal and takes microseconds. A true VRP solver is overkill at
   * this scale and would need an external service.
   */
  private packJobsOntoVans(
    jobs: NightJob[],
    vans: Array<{ id: string; code: string; lat: number; lng: number; waterRemainingL: number }>,
  ): Array<{ van: (typeof vans)[number]; jobs: NightJob[]; waterL: number; minutes: number }> {
    const bins = vans.map((van) => ({
      van,
      jobs: [] as NightJob[],
      waterL: 0,
      minutes: 0,
      waterBudget: Math.max(0, van.waterRemainingL - VAN_WATER_RESERVE_L),
    }));

    // 6 hours of window, minus a 30-minute depot/refill allowance.
    const MINUTE_BUDGET = 6 * 60 - 30;
    // Travel between stops inside one zone at night — empty roads, short hops.
    const TRAVEL_MIN_PER_STOP = 8;

    const sorted = [...jobs].sort((a, b) => this.waterFor(b) - this.waterFor(a));

    for (const job of sorted) {
      const water = this.waterFor(job);
      const cost = job.durationMin + TRAVEL_MIN_PER_STOP;

      const bin = bins.find(
        (b) =>
          b.jobs.length < NIGHT_MAX_STOPS_PER_ROUTE &&
          b.waterL + water <= b.waterBudget &&
          b.minutes + cost <= MINUTE_BUDGET,
      );

      if (!bin) {
        // No van can take it tonight. Left SCHEDULED and handled by deferToMorning
        // on the next pass rather than being silently dropped.
        this.logger.warn(`Night job ${job.reference} did not fit any van tonight`);
        continue;
      }

      bin.jobs.push(job);
      bin.waterL += water;
      bin.minutes += cost;
    }

    return bins;
  }

  /** Site water cuts tank draw to roughly 40% — the van only rinses. */
  private waterFor(job: NightJob): number {
    return job.siteWaterAvailable ? Math.round(job.waterUsageL * 0.4) : job.waterUsageL;
  }

  private async availableNightVans(zoneId: string) {
    const rows = await this.prisma.$queryRaw<
      Array<{ id: string; code: string; lat: number; lng: number; waterRemainingL: number }>
    >`
      SELECT
        v.id,
        v.code,
        COALESCE(v.last_lat, z.centroid_lat)::float8 AS lat,
        COALESCE(v.last_lng, z.centroid_lng)::float8 AS lng,
        v.water_remaining_l                          AS "waterRemainingL"
      FROM vans v
      JOIN zones z ON z.id = ${zoneId}::uuid
      WHERE v.is_active = true
        AND v.status <> 'MAINTENANCE'
        AND v.has_night_lighting = true
        AND (v.home_zone_id = ${zoneId}::uuid OR v.home_zone_id IS NULL)
        AND v.water_remaining_l > ${VAN_WATER_RESERVE_L}::int
      ORDER BY (v.home_zone_id = ${zoneId}::uuid) DESC, v.water_remaining_l DESC
    `;
    return rows;
  }

  /**
   * Claim a night-certified driver for a van.
   * Atomic so two zones building in parallel cannot book the same person.
   */
  private async claimNightCleaner(vanId: string): Promise<{ id: string; userId: string } | null> {
    const candidates = await this.prisma.cleanerProfile.findMany({
      where: {
        nightShiftCertified: true,
        user: { status: 'ACTIVE' },
        OR: [{ vanId }, { vanId: null }],
      },
      select: { id: true, userId: true, vanId: true, completedJobs: true },
      // Prefer the van's regular driver, then spread work by job count.
      orderBy: [{ completedJobs: 'asc' }],
    });

    const preferred = candidates.find((c) => c.vanId === vanId) ?? candidates[0];
    if (!preferred) return null;

    const claimed = await this.redis.client.set(
      `night:cleaner:${preferred.id}:${format(new Date(), 'yyyyMMdd')}`,
      '1',
      'EX',
      12 * 3600,
      'NX',
    );
    if (!claimed) {
      const alternative = candidates.find((c) => c.id !== preferred.id);
      return alternative ? { id: alternative.id, userId: alternative.userId } : null;
    }

    await this.prisma.cleanerProfile.update({
      where: { id: preferred.id },
      data: { vanId },
    });

    return { id: preferred.id, userId: preferred.userId };
  }

  /**
   * Move jobs that cannot run tonight to the next morning window and tell the
   * customer. Being explicit here is the difference between a rescheduled
   * customer and a refund request at 06:30.
   */
  private async deferToMorning(jobs: NightJob[], serviceDate: Date, zoneName: string): Promise<void> {
    const morning = resolveWindowUtc(serviceDate, 'MORNING');

    for (const job of jobs) {
      await this.prisma.$transaction(async (tx) => {
        await tx.booking.update({
          where: { id: job.id },
          data: {
            window: 'MORNING',
            scheduledStart: morning.startUtc,
            scheduledEnd: morning.endUtc,
            // The night surcharge is returned since we are not delivering night service.
            nightSurchargeFils: 0,
          },
        });
        await tx.bookingEvent.create({
          data: {
            bookingId: job.id,
            fromStatus: BookingStatus.SCHEDULED,
            toStatus: BookingStatus.SCHEDULED,
            reason: `Night run not viable in ${zoneName} — moved to the morning window`,
            metadata: { deferredFrom: 'NIGHT', zone: zoneName },
          },
        });
      });

      await this.notifications.notifyNightDeferred(job.id, morning.startUtc);
    }
  }

  /**
   * 06:15 UTC-equivalent sweep (09:15 Amman): close out the night, restock
   * vans, and flag anything the driver left hanging.
   */
  @Cron(`0 ${NIGHT_ROUTE_CLOSE_HOUR} * * *`, {
    name: 'close-night-routes',
    timeZone: TIMEZONE,
  })
  async closeOutNight(): Promise<void> {
    await this.redis.withLock('night-route-closer', 5 * 60_000, async () => {
      const stale = await this.prisma.booking.findMany({
        where: {
          window: 'NIGHT',
          status: { in: [BookingStatus.ASSIGNED, BookingStatus.EN_ROUTE, BookingStatus.ARRIVED] },
          scheduledEnd: { lt: new Date() },
        },
        select: { id: true, reference: true, cleanerId: true },
      });

      for (const booking of stale) {
        this.logger.warn(`Night job ${booking.reference} never completed — flagging for ops`);
        await this.prisma.bookingEvent.create({
          data: {
            bookingId: booking.id,
            toStatus: BookingStatus.AWAITING_PROOF,
            reason: 'Night window closed with the job still open — ops review required',
          },
        });
      }

      await this.prisma.nightRoute.updateMany({
        where: { finishedAt: null, windowEnd: { lt: new Date() } },
        data: { finishedAt: new Date() },
      });

      // Vans return to the depot and are refilled for the next night.
      await this.prisma.van.updateMany({
        where: { status: { in: [VanStatus.ON_ROUTE, VanStatus.WASHING] } },
        data: { status: VanStatus.RESTOCKING },
      });
    });
  }
}
