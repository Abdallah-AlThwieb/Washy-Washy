import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { CurrentUser } from '../../common/decorators';

@ApiTags('promo')
@ApiBearerAuth('access-token')
@Controller({ path: 'promo', version: '1' })
export class PromoController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Validate a code before checkout so the customer sees the discount applied
   * in the cart rather than discovering it only on the payment screen.
   * The authoritative check still happens inside PricingService at checkout.
   */
  @Get('validate')
  @ApiOperation({ summary: 'Check whether a promo code is currently usable' })
  async validate(@CurrentUser('id') userId: string, @Query('code') code: string) {
    const promo = await this.prisma.promoCode.findUnique({
      where: { code: code?.toUpperCase() ?? '' },
      select: {
        id: true,
        code: true,
        discountType: true,
        discountValue: true,
        maxDiscountFils: true,
        minOrderFils: true,
        validUntil: true,
        windowLimit: true,
        isActive: true,
        validFrom: true,
        maxRedemptions: true,
        redemptionCount: true,
        maxPerUser: true,
      },
    });

    const now = new Date();
    if (
      !promo ||
      !promo.isActive ||
      promo.validFrom > now ||
      promo.validUntil < now ||
      (promo.maxRedemptions !== null && promo.redemptionCount >= promo.maxRedemptions)
    ) {
      return { valid: false, reason: 'This code is not valid.' };
    }

    const used = await this.prisma.booking.count({
      where: {
        customerId: userId,
        promoCodeId: promo.id,
        status: { notIn: ['DRAFT', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_OPS', 'EXPIRED'] },
      },
    });
    if (used >= promo.maxPerUser) {
      return { valid: false, reason: 'You have already used this code.' };
    }

    return {
      valid: true,
      code: promo.code,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      maxDiscountFils: promo.maxDiscountFils,
      minOrderFils: promo.minOrderFils,
      windowLimit: promo.windowLimit,
      validUntil: promo.validUntil,
    };
  }
}
