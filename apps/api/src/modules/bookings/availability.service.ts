import { Injectable, NotFoundException } from '@nestjs/common';
import { TimeWindow } from '@prisma/client';
import { addDays, format } from 'date-fns';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { ZonesService } from '../zones/zones.service';
import { isWindowBookable, resolveWindowUtc } from '../../common/utils/time.util';
import { ACTIVE_STATUSES } from './booking-state-machine';
import { AvailabilityQueryDto } from './dto/booking.dto';

export interface WindowAvailability {
  window: TimeWindow;
  startUtc: string;
  endUtc: string;
  available: boolean;
  remainingSlots: number | null;
  /** Machine-readable reason the slot is closed, for a precise UI message. */
  reason?: 'CUTOFF_PASSED' | 'FULL' | 'NIGHT_DISABLED_IN_ZONE';
}

export interface DayAvailability {
  serviceDate: string;
  dayOfWeek: number;
  windows: WindowAvailability[];
}

/**
 * Answers "when can you actually come?" for a specific pin.
 *
 * The customer app renders a week strip from this, so it has to be honest —
 * showing a slot that then fails at checkout is the worst outcome.
 */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: ZonesService,
  ) {}

  async forLocation(userId: string, dto: AvailabilityQueryDto): Promise<DayAvailability[]> {
    const location = await this.prisma.savedLocation.findFirst({
      where: { id: dto.locationId, userId, deletedAt: null },
      select: { id: true, lat: true, lng: true, zoneId: true },
    });
    if (!location) throw new NotFoundException('Location not found');

    const zoneId =
      location.zoneId ??
      (await this.zones.resolveZoneForPoint(Number(location.lat), Number(location.lng)));

    if (!zoneId) return [];

    const zone = await this.prisma.zone.findUnique({
      where: { id: zoneId },
      select: { nightEnabled: true, isActive: true },
    });
    if (!zone?.isActive) return [];

    const days = dto.days ?? 7;
    const from = new Date(dto.from);
    const allWindows: TimeWindow[] = [
      TimeWindow.MORNING,
      TimeWindow.AFTERNOON,
      TimeWindow.EVENING,
      TimeWindow.NIGHT,
    ];

    // Pull capacity config and existing load for the whole range in two queries
    // rather than one per cell — this endpoint is hit on every date-picker open.
    const capacities = await this.prisma.zoneCapacity.findMany({ where: { zoneId } });
    const capacityMap = new Map(
      capacities.map((c) => [`${c.dayOfWeek}:${c.window}`, c.maxJobs]),
    );

    const rangeStart = resolveWindowUtc(from, TimeWindow.NIGHT).startUtc;
    const rangeEnd = resolveWindowUtc(addDays(from, days), TimeWindow.EVENING).endUtc;

    const load = await this.prisma.booking.groupBy({
      by: ['scheduledStart', 'window'],
      where: {
        zoneId,
        status: { in: ACTIVE_STATUSES },
        scheduledStart: { gte: rangeStart, lte: rangeEnd },
      },
      _count: { _all: true },
    });
    const loadMap = new Map(
      load.map((l) => [`${l.scheduledStart.toISOString()}:${l.window}`, l._count._all]),
    );

    const now = new Date();
    const out: DayAvailability[] = [];

    for (let d = 0; d < days; d++) {
      const serviceDate = addDays(from, d);
      const windows: WindowAvailability[] = [];

      for (const window of allWindows) {
        const { startUtc, endUtc } = resolveWindowUtc(serviceDate, window);

        if (window === TimeWindow.NIGHT && !zone.nightEnabled) {
          windows.push({
            window,
            startUtc: startUtc.toISOString(),
            endUtc: endUtc.toISOString(),
            available: false,
            remainingSlots: 0,
            reason: 'NIGHT_DISABLED_IN_ZONE',
          });
          continue;
        }

        if (!isWindowBookable(startUtc, window, now)) {
          windows.push({
            window,
            startUtc: startUtc.toISOString(),
            endUtc: endUtc.toISOString(),
            available: false,
            remainingSlots: 0,
            reason: 'CUTOFF_PASSED',
          });
          continue;
        }

        const cap = capacityMap.get(`${startUtc.getUTCDay()}:${window}`) ?? null;
        const used = loadMap.get(`${startUtc.toISOString()}:${window}`) ?? 0;
        const remaining = cap === null ? null : Math.max(0, cap - used);

        windows.push({
          window,
          startUtc: startUtc.toISOString(),
          endUtc: endUtc.toISOString(),
          available: remaining === null || remaining > 0,
          remainingSlots: remaining,
          ...(remaining === 0 ? { reason: 'FULL' as const } : {}),
        });
      }

      out.push({
        serviceDate: format(serviceDate, 'yyyy-MM-dd'),
        dayOfWeek: serviceDate.getDay(),
        windows,
      });
    }

    return out;
  }
}
