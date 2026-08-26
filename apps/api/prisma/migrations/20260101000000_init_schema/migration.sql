-- ============================================================================
-- Washy Washy — baseline schema
--
-- Generated from prisma/schema.prisma. Runs after 00000000000000_init_postgis
-- (which installs the extensions and the geo-sync trigger functions) and before
-- 99999999999999_spatial_indexes (which attaches the triggers, the GiST /
-- partial / trigram indexes, and the CHECK constraints Prisma cannot express).
--
-- Every column is snake_case via @map. The raw PostGIS SQL in ZonesService and
-- the analytics queries in AdminService are written against these names.
-- ============================================================================

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'CLEANER', 'DISPATCHER', 'ADMIN', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "Locale" AS ENUM ('ar', 'en');

-- CreateEnum
CREATE TYPE "TimeWindow" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING', 'NIGHT');

-- CreateEnum
CREATE TYPE "BookingKind" AS ENUM ('ONE_TIME', 'SUBSCRIPTION_OCCURRENCE');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('DRAFT', 'PENDING_PAYMENT', 'SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'AWAITING_PROOF', 'COMPLETED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_OPS', 'FAILED_UNREACHABLE', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CancellationActor" AS ENUM ('CUSTOMER', 'OPS', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SubscriptionTier" AS ENUM ('BASIC', 'PREMIUM_VIP');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('PENDING_PAYMENT', 'ACTIVE', 'PAUSED', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SlotStatus" AS ENUM ('PLANNED', 'LOCKED', 'BOOKED', 'SKIPPED', 'CONSUMED', 'FORFEITED');

-- CreateEnum
CREATE TYPE "VanStatus" AS ENUM ('OFFLINE', 'IDLE', 'ON_ROUTE', 'WASHING', 'RESTOCKING', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "VanCapability" AS ENUM ('SELF_CONTAINED', 'NEEDS_SITE_WATER', 'NEEDS_SITE_POWER');

-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('HYPERPAY', 'EFAWATEERCOM', 'ZAIN_CASH', 'ORANGE_MONEY', 'CLIQ', 'WALLET', 'CASH', 'STRIPE_SANDBOX');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('INITIATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CHARGEBACK', 'VOIDED');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "LedgerReason" AS ENUM ('TOPUP', 'BOOKING_PAYMENT', 'BOOKING_REFUND', 'SUBSCRIPTION_CHARGE', 'PROMO_CREDIT', 'GOODWILL_CREDIT', 'CANCELLATION_FEE', 'PAYOUT_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "ProofKind" AS ENUM ('BEFORE', 'AFTER', 'PARKED_CAR', 'DAMAGE_NOTE', 'AREA_DRIED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('PUSH', 'SMS', 'WHATSAPP', 'EMAIL', 'IN_APP');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "phone_verified_at" TIMESTAMP(3),
    "email" VARCHAR(160),
    "full_name" VARCHAR(120),
    "role" "UserRole" NOT NULL DEFAULT 'CUSTOMER',
    "status" "UserStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "locale" "Locale" NOT NULL DEFAULT 'ar',
    "avatar_key" VARCHAR(255),
    "password_hash" VARCHAR(255),
    "totp_secret_enc" VARCHAR(255),
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "referral_code" VARCHAR(12),
    "referred_by_id" UUID,
    "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "refresh_token_hash" VARCHAR(64) NOT NULL,
    "family_id" UUID NOT NULL,
    "device_id" VARCHAR(128),
    "user_agent" VARCHAR(255),
    "ip_hash" VARCHAR(64),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "purpose" VARCHAR(32) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "consumed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ip_hash" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "fcm_token" VARCHAR(255) NOT NULL,
    "platform" VARCHAR(16) NOT NULL,
    "app_version" VARCHAR(20),
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "plate_number" VARCHAR(20) NOT NULL,
    "plate_region" VARCHAR(8),
    "make" VARCHAR(40) NOT NULL,
    "model" VARCHAR(40) NOT NULL,
    "year" INTEGER,
    "color" VARCHAR(24) NOT NULL,
    "size_class" VARCHAR(16) NOT NULL DEFAULT 'SEDAN',
    "photo_key" VARCHAR(255),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "notes" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_locations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "label" VARCHAR(60) NOT NULL,
    "lat" DECIMAL(10,7) NOT NULL,
    "lng" DECIMAL(10,7) NOT NULL,
    "geo" geography(Point, 4326),
    "address_line" VARCHAR(255),
    "building_name" VARCHAR(80),
    "parking_floor" VARCHAR(24),
    "parking_spot" VARCHAR(24),
    "access_notes_enc" TEXT,
    "has_water_outlet" BOOLEAN,
    "has_power_outlet" BOOLEAN,
    "is_covered" BOOLEAN NOT NULL DEFAULT false,
    "zone_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "saved_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zones" (
    "id" UUID NOT NULL,
    "name_en" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "city" VARCHAR(60) NOT NULL DEFAULT 'Amman',
    "boundary" geography(Polygon, 4326) NOT NULL,
    "centroid_lat" DECIMAL(10,7) NOT NULL,
    "centroid_lng" DECIMAL(10,7) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "night_enabled" BOOLEAN NOT NULL DEFAULT true,
    "price_multiplier_bps" INTEGER NOT NULL DEFAULT 10000,
    "night_min_jobs" INTEGER NOT NULL DEFAULT 3,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zone_capacities" (
    "id" UUID NOT NULL,
    "zone_id" UUID NOT NULL,
    "day_of_week" SMALLINT NOT NULL,
    "time_window" "TimeWindow" NOT NULL,
    "max_jobs" INTEGER NOT NULL DEFAULT 20,

    CONSTRAINT "zone_capacities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vans" (
    "id" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "plate_number" VARCHAR(20) NOT NULL,
    "capability" "VanCapability" NOT NULL DEFAULT 'SELF_CONTAINED',
    "status" "VanStatus" NOT NULL DEFAULT 'OFFLINE',
    "water_capacity_l" INTEGER NOT NULL DEFAULT 400,
    "water_remaining_l" INTEGER NOT NULL DEFAULT 400,
    "litres_per_wash" INTEGER NOT NULL DEFAULT 18,
    "has_generator" BOOLEAN NOT NULL DEFAULT true,
    "has_night_lighting" BOOLEAN NOT NULL DEFAULT true,
    "home_zone_id" UUID,
    "last_lat" DECIMAL(10,7),
    "last_lng" DECIMAL(10,7),
    "last_geo" geography(Point, 4326),
    "last_ping_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cleaner_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "employee_code" VARCHAR(16) NOT NULL,
    "national_id" VARCHAR(64),
    "license_expiry" TIMESTAMP(3),
    "night_shift_certified" BOOLEAN NOT NULL DEFAULT false,
    "van_id" UUID,
    "is_on_shift" BOOLEAN NOT NULL DEFAULT false,
    "shift_started_at" TIMESTAMP(3),
    "last_lat" DECIMAL(10,7),
    "last_lng" DECIMAL(10,7),
    "last_geo" geography(Point, 4326),
    "last_ping_at" TIMESTAMP(3),
    "rating_avg" DECIMAL(3,2) NOT NULL DEFAULT 5.0,
    "rating_count" INTEGER NOT NULL DEFAULT 0,
    "completed_jobs" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cleaner_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "sku" VARCHAR(32) NOT NULL,
    "name_en" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "unit" VARCHAR(16) NOT NULL,
    "reorder_at" INTEGER NOT NULL DEFAULT 5,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "van_inventory" (
    "id" UUID NOT NULL,
    "van_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "van_inventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_packages" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name_en" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "description_en" VARCHAR(400),
    "description_ar" VARCHAR(400),
    "base_price_fils" INTEGER NOT NULL,
    "duration_min" INTEGER NOT NULL DEFAULT 35,
    "water_usage_l" INTEGER NOT NULL DEFAULT 18,
    "includes_interior" BOOLEAN NOT NULL DEFAULT false,
    "includes_tyre_shine" BOOLEAN NOT NULL DEFAULT false,
    "includes_wax" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "icon_key" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_pricing" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "size_class" VARCHAR(16) NOT NULL,
    "uplift_fils" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "service_pricing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL,
    "tier" "SubscriptionTier" NOT NULL,
    "name_en" VARCHAR(80) NOT NULL,
    "name_ar" VARCHAR(80) NOT NULL,
    "monthly_price_fils" INTEGER NOT NULL,
    "washes_per_month" INTEGER NOT NULL DEFAULT 4,
    "free_reschedules" INTEGER NOT NULL DEFAULT 2,
    "max_pause_cycles" INTEGER NOT NULL DEFAULT 1,
    "night_included" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_packages" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,

    CONSTRAINT "plan_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "preferred_dow" SMALLINT NOT NULL,
    "preferred_window" "TimeWindow" NOT NULL DEFAULT 'NIGHT',
    "current_period_start" TIMESTAMP(3) NOT NULL,
    "current_period_end" TIMESTAMP(3) NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMP(3),
    "cancellation_reason" VARCHAR(255),
    "paused_at" TIMESTAMP(3),
    "pause_resumes_at" TIMESTAMP(3),
    "pause_cycles_used" INTEGER NOT NULL DEFAULT 0,
    "reschedules_used_this_cycle" INTEGER NOT NULL DEFAULT 0,
    "washes_used_this_cycle" INTEGER NOT NULL DEFAULT 0,
    "payment_provider" "PaymentProvider",
    "provider_customer_ref" VARCHAR(120),
    "provider_token_ref" VARCHAR(120),
    "card_last4" VARCHAR(4),
    "card_brand" VARCHAR(20),
    "price_fils_locked" INTEGER NOT NULL,
    "failed_charge_count" INTEGER NOT NULL DEFAULT 0,
    "next_billing_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_slots" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "scheduled_for" TIMESTAMP(3) NOT NULL,
    "time_window" "TimeWindow" NOT NULL,
    "status" "SlotStatus" NOT NULL DEFAULT 'PLANNED',
    "override_location_id" UUID,
    "cycle_index" INTEGER NOT NULL,
    "locked_at" TIMESTAMP(3),
    "booking_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "reference" VARCHAR(16) NOT NULL,
    "customer_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "zone_id" UUID,
    "kind" "BookingKind" NOT NULL DEFAULT 'ONE_TIME',
    "subscription_id" UUID,
    "status" "BookingStatus" NOT NULL DEFAULT 'DRAFT',
    "time_window" "TimeWindow" NOT NULL,
    "is_instant" BOOLEAN NOT NULL DEFAULT false,
    "scheduled_start" TIMESTAMP(3) NOT NULL,
    "scheduled_end" TIMESTAMP(3) NOT NULL,
    "site_water_available" BOOLEAN,
    "site_power_available" BOOLEAN,
    "utility_discount_fils" INTEGER NOT NULL DEFAULT 0,
    "snapshot_plate" VARCHAR(20) NOT NULL,
    "snapshot_car_label" VARCHAR(120) NOT NULL,
    "snapshot_parking_floor" VARCHAR(24),
    "snapshot_parking_spot" VARCHAR(24),
    "snapshot_lat" DECIMAL(10,7) NOT NULL,
    "snapshot_lng" DECIMAL(10,7) NOT NULL,
    "base_price_fils" INTEGER NOT NULL,
    "size_uplift_fils" INTEGER NOT NULL DEFAULT 0,
    "zone_surcharge_fils" INTEGER NOT NULL DEFAULT 0,
    "night_surcharge_fils" INTEGER NOT NULL DEFAULT 0,
    "discount_fils" INTEGER NOT NULL DEFAULT 0,
    "promo_code_id" UUID,
    "tax_fils" INTEGER NOT NULL DEFAULT 0,
    "total_fils" INTEGER NOT NULL,
    "cancellation_fee_fils" INTEGER NOT NULL DEFAULT 0,
    "cleaner_id" UUID,
    "van_id" UUID,
    "night_route_id" UUID,
    "route_sequence" INTEGER,
    "assigned_at" TIMESTAMP(3),
    "en_route_at" TIMESTAMP(3),
    "arrived_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "eta_minutes" INTEGER,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" "CancellationActor",
    "cancel_reason" VARCHAR(255),
    "failure_reason" VARCHAR(255),
    "customer_note" VARCHAR(500),
    "cleaner_note" VARCHAR(500),
    "area_left_dry" BOOLEAN NOT NULL DEFAULT false,
    "tracking_token" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_proofs" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "kind" "ProofKind" NOT NULL,
    "object_key" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(60) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum" VARCHAR(64) NOT NULL,
    "captured_lat" DECIMAL(10,7),
    "captured_lng" DECIMAL(10,7),
    "captured_at" TIMESTAMP(3),
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_events" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "from_status" "BookingStatus",
    "to_status" "BookingStatus" NOT NULL,
    "actor_id" UUID,
    "actor_role" "UserRole",
    "reason" VARCHAR(255),
    "metadata" JSONB,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "night_routes" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "van_id" UUID NOT NULL,
    "cleaner_id" UUID,
    "service_date" DATE NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "window_end" TIMESTAMP(3) NOT NULL,
    "planned_stops" INTEGER NOT NULL DEFAULT 0,
    "completed_stops" INTEGER NOT NULL DEFAULT 0,
    "total_water_l" INTEGER NOT NULL DEFAULT 0,
    "polyline" TEXT,
    "optimised_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "night_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispatch_offers" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "cleaner_id" UUID NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 1,
    "score_bps" INTEGER NOT NULL DEFAULT 0,
    "distance_m" INTEGER,
    "offered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "declined_at" TIMESTAMP(3),
    "decline_reason" VARCHAR(120),

    CONSTRAINT "dispatch_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "balance_fils" INTEGER NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'JOD',
    "is_frozen" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_ledger" (
    "id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "reason" "LedgerReason" NOT NULL,
    "amount_fils" INTEGER NOT NULL,
    "balance_after_fils" INTEGER NOT NULL,
    "booking_id" UUID,
    "payment_id" UUID,
    "idempotency_key" VARCHAR(80) NOT NULL,
    "description" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "booking_id" UUID,
    "subscription_id" UUID,
    "provider" "PaymentProvider" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'INITIATED',
    "amount_fils" INTEGER NOT NULL,
    "refunded_fils" INTEGER NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'JOD',
    "provider_ref" VARCHAR(120),
    "provider_order_id" VARCHAR(120),
    "card_last4" VARCHAR(4),
    "card_brand" VARCHAR(20),
    "is3ds_verified" BOOLEAN NOT NULL DEFAULT false,
    "idempotency_key" VARCHAR(80) NOT NULL,
    "failure_code" VARCHAR(60),
    "failure_message" VARCHAR(255),
    "raw_events" JSONB,
    "authorized_at" TIMESTAMP(3),
    "captured_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "external_id" VARCHAR(160) NOT NULL,
    "signature" VARCHAR(512),
    "payload" JSONB NOT NULL,
    "processed_at" TIMESTAMP(3),
    "error" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_codes" (
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "discount_type" VARCHAR(16) NOT NULL,
    "discount_value" INTEGER NOT NULL,
    "max_discount_fils" INTEGER,
    "min_order_fils" INTEGER NOT NULL DEFAULT 0,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "max_redemptions" INTEGER,
    "redemption_count" INTEGER NOT NULL DEFAULT 0,
    "max_per_user" INTEGER NOT NULL DEFAULT 1,
    "first_order_only" BOOLEAN NOT NULL DEFAULT false,
    "window_limit" "TimeWindow",
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "rating" SMALLINT NOT NULL,
    "comment" VARCHAR(600),
    "tags" TEXT[],
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "template_key" VARCHAR(60) NOT NULL,
    "title_ar" VARCHAR(160),
    "title_en" VARCHAR(160),
    "body_ar" VARCHAR(500),
    "body_en" VARCHAR(500),
    "data" JSONB,
    "booking_id" UUID,
    "sent_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "error" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "action" VARCHAR(60) NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" VARCHAR(64),
    "before" JSONB,
    "after" JSONB,
    "ip_hash" VARCHAR(64),
    "user_agent" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "key" VARCHAR(60) NOT NULL,
    "value" JSONB NOT NULL,
    "description" VARCHAR(255),
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_referral_code_key" ON "users"("referral_code");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "users_created_at_idx" ON "users"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_refresh_token_hash_key" ON "sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_revoked_at_idx" ON "sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "sessions_family_id_idx" ON "sessions"("family_id");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_created_at_idx" ON "otp_challenges"("phone", "created_at");

-- CreateIndex
CREATE INDEX "otp_challenges_expires_at_idx" ON "otp_challenges"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "device_tokens_fcm_token_key" ON "device_tokens"("fcm_token");

-- CreateIndex
CREATE INDEX "device_tokens_user_id_idx" ON "device_tokens"("user_id");

-- CreateIndex
CREATE INDEX "vehicles_owner_id_is_default_idx" ON "vehicles"("owner_id", "is_default");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_owner_id_plate_number_key" ON "vehicles"("owner_id", "plate_number");

-- CreateIndex
CREATE INDEX "saved_locations_user_id_is_default_idx" ON "saved_locations"("user_id", "is_default");

-- CreateIndex
CREATE INDEX "saved_locations_zone_id_idx" ON "saved_locations"("zone_id");

-- CreateIndex
CREATE INDEX "zones_is_active_night_enabled_idx" ON "zones"("is_active", "night_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "zones_city_name_en_key" ON "zones"("city", "name_en");

-- CreateIndex
CREATE UNIQUE INDEX "zone_capacities_zone_id_day_of_week_time_window_key" ON "zone_capacities"("zone_id", "day_of_week", "time_window");

-- CreateIndex
CREATE UNIQUE INDEX "vans_code_key" ON "vans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "vans_plate_number_key" ON "vans"("plate_number");

-- CreateIndex
CREATE INDEX "vans_status_is_active_idx" ON "vans"("status", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "cleaner_profiles_user_id_key" ON "cleaner_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "cleaner_profiles_employee_code_key" ON "cleaner_profiles"("employee_code");

-- CreateIndex
CREATE INDEX "cleaner_profiles_is_on_shift_night_shift_certified_idx" ON "cleaner_profiles"("is_on_shift", "night_shift_certified");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_sku_key" ON "inventory_items"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "van_inventory_van_id_item_id_key" ON "van_inventory"("van_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_packages_code_key" ON "service_packages"("code");

-- CreateIndex
CREATE INDEX "service_packages_is_active_sort_order_idx" ON "service_packages"("is_active", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "service_pricing_package_id_size_class_key" ON "service_pricing"("package_id", "size_class");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_tier_key" ON "subscription_plans"("tier");

-- CreateIndex
CREATE UNIQUE INDEX "plan_packages_plan_id_package_id_key" ON "plan_packages"("plan_id", "package_id");

-- CreateIndex
CREATE INDEX "subscriptions_status_next_billing_at_idx" ON "subscriptions"("status", "next_billing_at");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_status_idx" ON "subscriptions"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_slots_booking_id_key" ON "subscription_slots"("booking_id");

-- CreateIndex
CREATE INDEX "subscription_slots_subscription_id_cycle_index_idx" ON "subscription_slots"("subscription_id", "cycle_index");

-- CreateIndex
CREATE INDEX "subscription_slots_status_scheduled_for_idx" ON "subscription_slots"("status", "scheduled_for");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_reference_key" ON "bookings"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_tracking_token_key" ON "bookings"("tracking_token");

-- CreateIndex
CREATE INDEX "bookings_customer_id_created_at_idx" ON "bookings"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "bookings_status_scheduled_start_idx" ON "bookings"("status", "scheduled_start");

-- CreateIndex
CREATE INDEX "bookings_zone_id_time_window_scheduled_start_idx" ON "bookings"("zone_id", "time_window", "scheduled_start");

-- CreateIndex
CREATE INDEX "bookings_cleaner_id_status_idx" ON "bookings"("cleaner_id", "status");

-- CreateIndex
CREATE INDEX "bookings_night_route_id_route_sequence_idx" ON "bookings"("night_route_id", "route_sequence");

-- CreateIndex
CREATE INDEX "booking_proofs_booking_id_kind_idx" ON "booking_proofs"("booking_id", "kind");

-- CreateIndex
CREATE INDEX "booking_events_booking_id_created_at_idx" ON "booking_events"("booking_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "night_routes_code_key" ON "night_routes"("code");

-- CreateIndex
CREATE INDEX "night_routes_service_date_van_id_idx" ON "night_routes"("service_date", "van_id");

-- CreateIndex
CREATE INDEX "dispatch_offers_cleaner_id_accepted_at_idx" ON "dispatch_offers"("cleaner_id", "accepted_at");

-- CreateIndex
CREATE INDEX "dispatch_offers_expires_at_idx" ON "dispatch_offers"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "dispatch_offers_booking_id_cleaner_id_round_key" ON "dispatch_offers"("booking_id", "cleaner_id", "round");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_user_id_key" ON "wallets"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_ledger_idempotency_key_key" ON "wallet_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "wallet_ledger_wallet_id_created_at_idx" ON "wallet_ledger"("wallet_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_user_id_created_at_idx" ON "payments"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_status_provider_idx" ON "payments"("status", "provider");

-- CreateIndex
CREATE INDEX "payments_provider_ref_idx" ON "payments"("provider_ref");

-- CreateIndex
CREATE INDEX "webhook_events_processed_at_idx" ON "webhook_events"("processed_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_external_id_key" ON "webhook_events"("provider", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");

-- CreateIndex
CREATE INDEX "promo_codes_is_active_valid_until_idx" ON "promo_codes"("is_active", "valid_until");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_booking_id_key" ON "reviews"("booking_id");

-- CreateIndex
CREATE INDEX "reviews_rating_created_at_idx" ON "reviews"("rating", "created_at");

-- CreateIndex
CREATE INDEX "notification_logs_user_id_read_at_idx" ON "notification_logs"("user_id", "read_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_referred_by_id_fkey" FOREIGN KEY ("referred_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_locations" ADD CONSTRAINT "saved_locations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_locations" ADD CONSTRAINT "saved_locations_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_capacities" ADD CONSTRAINT "zone_capacities_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vans" ADD CONSTRAINT "vans_home_zone_id_fkey" FOREIGN KEY ("home_zone_id") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cleaner_profiles" ADD CONSTRAINT "cleaner_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cleaner_profiles" ADD CONSTRAINT "cleaner_profiles_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "vans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "van_inventory" ADD CONSTRAINT "van_inventory_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "vans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "van_inventory" ADD CONSTRAINT "van_inventory_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pricing" ADD CONSTRAINT "service_pricing_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_packages" ADD CONSTRAINT "plan_packages_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_packages" ADD CONSTRAINT "plan_packages_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "saved_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_slots" ADD CONSTRAINT "subscription_slots_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_slots" ADD CONSTRAINT "subscription_slots_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "saved_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "service_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cleaner_id_fkey" FOREIGN KEY ("cleaner_id") REFERENCES "cleaner_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "vans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_night_route_id_fkey" FOREIGN KEY ("night_route_id") REFERENCES "night_routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_proofs" ADD CONSTRAINT "booking_proofs_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "night_routes" ADD CONSTRAINT "night_routes_van_id_fkey" FOREIGN KEY ("van_id") REFERENCES "vans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "night_routes" ADD CONSTRAINT "night_routes_cleaner_id_fkey" FOREIGN KEY ("cleaner_id") REFERENCES "cleaner_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_cleaner_id_fkey" FOREIGN KEY ("cleaner_id") REFERENCES "cleaner_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_ledger" ADD CONSTRAINT "wallet_ledger_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

