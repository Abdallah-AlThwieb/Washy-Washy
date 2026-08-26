import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TimeWindow } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  DEFAULT_SIZE_UPLIFT_FILS,
  INSTANT_SURCHARGE_BPS,
  MINIMUM_CHARGE_FILS,
  NIGHT_SURCHARGE_BPS,
  SizeClass,
  UTILITY_DISCOUNT_FILS,
  applyBps,
} from '../../common/business-rules';

export interface QuoteInput {
  packageId: string;
  sizeClass: string;
  window: TimeWindow;
  isInstant: boolean;
  zoneId?: string | null;
  siteWaterAvailable?: boolean | null;
  sitePowerAvailable?: boolean | null;
  promoCode?: string | null;
  userId: string;
}

export interface QuoteLine {
  key: string;
  labelEn: string;
  labelAr: string;
  amountFils: number;
}

export interface Quote {
  lines: QuoteLine[];
  basePriceFils: number;
  sizeUpliftFils: number;
  zoneSurchargeFils: number;
  nightSurchargeFils: number;
  instantSurchargeFils: number;
  utilityDiscountFils: number;
  promoDiscountFils: number;
  promoCodeId: string | null;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  currency: string;
  durationMin: number;
  waterUsageL: number;
}

/**
 * The single place a price is ever computed.
 *
 * Both the "show me a quote" endpoint and the actual checkout call this, so
 * the number the customer sees is provably the number they are charged —
 * checkout re-quotes server-side and ignores any client-supplied total.
 */
@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async quote(input: QuoteInput): Promise<Quote> {
    const pkg = await this.prisma.servicePackage.findFirst({
      where: { id: input.packageId, isActive: true },
      include: { pricing: true },
    });
    if (!pkg) {
      throw new BadRequestException({
        code: 'PACKAGE_UNAVAILABLE',
        message: 'This wash package is not available.',
      });
    }

    const lines: QuoteLine[] = [];

    // 1. Base price for a sedan.
    const basePriceFils = pkg.basePriceFils;
    lines.push({
      key: 'base',
      labelEn: pkg.nameEn,
      labelAr: pkg.nameAr,
      amountFils: basePriceFils,
    });

    // 2. Vehicle size uplift — an SUV genuinely takes longer and more water.
    const explicit = pkg.pricing.find((p) => p.sizeClass === input.sizeClass);
    const sizeUpliftFils =
      explicit?.upliftFils ?? DEFAULT_SIZE_UPLIFT_FILS[input.sizeClass as SizeClass] ?? 0;
    if (sizeUpliftFils > 0) {
      lines.push({
        key: 'size',
        labelEn: `${input.sizeClass} surcharge`,
        labelAr: 'رسوم حجم المركبة',
        amountFils: sizeUpliftFils,
      });
    }

    const afterSize = basePriceFils + sizeUpliftFils;

    // 3. Zone multiplier (set by ops for far-out or high-demand areas).
    let zoneSurchargeFils = 0;
    if (input.zoneId) {
      const zone = await this.prisma.zone.findUnique({
        where: { id: input.zoneId },
        select: { priceMultiplierBps: true, nameEn: true, nameAr: true, nightEnabled: true },
      });
      if (zone) {
        if (input.window === TimeWindow.NIGHT && !zone.nightEnabled) {
          throw new BadRequestException({
            code: 'NIGHT_NOT_AVAILABLE_IN_ZONE',
            message: 'Night service is not available in this area yet.',
          });
        }
        if (zone.priceMultiplierBps !== 10_000) {
          zoneSurchargeFils = applyBps(afterSize, zone.priceMultiplierBps - 10_000);
          if (zoneSurchargeFils !== 0) {
            lines.push({
              key: 'zone',
              labelEn: `${zone.nameEn} area adjustment`,
              labelAr: `تعديل منطقة ${zone.nameAr}`,
              amountFils: zoneSurchargeFils,
            });
          }
        }
      }
    }

    // 4. Night convenience surcharge — the USP costs money to staff.
    const nightSurchargeFils =
      input.window === TimeWindow.NIGHT ? applyBps(afterSize, NIGHT_SURCHARGE_BPS) : 0;
    if (nightSurchargeFils > 0) {
      lines.push({
        key: 'night',
        labelEn: 'Night shift (12 AM – 6 AM)',
        labelAr: 'وردية ليلية (١٢ ص – ٦ ص)',
        amountFils: nightSurchargeFils,
      });
    }

    // 5. Instant dispatch premium.
    const instantSurchargeFils = input.isInstant ? applyBps(afterSize, INSTANT_SURCHARGE_BPS) : 0;
    if (instantSurchargeFils > 0) {
      lines.push({
        key: 'instant',
        labelEn: 'Instant dispatch',
        labelAr: 'إرسال فوري',
        amountFils: instantSurchargeFils,
      });
    }

    // 6. Utility discount — the customer saving us water/power gets it back.
    let utilityDiscountFils = 0;
    if (input.siteWaterAvailable) utilityDiscountFils += UTILITY_DISCOUNT_FILS.WATER;
    if (input.sitePowerAvailable) utilityDiscountFils += UTILITY_DISCOUNT_FILS.POWER;
    if (utilityDiscountFils > 0) {
      lines.push({
        key: 'utility',
        labelEn: 'On-site water/power discount',
        labelAr: 'خصم توفر الماء/الكهرباء',
        amountFils: -utilityDiscountFils,
      });
    }

    const grossFils =
      afterSize + zoneSurchargeFils + nightSurchargeFils + instantSurchargeFils - utilityDiscountFils;

    // 7. Promo code.
    const { promoDiscountFils, promoCodeId } = await this.resolvePromo(
      input,
      grossFils,
      lines,
    );

    // 8. Floor: never dispatch a van below the minimum charge.
    const subtotalFils = Math.max(MINIMUM_CHARGE_FILS, grossFils - promoDiscountFils);

    // If the floor bit, the promo is capped rather than silently over-applied.
    const effectivePromoFils = Math.max(0, grossFils - subtotalFils);

    // 9. Jordan General Sales Tax.
    const taxBps = this.config.get<number>('TAX_BPS', 1600);
    const taxFils = applyBps(subtotalFils, taxBps);
    if (taxFils > 0) {
      lines.push({
        key: 'tax',
        labelEn: `GST (${(taxBps / 100).toFixed(0)}%)`,
        labelAr: `ضريبة المبيعات (${(taxBps / 100).toFixed(0)}٪)`,
        amountFils: taxFils,
      });
    }

    return {
      lines,
      basePriceFils,
      sizeUpliftFils,
      zoneSurchargeFils,
      nightSurchargeFils,
      instantSurchargeFils,
      utilityDiscountFils,
      promoDiscountFils: effectivePromoFils,
      promoCodeId,
      subtotalFils,
      taxFils,
      totalFils: subtotalFils + taxFils,
      currency: this.config.get<string>('DEFAULT_CURRENCY', 'JOD'),
      durationMin: pkg.durationMin,
      waterUsageL: input.siteWaterAvailable ? Math.round(pkg.waterUsageL * 0.4) : pkg.waterUsageL,
    };
  }

  private async resolvePromo(
    input: QuoteInput,
    grossFils: number,
    lines: QuoteLine[],
  ): Promise<{ promoDiscountFils: number; promoCodeId: string | null }> {
    if (!input.promoCode) return { promoDiscountFils: 0, promoCodeId: null };

    const promo = await this.prisma.promoCode.findUnique({
      where: { code: input.promoCode.toUpperCase() },
    });

    const now = new Date();
    if (
      !promo ||
      !promo.isActive ||
      promo.validFrom > now ||
      promo.validUntil < now ||
      (promo.maxRedemptions !== null && promo.redemptionCount >= promo.maxRedemptions)
    ) {
      throw new BadRequestException({
        code: 'PROMO_INVALID',
        message: 'This promo code is not valid.',
      });
    }

    if (promo.windowLimit && promo.windowLimit !== input.window) {
      throw new BadRequestException({
        code: 'PROMO_WRONG_WINDOW',
        message: `This code only applies to ${promo.windowLimit.toLowerCase()} bookings.`,
      });
    }

    if (grossFils < promo.minOrderFils) {
      throw new BadRequestException({
        code: 'PROMO_MIN_ORDER',
        message: `This code needs a minimum order of ${(promo.minOrderFils / 1000).toFixed(3)} JD.`,
      });
    }

    // Per-user redemption cap.
    const usedByUser = await this.prisma.booking.count({
      where: {
        customerId: input.userId,
        promoCodeId: promo.id,
        status: { notIn: ['DRAFT', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_OPS', 'EXPIRED'] },
      },
    });
    if (usedByUser >= promo.maxPerUser) {
      throw new BadRequestException({
        code: 'PROMO_ALREADY_USED',
        message: 'You have already used this code.',
      });
    }

    if (promo.firstOrderOnly) {
      const priorOrders = await this.prisma.booking.count({
        where: { customerId: input.userId, status: 'COMPLETED' },
      });
      if (priorOrders > 0) {
        throw new BadRequestException({
          code: 'PROMO_FIRST_ORDER_ONLY',
          message: 'This code is for first orders only.',
        });
      }
    }

    let discount =
      promo.discountType === 'PERCENT'
        ? applyBps(grossFils, promo.discountValue * 100)
        : promo.discountValue;

    if (promo.maxDiscountFils !== null) discount = Math.min(discount, promo.maxDiscountFils);
    discount = Math.min(discount, grossFils);

    lines.push({
      key: 'promo',
      labelEn: `Promo ${promo.code}`,
      labelAr: `كوبون ${promo.code}`,
      amountFils: -discount,
    });

    return { promoDiscountFils: discount, promoCodeId: promo.id };
  }
}
