import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DEFAULT_SIZE_UPLIFT_FILS, SizeClass } from '../../common/business-rules';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The wash menu.
   *
   * Prices are returned per size class so the app can show "from 6.000 JD"
   * and then the exact figure once a vehicle is selected — no surprises at
   * checkout, which is where trust in a price is won or lost.
   */
  async listPackages(sizeClass?: string) {
    const packages = await this.prisma.servicePackage.findMany({
      where: { isActive: true },
      include: { pricing: true },
      orderBy: { sortOrder: 'asc' },
    });

    return packages.map((pkg) => {
      const upliftFor = (size: string) =>
        pkg.pricing.find((p) => p.sizeClass === size)?.upliftFils ??
        DEFAULT_SIZE_UPLIFT_FILS[size as SizeClass] ??
        0;

      return {
        id: pkg.id,
        code: pkg.code,
        nameEn: pkg.nameEn,
        nameAr: pkg.nameAr,
        descriptionEn: pkg.descriptionEn,
        descriptionAr: pkg.descriptionAr,
        durationMin: pkg.durationMin,
        iconKey: pkg.iconKey,
        includes: {
          interior: pkg.includesInterior,
          tyreShine: pkg.includesTyreShine,
          wax: pkg.includesWax,
        },
        fromPriceFils: pkg.basePriceFils,
        priceFils: sizeClass ? pkg.basePriceFils + upliftFor(sizeClass) : undefined,
        pricingBySize: Object.fromEntries(
          Object.keys(DEFAULT_SIZE_UPLIFT_FILS).map((size) => [
            size,
            pkg.basePriceFils + upliftFor(size),
          ]),
        ),
      };
    });
  }
}
