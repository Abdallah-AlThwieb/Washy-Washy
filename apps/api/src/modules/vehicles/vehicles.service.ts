import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { normalisePlate, plateRegion } from '../../common/utils/plate.util';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { SIZE_CLASSES, SizeClass } from '../../common/business-rules';
import { CreateVehicleDto, UpdateVehicleDto } from './dto/vehicle.dto';

/**
 * Vehicle profiles.
 *
 * The size class matters commercially — an SUV takes noticeably longer and
 * more water than a sedan, so it is priced differently. We infer it from the
 * model where we can, because asking a customer to self-classify their car
 * invites everyone to pick "sedan".
 */
@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    return this.prisma.vehicle.findMany({
      where: { ownerId: userId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async create(userId: string, dto: CreateVehicleDto) {
    const plateNumber = normalisePlate(dto.plateNumber);

    const clash = await this.prisma.vehicle.findFirst({
      where: { ownerId: userId, plateNumber, deletedAt: null },
      select: { id: true },
    });
    if (clash) {
      throw new BadRequestException({
        code: 'DUPLICATE_PLATE',
        message: 'You have already added this vehicle.',
      });
    }

    const isFirst = (await this.prisma.vehicle.count({ where: { ownerId: userId, deletedAt: null } })) === 0;

    const vehicle = await this.prisma.vehicle.create({
      data: {
        ownerId: userId,
        plateNumber,
        plateRegion: dto.plateRegion ?? plateRegion(plateNumber),
        make: dto.make.trim(),
        model: dto.model.trim(),
        year: dto.year,
        color: dto.color.trim(),
        sizeClass: dto.sizeClass ?? this.inferSizeClass(dto.make, dto.model),
        notes: dto.notes,
        isDefault: dto.isDefault ?? isFirst,
      },
    });

    if (vehicle.isDefault) await this.clearOtherDefaults(userId, vehicle.id);
    return vehicle;
  }

  async update(userId: string, id: string, dto: UpdateVehicleDto) {
    const existing = await this.prisma.vehicle.findFirst({
      where: { id, ownerId: userId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Vehicle not found');

    const vehicle = await this.prisma.vehicle.update({
      where: { id },
      data: {
        ...(dto.plateNumber ? { plateNumber: normalisePlate(dto.plateNumber) } : {}),
        ...(dto.make ? { make: dto.make.trim() } : {}),
        ...(dto.model ? { model: dto.model.trim() } : {}),
        ...(dto.year !== undefined ? { year: dto.year } : {}),
        ...(dto.color ? { color: dto.color.trim() } : {}),
        ...(dto.sizeClass ? { sizeClass: dto.sizeClass } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
      },
    });

    if (dto.isDefault) await this.clearOtherDefaults(userId, id);
    return vehicle;
  }

  async remove(userId: string, id: string) {
    const vehicle = await this.prisma.vehicle.findFirst({ where: { id, ownerId: userId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');

    const activeSubscription = await this.prisma.subscription.count({
      where: { vehicleId: id, status: { in: ['ACTIVE', 'PAUSED', 'PAST_DUE'] } },
    });
    if (activeSubscription > 0) {
      throw new BadRequestException({
        code: 'VEHICLE_SUBSCRIBED',
        message: 'Cancel the monthly plan on this vehicle first.',
      });
    }

    await this.prisma.vehicle.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }


  /**
   * Best-effort size classification.
   * Wrong guesses are cheap — the customer can correct it, and ops sees the
   * real vehicle in the proof photo before any dispute.
   */
  private inferSizeClass(make: string, model: string): SizeClass {
    const haystack = `${make} ${model}`.toLowerCase();

    const luxury = ['bentley', 'rolls', 'ferrari', 'lamborghini', 'maserati', 'porsche', 'maybach'];
    const vans = ['hiace', 'transit', 'sprinter', 'caravan', 'vito', 'starex', 'h-1'];
    const pickups = ['hilux', 'ranger', 'navara', 'l200', 'f-150', 'silverado', 'tacoma', 'd-max'];
    const suvs = [
      'prado', 'land cruiser', 'patrol', 'pajero', 'rav4', 'cr-v', 'tucson', 'santa fe',
      'sorento', 'sportage', 'x5', 'x3', 'q7', 'q5', 'gle', 'glc', 'explorer', 'tahoe',
      'cherokee', 'wrangler', 'touareg', 'kona', 'seltos', 'creta', 'juke', 'qashqai',
    ];

    if (luxury.some((k) => haystack.includes(k))) return 'LUXURY';
    if (vans.some((k) => haystack.includes(k))) return 'VAN';
    if (pickups.some((k) => haystack.includes(k))) return 'PICKUP';
    if (suvs.some((k) => haystack.includes(k))) return 'SUV';
    return 'SEDAN';
  }

  private async clearOtherDefaults(userId: string, keepId: string): Promise<void> {
    await this.prisma.vehicle.updateMany({
      where: { ownerId: userId, id: { not: keepId } },
      data: { isDefault: false },
    });
  }

  static readonly sizeClasses = SIZE_CLASSES;
}
