import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { ZonesService } from '../zones/zones.service';
import { decryptField, encryptField } from '../../common/utils/crypto.util';
import { CreateLocationDto, UpdateLocationDto } from './dto/location.dto';

/**
 * Saved wash locations.
 *
 * The parking detail is the operationally critical part. A GPS pin gets a
 * cleaner to the building; the floor and spot number get them to the car.
 * In an Amman tower with three basement levels those are completely different
 * problems, which is why the spot number is mandatory rather than a nicety.
 *
 * Access notes (gate codes, guard instructions) are encrypted at rest and only
 * decrypted for the cleaner actually assigned to a job at that address.
 */
@Injectable()
export class LocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: ZonesService,
    private readonly config: ConfigService,
  ) {}

  async list(userId: string) {
    const rows = await this.prisma.savedLocation.findMany({
      where: { userId, deletedAt: null },
      include: { zone: { select: { nameEn: true, nameAr: true, nightEnabled: true } } },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    // Access notes are never returned to the customer list view — they are
    // written once and read only by the assigned cleaner.
    return rows.map(({ accessNotesEnc, ...rest }) => ({
      ...rest,
      hasAccessNotes: Boolean(accessNotesEnc),
    }));
  }

  async create(userId: string, dto: CreateLocationDto) {
    const zoneId = await this.zones.resolveZoneForPoint(dto.lat, dto.lng);
    if (!zoneId) {
      throw new BadRequestException({
        code: 'OUT_OF_SERVICE_AREA',
        message: 'We do not cover this area yet. We will let you know when we do.',
      });
    }

    const isFirst = (await this.prisma.savedLocation.count({ where: { userId, deletedAt: null } })) === 0;

    const location = await this.prisma.savedLocation.create({
      data: {
        userId,
        label: dto.label,
        lat: dto.lat,
        lng: dto.lng,
        addressLine: dto.addressLine,
        buildingName: dto.buildingName,
        parkingFloor: dto.parkingFloor,
        parkingSpot: dto.parkingSpot,
        accessNotesEnc: dto.accessNotes ? this.encrypt(dto.accessNotes) : null,
        hasWaterOutlet: dto.hasWaterOutlet,
        hasPowerOutlet: dto.hasPowerOutlet,
        isCovered: dto.isCovered ?? false,
        zoneId,
        isDefault: dto.isDefault ?? isFirst,
      },
    });

    // Keep the PostGIS point in step so zone and proximity queries work.
    await this.zones.syncLocationGeo(location.id, dto.lat, dto.lng);

    if (location.isDefault) await this.clearOtherDefaults(userId, location.id);

    const { accessNotesEnc, ...safe } = location;
    return { ...safe, hasAccessNotes: Boolean(accessNotesEnc) };
  }

  async update(userId: string, id: string, dto: UpdateLocationDto) {
    const existing = await this.prisma.savedLocation.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Location not found');

    let zoneId = existing.zoneId;
    if (dto.lat !== undefined && dto.lng !== undefined) {
      zoneId = await this.zones.resolveZoneForPoint(dto.lat, dto.lng);
      if (!zoneId) {
        throw new BadRequestException({
          code: 'OUT_OF_SERVICE_AREA',
          message: 'We do not cover that area yet.',
        });
      }
    }

    const updated = await this.prisma.savedLocation.update({
      where: { id },
      data: {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.lat !== undefined ? { lat: dto.lat } : {}),
        ...(dto.lng !== undefined ? { lng: dto.lng } : {}),
        ...(dto.addressLine !== undefined ? { addressLine: dto.addressLine } : {}),
        ...(dto.buildingName !== undefined ? { buildingName: dto.buildingName } : {}),
        ...(dto.parkingFloor !== undefined ? { parkingFloor: dto.parkingFloor } : {}),
        ...(dto.parkingSpot !== undefined ? { parkingSpot: dto.parkingSpot } : {}),
        ...(dto.accessNotes !== undefined
          ? { accessNotesEnc: dto.accessNotes ? this.encrypt(dto.accessNotes) : null }
          : {}),
        ...(dto.hasWaterOutlet !== undefined ? { hasWaterOutlet: dto.hasWaterOutlet } : {}),
        ...(dto.hasPowerOutlet !== undefined ? { hasPowerOutlet: dto.hasPowerOutlet } : {}),
        ...(dto.isCovered !== undefined ? { isCovered: dto.isCovered } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        zoneId,
      },
    });

    if (dto.lat !== undefined && dto.lng !== undefined) {
      await this.zones.syncLocationGeo(id, dto.lat, dto.lng);
    }
    if (dto.isDefault) await this.clearOtherDefaults(userId, id);

    const { accessNotesEnc, ...safe } = updated;
    return { ...safe, hasAccessNotes: Boolean(accessNotesEnc) };
  }

  /**
   * Soft delete. A location referenced by a past booking cannot be removed
   * outright — the booking history would lose its address.
   */
  async remove(userId: string, id: string) {
    const location = await this.prisma.savedLocation.findFirst({ where: { id, userId } });
    if (!location) throw new NotFoundException('Location not found');

    const upcoming = await this.prisma.booking.count({
      where: {
        locationId: id,
        status: { in: ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS'] },
      },
    });
    if (upcoming > 0) {
      throw new BadRequestException({
        code: 'LOCATION_IN_USE',
        message: `This address has ${upcoming} upcoming booking(s).`,
      });
    }

    await this.prisma.savedLocation.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  /**
   * Release the decrypted access notes to the cleaner working this booking.
   * Scoped to an assignment so a cleaner cannot browse gate codes at will.
   */
  async accessNotesForCleaner(cleanerUserId: string, bookingId: string): Promise<string | null> {
    const booking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        cleaner: { userId: cleanerUserId },
        status: { in: ['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'AWAITING_PROOF'] },
      },
      select: { location: { select: { accessNotesEnc: true } } },
    });

    if (!booking?.location.accessNotesEnc) return null;
    return decryptField(
      booking.location.accessNotesEnc,
      this.config.getOrThrow<string>('FIELD_ENCRYPTION_KEY'),
    );
  }

  private encrypt(value: string): string {
    return encryptField(value.slice(0, 500), this.config.getOrThrow<string>('FIELD_ENCRYPTION_KEY'));
  }

  private async clearOtherDefaults(userId: string, keepId: string): Promise<void> {
    await this.prisma.savedLocation.updateMany({
      where: { userId, id: { not: keepId } },
      data: { isDefault: false },
    });
  }
}
