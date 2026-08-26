import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RedisService } from '../../infra/redis/redis.service';
import { ZonesService } from '../zones/zones.service';

export interface Stop {
  id: string;
  lat: number;
  lng: number;
}

export interface OptimisedRoute {
  order: string[];
  legEtaMinutes: number[];
  totalDistanceM: number;
  totalDurationMin: number;
  polyline: string | null;
  source: 'google' | 'local';
}

/**
 * Stop ordering for night runs.
 *
 * Prefers the Google Routes API (real road distances, live-ish traffic) and
 * falls back to a local nearest-neighbour + 2-opt solve. The fallback matters:
 * a Maps outage or a blown quota at 21:00 must not stop the night shift, and
 * empty 2 AM Amman roads make straight-line distance a decent proxy anyway.
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  async optimiseStopOrder(origin: { lat: number; lng: number }, stops: Stop[]): Promise<OptimisedRoute> {
    if (stops.length === 0) {
      return { order: [], legEtaMinutes: [], totalDistanceM: 0, totalDurationMin: 0, polyline: null, source: 'local' };
    }
    if (stops.length === 1) {
      const d = ZonesService.haversineMeters(origin, stops[0]);
      return {
        order: [stops[0].id],
        legEtaMinutes: [this.minutesFor(d)],
        totalDistanceM: d,
        totalDurationMin: this.minutesFor(d),
        polyline: null,
        source: 'local',
      };
    }

    const apiKey = this.config.get<string>('GOOGLE_MAPS_SERVER_KEY');
    if (apiKey) {
      try {
        return await this.optimiseWithGoogle(origin, stops, apiKey);
      } catch (err) {
        this.logger.warn(
          `Routes API optimisation failed (${(err as Error).message}) — using the local solver`,
        );
      }
    }
    return this.optimiseLocally(origin, stops);
  }

  // ──────────────────────────── Google Routes ───────────────────────────────

  private async optimiseWithGoogle(
    origin: { lat: number; lng: number },
    stops: Stop[],
    apiKey: string,
  ): Promise<OptimisedRoute> {
    // Routes API caps intermediate waypoint optimisation; our night routes are
    // capped at 10 stops so we stay comfortably inside it.
    const body = {
      origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
      destination: {
        location: {
          latLng: { latitude: stops[stops.length - 1].lat, longitude: stops[stops.length - 1].lng },
        },
      },
      intermediates: stops.slice(0, -1).map((s) => ({
        location: { latLng: { latitude: s.lat, longitude: s.lng } },
      })),
      travelMode: 'DRIVE',
      optimizeWaypointOrder: true,
      routingPreference: 'TRAFFIC_AWARE',
      languageCode: 'en',
      units: 'METRIC',
    };

    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.optimizedIntermediateWaypointIndex,routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.duration,routes.legs.distanceMeters',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) throw new Error(`Routes API ${res.status}`);

    const data = (await res.json()) as any;
    const route = data.routes?.[0];
    if (!route) throw new Error('Routes API returned no route');

    // The API returns indices into `intermediates`; the final stop is fixed.
    const optimisedIdx: number[] = route.optimizedIntermediateWaypointIndex ?? [];
    const order = [...optimisedIdx.map((i: number) => stops[i].id), stops[stops.length - 1].id];

    const legEtaMinutes: number[] = (route.legs ?? []).map((leg: any) =>
      Math.round(Number(String(leg.duration ?? '0s').replace('s', '')) / 60),
    );

    return {
      order,
      legEtaMinutes,
      totalDistanceM: route.distanceMeters ?? 0,
      totalDurationMin: Math.round(Number(String(route.duration ?? '0s').replace('s', '')) / 60),
      polyline: route.polyline?.encodedPolyline ?? null,
      source: 'google',
    };
  }

  // ───────────────────────────── Local solver ───────────────────────────────

  /**
   * Nearest-neighbour construction followed by 2-opt improvement.
   *
   * For n <= 10 this reliably lands within a few percent of optimal and runs
   * in well under a millisecond, which is the right trade for a fallback.
   */
  private optimiseLocally(origin: { lat: number; lng: number }, stops: Stop[]): OptimisedRoute {
    const remaining = [...stops];
    const tour: Stop[] = [];
    let cursor = origin;

    while (remaining.length) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < remaining.length; i++) {
        const d = ZonesService.haversineMeters(cursor, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const [next] = remaining.splice(bestIdx, 1);
      tour.push(next);
      cursor = next;
    }

    this.twoOpt(origin, tour);

    const legDistances: number[] = [];
    let prev = origin;
    for (const stop of tour) {
      legDistances.push(ZonesService.haversineMeters(prev, stop));
      prev = stop;
    }

    const totalDistanceM = legDistances.reduce((a, b) => a + b, 0);
    return {
      order: tour.map((s) => s.id),
      legEtaMinutes: legDistances.map((d) => this.minutesFor(d)),
      totalDistanceM,
      totalDurationMin: this.minutesFor(totalDistanceM),
      polyline: null,
      source: 'local',
    };
  }

  /** In-place 2-opt: repeatedly reverse a segment while it shortens the tour. */
  private twoOpt(origin: { lat: number; lng: number }, tour: Stop[]): void {
    const dist = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
      ZonesService.haversineMeters(a, b);

    let improved = true;
    let guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 0; i < tour.length - 1; i++) {
        for (let j = i + 1; j < tour.length; j++) {
          const a = i === 0 ? origin : tour[i - 1];
          const b = tour[i];
          const c = tour[j];
          const d = tour[j + 1];

          const before = dist(a, b) + (d ? dist(c, d) : 0);
          const after = dist(a, c) + (d ? dist(b, d) : 0);

          if (after + 1 < before) {
            // +1m guard stops float noise from looping forever.
            tour.splice(i, j - i + 1, ...tour.slice(i, j + 1).reverse());
            improved = true;
          }
        }
      }
    }
  }

  /**
   * Distance → minutes. 40 km/h is a realistic Amman average at night
   * (empty roads, but hills, speed bumps and gated compounds).
   */
  private minutesFor(metres: number): number {
    return Math.max(1, Math.round((metres / 1000 / 40) * 60));
  }

  /**
   * Live ETA from the cleaner's current position to the customer, cached for
   * 30s so a customer refreshing the tracking screen cannot burn Maps quota.
   */
  async liveEtaMinutes(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ): Promise<number> {
    const key = `eta:${from.lat.toFixed(3)},${from.lng.toFixed(3)}:${to.lat.toFixed(3)},${to.lng.toFixed(3)}`;
    const cached = await this.redis.client.get(key);
    if (cached) return Number(cached);

    const eta = this.minutesFor(ZonesService.haversineMeters(from, to));
    await this.redis.client.setex(key, 30, String(eta));
    return eta;
  }
}
