/* eslint-disable no-console */
import { PrismaClient, SubscriptionTier, TimeWindow, VanCapability } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';

const prisma = new PrismaClient();

/**
 * Seed data for Washy Washy.
 *
 * Zone polygons are deliberately simple bounding boxes around real Amman
 * districts — good enough to develop and demo against. Replace them with
 * surveyed boundaries drawn in the admin dashboard before launch.
 *
 * Prices are in fils (1 JOD = 1000) and reflect realistic 2026 Amman rates for
 * a mobile wash: cheaper than a detailer, dearer than a petrol-station wash,
 * because the customer is buying the fact that they never move the car.
 */

interface ZoneSeed {
  nameEn: string;
  nameAr: string;
  lat: number;
  lng: number;
  /** Half-width of the bounding box in degrees (~0.01 ≈ 1.1 km). */
  halfBox: number;
  nightEnabled: boolean;
  priceMultiplierBps: number;
}

const ZONES: ZoneSeed[] = [
  { nameEn: 'Abdoun', nameAr: 'عبدون', lat: 31.9391, lng: 35.8797, halfBox: 0.014, nightEnabled: true, priceMultiplierBps: 11000 },
  { nameEn: 'Dabouq', nameAr: 'دابوق', lat: 31.9905, lng: 35.8085, halfBox: 0.018, nightEnabled: true, priceMultiplierBps: 11500 },
  { nameEn: 'Khalda', nameAr: 'خلدا', lat: 31.9857, lng: 35.8459, halfBox: 0.016, nightEnabled: true, priceMultiplierBps: 10000 },
  { nameEn: 'Sweifieh', nameAr: 'الصويفية', lat: 31.9490, lng: 35.8681, halfBox: 0.013, nightEnabled: true, priceMultiplierBps: 10000 },
  { nameEn: 'Deir Ghbar', nameAr: 'دير غبار', lat: 31.9470, lng: 35.8600, halfBox: 0.012, nightEnabled: true, priceMultiplierBps: 10500 },
  { nameEn: 'Um Uthaina', nameAr: 'أم أذينة', lat: 31.9635, lng: 35.8697, halfBox: 0.012, nightEnabled: true, priceMultiplierBps: 10000 },
  { nameEn: 'Shmeisani', nameAr: 'الشميساني', lat: 31.9704, lng: 35.9017, halfBox: 0.012, nightEnabled: true, priceMultiplierBps: 10000 },
  { nameEn: 'Abdali', nameAr: 'العبدلي', lat: 31.9600, lng: 35.9100, halfBox: 0.011, nightEnabled: true, priceMultiplierBps: 10000 },
  { nameEn: 'Jabal Amman', nameAr: 'جبل عمان', lat: 31.9500, lng: 35.9200, halfBox: 0.012, nightEnabled: false, priceMultiplierBps: 10000 },
  { nameEn: 'Tla Al Ali', nameAr: 'تلاع العلي', lat: 31.9800, lng: 35.8650, halfBox: 0.015, nightEnabled: true, priceMultiplierBps: 9500 },
  { nameEn: 'Marj Al Hamam', nameAr: 'مرج الحمام', lat: 31.8950, lng: 35.8300, halfBox: 0.020, nightEnabled: false, priceMultiplierBps: 11000 },
  { nameEn: 'Airport Road', nameAr: 'طريق المطار', lat: 31.8600, lng: 35.9200, halfBox: 0.025, nightEnabled: true, priceMultiplierBps: 11500 },
];

async function main(): Promise<void> {
  console.log('Seeding Washy Washy…');

  // ── Zones (PostGIS polygons via raw SQL) ─────────────────────────────────
  for (const zone of ZONES) {
    const { lat, lng, halfBox } = zone;
    const wkt = `POLYGON((${lng - halfBox} ${lat - halfBox},${lng + halfBox} ${lat - halfBox},${lng + halfBox} ${lat + halfBox},${lng - halfBox} ${lat + halfBox},${lng - halfBox} ${lat - halfBox}))`;

    const existing = await prisma.zone.findFirst({
      where: { city: 'Amman', nameEn: zone.nameEn },
      select: { id: true },
    });

    if (existing) {
      await prisma.$executeRawUnsafe(
        `UPDATE zones SET boundary = ST_GeomFromText($1, 4326)::geography, night_enabled = $2,
         price_multiplier_bps = $3, updated_at = NOW() WHERE id = $4::uuid`,
        wkt,
        zone.nightEnabled,
        zone.priceMultiplierBps,
        existing.id,
      );
      continue;
    }

    const id = randomUUID();
    await prisma.$executeRawUnsafe(
      `INSERT INTO zones
        (id, name_en, name_ar, city, boundary, centroid_lat, centroid_lng,
         is_active, night_enabled, price_multiplier_bps, night_min_jobs, created_at, updated_at)
       VALUES ($1::uuid, $2, $3, 'Amman', ST_GeomFromText($4, 4326)::geography,
               $5::numeric, $6::numeric, true, $7, $8, 3, NOW(), NOW())`,
      id,
      zone.nameEn,
      zone.nameAr,
      wkt,
      lat,
      lng,
      zone.nightEnabled,
      zone.priceMultiplierBps,
    );
  }
  console.log(`  ✓ ${ZONES.length} zones`);

  // ── Zone capacity: how many jobs each area can absorb per window ──────────
  const allZones = await prisma.zone.findMany({ select: { id: true, nightEnabled: true } });
  for (const zone of allZones) {
    for (let dow = 0; dow < 7; dow++) {
      for (const window of Object.values(TimeWindow)) {
        if (window === TimeWindow.NIGHT && !zone.nightEnabled) continue;
        await prisma.zoneCapacity.upsert({
          where: { zoneId_dayOfWeek_window: { zoneId: zone.id, dayOfWeek: dow, window } },
          create: {
            zoneId: zone.id,
            dayOfWeek: dow,
            window,
            // Night runs are batched, so a single van absorbs fewer stops than
            // a whole day shift can.
            maxJobs: window === TimeWindow.NIGHT ? 10 : 25,
          },
          update: {},
        });
      }
    }
  }
  console.log('  ✓ zone capacities');

  // ── Service packages ─────────────────────────────────────────────────────
  const packages = [
    {
      code: 'EXTERIOR_EXPRESS',
      nameEn: 'Express Exterior',
      nameAr: 'غسيل خارجي سريع',
      descriptionEn: 'Foam wash, rinse and hand dry. In and out in 20 minutes.',
      descriptionAr: 'غسيل بالرغوة وشطف وتجفيف يدوي خلال ٢٠ دقيقة.',
      basePriceFils: 5_000, // 5.000 JD
      durationMin: 20,
      waterUsageL: 14,
      includesInterior: false,
      includesTyreShine: false,
      includesWax: false,
      sortOrder: 1,
    },
    {
      code: 'EXTERIOR_FOAM',
      nameEn: 'Foam Wash',
      nameAr: 'غسيل بالرغوة',
      descriptionEn: 'Snow-foam pre-soak, two-bucket hand wash, wheels and hand dry.',
      descriptionAr: 'نقع بالرغوة، غسيل يدوي بدلوين، جنَط وتجفيف يدوي.',
      basePriceFils: 7_000,
      durationMin: 35,
      waterUsageL: 18,
      includesInterior: false,
      includesTyreShine: true,
      includesWax: false,
      sortOrder: 2,
    },
    {
      code: 'FULL_INTERIOR_EXTERIOR',
      nameEn: 'Full Wash — In & Out',
      nameAr: 'غسيل شامل داخلي وخارجي',
      descriptionEn: 'Foam exterior plus interior vacuum, dashboard and glass.',
      descriptionAr: 'غسيل خارجي بالرغوة مع شفط داخلي وتنظيف التابلوه والزجاج.',
      basePriceFils: 11_000,
      durationMin: 55,
      waterUsageL: 22,
      includesInterior: true,
      includesTyreShine: true,
      includesWax: false,
      sortOrder: 3,
    },
    {
      code: 'VIP_DETAIL',
      nameEn: 'VIP Detail',
      nameAr: 'عناية VIP',
      descriptionEn: 'Everything in the full wash, plus wax protection and tyre shine.',
      descriptionAr: 'كل ما في الغسيل الشامل مع طبقة شمع وملمّع إطارات.',
      basePriceFils: 17_000,
      durationMin: 80,
      waterUsageL: 26,
      includesInterior: true,
      includesTyreShine: true,
      includesWax: true,
      sortOrder: 4,
    },
  ];

  for (const pkg of packages) {
    const created = await prisma.servicePackage.upsert({
      where: { code: pkg.code },
      create: pkg,
      update: pkg,
    });

    // Size uplifts scale with the base — a VIP detail on a Land Cruiser is a
    // materially bigger job than the same package on a Corolla.
    const scale = pkg.basePriceFils / 7_000;
    const uplifts: Record<string, number> = {
      SEDAN: 0,
      SUV: Math.round(1_500 * scale),
      PICKUP: Math.round(2_000 * scale),
      VAN: Math.round(2_500 * scale),
      LUXURY: Math.round(3_000 * scale),
    };

    for (const [sizeClass, upliftFils] of Object.entries(uplifts)) {
      await prisma.servicePricing.upsert({
        where: { packageId_sizeClass: { packageId: created.id, sizeClass } },
        create: { packageId: created.id, sizeClass, upliftFils },
        update: { upliftFils },
      });
    }
  }
  console.log(`  ✓ ${packages.length} service packages with size pricing`);

  // ── Subscription plans ───────────────────────────────────────────────────
  const foamWash = await prisma.servicePackage.findUniqueOrThrow({ where: { code: 'EXTERIOR_FOAM' } });
  const vipDetail = await prisma.servicePackage.findUniqueOrThrow({ where: { code: 'VIP_DETAIL' } });

  const basic = await prisma.subscriptionPlan.upsert({
    where: { tier: SubscriptionTier.BASIC },
    create: {
      tier: SubscriptionTier.BASIC,
      nameEn: 'Basic — 4 Exterior Washes',
      nameAr: 'الأساسية — ٤ غسلات خارجية',
      // 4 × 7.000 = 28.000 standalone; 24.000 monthly is a ~15% saving, which
      // is enough to move people onto a plan without gutting the margin.
      monthlyPriceFils: 24_000,
      washesPerMonth: 4,
      freeReschedules: 2,
      maxPauseCycles: 1,
      nightIncluded: true,
      sortOrder: 1,
    },
    update: {},
  });

  const premium = await prisma.subscriptionPlan.upsert({
    where: { tier: SubscriptionTier.PREMIUM_VIP },
    create: {
      tier: SubscriptionTier.PREMIUM_VIP,
      nameEn: 'Premium VIP — 4 Full Washes + Wax',
      nameAr: 'بريميوم VIP — ٤ غسلات شاملة مع شمع',
      monthlyPriceFils: 58_000, // vs 68.000 standalone
      washesPerMonth: 4,
      freeReschedules: 4,
      maxPauseCycles: 2,
      nightIncluded: true,
      sortOrder: 2,
    },
    update: {},
  });

  await prisma.planPackage.upsert({
    where: { planId_packageId: { planId: basic.id, packageId: foamWash.id } },
    create: { planId: basic.id, packageId: foamWash.id },
    update: {},
  });
  await prisma.planPackage.upsert({
    where: { planId_packageId: { planId: premium.id, packageId: vipDetail.id } },
    create: { planId: premium.id, packageId: vipDetail.id },
    update: {},
  });
  console.log('  ✓ subscription plans');

  // ── Fleet ────────────────────────────────────────────────────────────────
  const abdoun = await prisma.zone.findFirstOrThrow({ where: { nameEn: 'Abdoun' } });
  const khalda = await prisma.zone.findFirstOrThrow({ where: { nameEn: 'Khalda' } });

  const vans = [
    { code: 'VAN-01', plateNumber: '41-11001', homeZoneId: abdoun.id, capability: VanCapability.SELF_CONTAINED },
    { code: 'VAN-02', plateNumber: '41-11002', homeZoneId: khalda.id, capability: VanCapability.SELF_CONTAINED },
    { code: 'VAN-03', plateNumber: '41-11003', homeZoneId: abdoun.id, capability: VanCapability.NEEDS_SITE_WATER },
  ];

  for (const van of vans) {
    await prisma.van.upsert({
      where: { code: van.code },
      create: {
        ...van,
        waterCapacityL: 400,
        waterRemainingL: 400,
        litresPerWash: 18,
        hasGenerator: true,
        hasNightLighting: true,
      },
      update: {},
    });
  }
  console.log(`  ✓ ${vans.length} vans`);

  // ── Consumables ──────────────────────────────────────────────────────────
  const items = [
    { sku: 'SHAMPOO-5L', nameEn: 'pH-neutral shampoo', nameAr: 'شامبو متعادل', unit: 'L', reorderAt: 4 },
    { sku: 'WAX-1L', nameEn: 'Spray wax', nameAr: 'شمع رذاذ', unit: 'L', reorderAt: 2 },
    { sku: 'TYRE-1L', nameEn: 'Tyre shine', nameAr: 'ملمّع إطارات', unit: 'L', reorderAt: 2 },
    { sku: 'MICROFIBRE', nameEn: 'Microfibre towel', nameAr: 'منشفة مايكروفايبر', unit: 'pcs', reorderAt: 20 },
    { sku: 'GLASS-1L', nameEn: 'Glass cleaner', nameAr: 'منظف زجاج', unit: 'L', reorderAt: 2 },
  ];
  for (const item of items) {
    await prisma.inventoryItem.upsert({ where: { sku: item.sku }, create: item, update: {} });
  }
  console.log(`  ✓ ${items.length} inventory items`);

  // ── Launch promos ────────────────────────────────────────────────────────
  const inNinetyDays = new Date(Date.now() + 90 * 86_400_000);

  await prisma.promoCode.upsert({
    where: { code: 'WASHY50' },
    create: {
      code: 'WASHY50',
      discountType: 'PERCENT',
      discountValue: 50,
      maxDiscountFils: 5_000,
      minOrderFils: 5_000,
      validFrom: new Date(),
      validUntil: inNinetyDays,
      maxPerUser: 1,
      firstOrderOnly: true,
      isActive: true,
    },
    update: {},
  });

  // Seeds demand for the night shift, which needs volume in a zone to be viable.
  await prisma.promoCode.upsert({
    where: { code: 'NIGHT25' },
    create: {
      code: 'NIGHT25',
      discountType: 'PERCENT',
      discountValue: 25,
      maxDiscountFils: 4_000,
      minOrderFils: 6_000,
      validFrom: new Date(),
      validUntil: inNinetyDays,
      maxPerUser: 3,
      windowLimit: TimeWindow.NIGHT,
      isActive: true,
    },
    update: {},
  });
  console.log('  ✓ promo codes');

  // ── Runtime-tunable settings ─────────────────────────────────────────────
  const settings = [
    { key: 'subscription.slot_freeze_hours', value: 6, description: 'Hours before a slot locks' },
    { key: 'dispatch.offer_ttl_seconds', value: 45, description: 'Seconds a cleaner has to accept' },
    { key: 'night.route_build_hour_local', value: 21, description: 'When night routes are planned' },
    { key: 'night.min_jobs_per_route', value: 3, description: 'Below this a night run is deferred' },
    { key: 'support.whatsapp', value: '+962790000000', description: 'Customer support number' },
  ];
  for (const setting of settings) {
    await prisma.appSetting.upsert({
      where: { key: setting.key },
      create: setting,
      update: { description: setting.description },
    });
  }
  console.log(`  ✓ ${settings.length} app settings`);

  // ── Staff & demo accounts (development only) ─────────────────────────────
  if (process.env.NODE_ENV !== 'production') {
    const password = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe!Washy2026';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    await prisma.user.upsert({
      where: { email: 'admin@washywashy.jo' },
      create: {
        phone: '+962790000001',
        email: 'admin@washywashy.jo',
        fullName: 'Washy Washy Admin',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        locale: 'en',
        passwordHash,
        phoneVerifiedAt: new Date(),
      },
      update: { passwordHash },
    });

    await prisma.user.upsert({
      where: { email: 'dispatch@washywashy.jo' },
      create: {
        phone: '+962790000002',
        email: 'dispatch@washywashy.jo',
        fullName: 'Night Dispatcher',
        role: 'DISPATCHER',
        status: 'ACTIVE',
        locale: 'en',
        passwordHash,
        phoneVerifiedAt: new Date(),
      },
      update: { passwordHash },
    });

    // Two cleaners, one of them night-certified.
    const cleaners = [
      { phone: '+962790000011', name: 'Omar Haddad', code: 'CL-001', night: true, vanCode: 'VAN-01' },
      { phone: '+962790000012', name: 'Yousef Nasser', code: 'CL-002', night: false, vanCode: 'VAN-02' },
    ];

    for (const cleaner of cleaners) {
      const user = await prisma.user.upsert({
        where: { phone: cleaner.phone },
        create: {
          phone: cleaner.phone,
          fullName: cleaner.name,
          role: 'CLEANER',
          status: 'ACTIVE',
          locale: 'ar',
          phoneVerifiedAt: new Date(),
        },
        update: {},
      });

      const van = await prisma.van.findUniqueOrThrow({ where: { code: cleaner.vanCode } });

      await prisma.cleanerProfile.upsert({
        where: { userId: user.id },
        create: {
          userId: user.id,
          employeeCode: cleaner.code,
          nightShiftCertified: cleaner.night,
          vanId: van.id,
        },
        update: { nightShiftCertified: cleaner.night, vanId: van.id },
      });
    }

    console.log('  ✓ staff and cleaner accounts');
    console.log(`\n  Admin login: admin@washywashy.jo / ${password}`);
    console.log('  Customer OTP: set OTP_DEV_BYPASS_CODE in .env to skip SMS\n');
  }

  console.log('Seed complete.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
