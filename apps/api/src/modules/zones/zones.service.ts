import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';

export interface NearbyCleaner {
  cleanerId: string;
  userId: string;
  vanId: string | null;
  distanceM: number;
  ratingAvg: number;
  waterRemainingL: number;
  idleSeconds: number;
  nightCertified: boolean;
}

/**
 * All geospatial work lives here.
 *
 * Prisma has no first-class PostGIS support, so these are hand-written
 * parameterised queries. They are the only raw SQL in the codebase and every
 * one of them binds its inputs — never interpolates them.
 */
@Injectable()
export class ZonesService {
  private readonly logger = new Logger(ZonesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Which operating zone contains this pin?
   *
   * Cached because a customer re-pinning the same building shouldn't cost a
   * polygon scan each time. Returns null when the point is outside coverage.
   */
  async resolveZoneForPoint(lat: number, lng: number): Promise<string | null> {
    // ~100m precision is plenty for a zone lookup and keeps the cache warm.
    const cacheKey = `zone:pt:${lat.toFixed(3)}:${lng.toFixed(3)}`;
    const cached = await this.redis.client.get(cacheKey);
    if (cached !== null) return cached === 'NONE' ? null : cached;

    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM zones
      WHERE is_active = true
        AND ST_Contains(
              boundary::geometry,
              ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)
            )
      ORDER BY ST_Area(boundary::geometry) ASC
      LIMIT 1
    `;

    const zoneId = rows[0]?.id ?? null;
    await this.redis.client.setex(cacheKey, 86_400, zoneId ?? 'NONE');
    return zoneId;
  }

  /** Keep the PostGIS point column in step with the lat/lng columns. */
  async syncLocationGeo(locationId: string, lat: number, lng: number): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE saved_locations
      SET geo = ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography
      WHERE id = ${locationId}::uuid
    `;
  }

  async syncCleanerGeo(cleanerId: string, lat: number, lng: number): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE cleaner_profiles
      SET last_geo = ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography
      WHERE id = ${cleanerId}::uuid
    `;
  }

  async syncVanGeo(vanId: string, lat: number, lng: number): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE vans
      SET last_geo = ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography
      WHERE id = ${vanId}::uuid
    `;
  }

  /**
   * Cleaners currently on shift within `radiusM` of a point, nearest first.
   *
   * Only returns cleaners whose van still has enough water for the job, and —
   * for night work — only those cleared for the 00:00–06:00 shift.
   */
  async findNearbyCleaners(
    lat: number,
    lng: number,
    radiusM: number,
    options: { requireNightCertified?: boolean; minWaterL?: number; limit?: number } = {},
  ): Promise<NearbyCleaner[]> {
    const { requireNightCertified = false, minWaterL = 0, limit = 20 } = options;

    return this.prisma.$queryRaw<NearbyCleaner[]>`
      SELECT
        cp.id                                             AS "cleanerId",
        cp.user_id                                        AS "userId",
        cp.van_id                                         AS "vanId",
        ROUND(ST_Distance(
          cp.last_geo,
          ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography
        ))::int                                           AS "distanceM",
        cp.rating_avg::float8                             AS "ratingAvg",
        COALESCE(v.water_remaining_l, 0)                  AS "waterRemainingL",
        COALESCE(
          EXTRACT(EPOCH FROM (NOW() - GREATEST(cp.last_ping_at, cp.shift_started_at)))::int,
          0
        )                                                 AS "idleSeconds",
        cp.night_shift_certified                          AS "nightCertified"
      FROM cleaner_profiles cp
      LEFT JOIN vans v ON v.id = cp.van_id
      WHERE cp.is_on_shift = true
        AND cp.last_geo IS NOT NULL
        -- A stale ping means the phone is asleep or out of coverage.
        AND cp.last_ping_at > NOW() - INTERVAL '10 minutes'
        AND ST_DWithin(
              cp.last_geo,
              ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography,
              ${radiusM}::float8
            )
        AND (${requireNightCertified}::boolean = false OR cp.night_shift_certified = true)
        AND COALESCE(v.water_remaining_l, 0) >= ${minWaterL}::int
        AND (v.id IS NULL OR (v.is_active = true AND v.status <> 'MAINTENANCE'))
      ORDER BY "distanceM" ASC
      LIMIT ${limit}::int
    `;
  }

  /**
   * Bookings in a zone for a given night, ordered for route planning.
   * Used by the night auto-dispatcher.
   */
  async findNightJobsForZone(zoneId: string, windowStart: Date, windowEnd: Date) {
    return this.prisma.$queryRaw<
      Array<{
        id: string;
        reference: string;
        lat: number;
        lng: number;
        waterUsageL: number;
        durationMin: number;
        siteWaterAvailable: boolean | null;
      }>
    >`
      SELECT
        b.id,
        b.reference,
        b.snapshot_lat::float8   AS lat,
        b.snapshot_lng::float8   AS lng,
        sp.water_usage_l         AS "waterUsageL",
        sp.duration_min          AS "durationMin",
        b.site_water_available   AS "siteWaterAvailable"
      FROM bookings b
      JOIN service_packages sp ON sp.id = b.package_id
      WHERE b.zone_id = ${zoneId}::uuid
        AND b.window = 'NIGHT'
        AND b.status = 'SCHEDULED'
        AND b.night_route_id IS NULL
        AND b.scheduled_start >= ${windowStart}
        AND b.scheduled_start < ${windowEnd}
      ORDER BY b.snapshot_lat DESC, b.snapshot_lng ASC
    `;
  }

  async listActiveZones() {
    return this.prisma.zone.findMany({
      where: { isActive: true },
      select: {
        id: true,
        nameEn: true,
        nameAr: true,
        city: true,
        centroidLat: true,
        centroidLng: true,
        nightEnabled: true,
      },
      orderBy: { nameEn: 'asc' },
    });
  }

  /** Is a point inside any live coverage polygon? Used by the address picker. */
  async isServiceable(lat: number, lng: number): Promise<{ serviceable: boolean; zoneId: string | null }> {
    const zoneId = await this.resolveZoneForPoint(lat, lng);
    return { serviceable: zoneId !== null, zoneId };
  }

  /**
   * Create or replace a zone polygon from a GeoJSON ring.
   * Admin-only; validated by ST_IsValid so a self-intersecting polygon from a
   * hand-drawn map cannot poison every later containment check.
   */
  async upsertZoneBoundary(zoneId: string, ring: Array<[number, number]>): Promise<void> {
    const wkt = `POLYGON((${ring.map(([lng, lat]) => `${lng} ${lat}`).join(',')}))`;

    const [{ valid }] = await this.prisma.$queryRaw<Array<{ valid: boolean }>>`
      SELECT ST_IsValid(ST_GeomFromText(${wkt}, 4326)) AS valid
    `;
    if (!valid) {
      throw new Error('The drawn zone boundary is self-intersecting or otherwise invalid.');
    }

    await this.prisma.$executeRaw`
      UPDATE zones
      SET boundary    = ST_GeomFromText(${wkt}, 4326)::geography,
          centroid_lat = ST_Y(ST_Centroid(ST_GeomFromText(${wkt}, 4326)))::numeric,
          centroid_lng = ST_X(ST_Centroid(ST_GeomFromText(${wkt}, 4326)))::numeric,
          updated_at  = NOW()
      WHERE id = ${zoneId}::uuid
    `;

    // Invalidate the point cache — coverage just changed.
    const keys = await this.redis.client.keys('zone:pt:*');
    if (keys.length) await this.redis.client.del(...keys);
  }

  /** Straight-line distance helper for ETA smoothing on the client. */
  static haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const R = 6_371_000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  }
}
