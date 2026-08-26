/**
 * Washy Washy business rules — single source of truth.
 *
 * Everything the product team argues about lives here, not scattered across
 * services. Values marked OVERRIDABLE can be changed at runtime through the
 * `app_settings` table without a redeploy (see SettingsService).
 */

import { TimeWindow } from '@prisma/client';

export const TIMEZONE = 'Asia/Amman';

// ─────────────────────────── Time windows ───────────────────────────────────

/** Local (Asia/Amman) start/end hour for each window. NIGHT crosses midnight. */
export const WINDOW_HOURS: Record<TimeWindow, { startHour: number; endHour: number }> = {
  MORNING: { startHour: 8, endHour: 12 },
  AFTERNOON: { startHour: 12, endHour: 17 },
  EVENING: { startHour: 17, endHour: 22 },
  // The USP: 00:00 → 06:00. Belongs to the calendar day it starts on.
  NIGHT: { startHour: 0, endHour: 6 },
};

/** How long before the window opens we stop accepting new bookings into it. */
export const WINDOW_BOOKING_CUTOFF_MINUTES: Record<TimeWindow, number> = {
  MORNING: 60,
  AFTERNOON: 60,
  EVENING: 60,
  // Night routes are batched and optimised at 21:00, so we close earlier.
  NIGHT: 180,
};

/**
 * Asia/Amman local hours for the two night-shift crons. The schedulers pass
 * `timeZone: 'Asia/Amman'` rather than pre-converting to UTC — Jordan has
 * changed its DST policy twice in recent years, and a hard-coded UTC offset is
 * exactly the kind of thing nobody remembers to revisit.
 */
export const NIGHT_ROUTE_BUILD_HOUR = 21;
export const NIGHT_ROUTE_CLOSE_HOUR = 7;

// ───────────────────────── Cancellation policy ──────────────────────────────

/**
 * Cancellation fee ladder for ONE-TIME bookings, evaluated top-down against
 * "minutes until scheduledStart". First match wins.
 *
 * Rationale: a cleaner who is already en route has burned fuel and a slot, so
 * the customer carries part of that cost. Before dispatch, cancelling is free.
 */
export const CANCELLATION_LADDER: ReadonlyArray<{
  /** Applies when minutes-until-start is >= this value. */
  minMinutesBefore: number;
  /** Percentage of totalFils charged, in basis points. */
  feeBps: number;
  label: string;
}> = [
  { minMinutesBefore: 120, feeBps: 0, label: 'FREE' },
  { minMinutesBefore: 60, feeBps: 2500, label: 'LATE_25' },
  { minMinutesBefore: 0, feeBps: 5000, label: 'VERY_LATE_50' },
];

/**
 * Once the cleaner has physically arrived, cancelling costs the full amount —
 * the van made the trip. Statuses at/after which no refund is given.
 */
export const NO_REFUND_STATUSES = ['ARRIVED', 'IN_PROGRESS', 'AWAITING_PROOF', 'COMPLETED'] as const;

/** Cleaner marked FAILED_UNREACHABLE → customer is charged this share. */
export const UNREACHABLE_FEE_BPS = 5000;

/** Grace period the cleaner must wait on site before FAILED_UNREACHABLE is allowed. */
export const UNREACHABLE_WAIT_MINUTES = 10;

// ───────────────────── Subscription rules (the 6h freeze) ───────────────────

/**
 * OVERRIDABLE — `subscription.slot_freeze_hours`.
 *
 * A subscriber may move, pause, or relocate an upcoming weekly slot up to this
 * many hours before it starts. Inside the window the slot is LOCKED because the
 * night route has already been optimised and the van loaded with water.
 */
export const SLOT_FREEZE_HOURS = 6;

/** How far ahead we materialise slots so the customer can see their month. */
export const SLOT_GENERATION_HORIZON_DAYS = 35;

/** A paused subscription resumes automatically after this many cycles. */
export const MAX_CONSECUTIVE_PAUSE_CYCLES = 1;

/**
 * Unused washes do NOT roll over — 4/month means 4/month. Instead, if the
 * customer used fewer than this fraction of their washes, ops is alerted to
 * reach out (churn signal) rather than silently billing again.
 */
export const LOW_USAGE_ALERT_BPS = 5000; // used < 50% of entitlement

/** Retry schedule (hours after failure) for a declined subscription charge. */
export const SUBSCRIPTION_DUNNING_HOURS = [0, 24, 72, 168] as const;

/** After the final retry fails the subscription moves PAST_DUE → CANCELLED. */
export const MAX_SUBSCRIPTION_CHARGE_FAILURES = SUBSCRIPTION_DUNNING_HOURS.length;

/**
 * Mid-cycle cancellation: the customer keeps access until currentPeriodEnd and
 * is NOT refunded pro-rata (they already consumed a slot-reservation cost).
 * Set to true only if the business decides to offer pro-rata refunds.
 */
export const SUBSCRIPTION_PRORATA_REFUND = false;

// ────────────────────────────── Pricing ─────────────────────────────────────

/** Vehicle size classes and their price uplift defaults, in fils. */
export const SIZE_CLASSES = ['SEDAN', 'SUV', 'PICKUP', 'VAN', 'LUXURY'] as const;
export type SizeClass = (typeof SIZE_CLASSES)[number];

export const DEFAULT_SIZE_UPLIFT_FILS: Record<SizeClass, number> = {
  SEDAN: 0,
  SUV: 1500, // +1.500 JOD
  PICKUP: 2000,
  VAN: 2500,
  LUXURY: 3000,
};

/** Night convenience surcharge, basis points on the base+size subtotal. */
export const NIGHT_SURCHARGE_BPS = 1500; // +15%

/**
 * Discount when the customer supplies utilities, so we can send a lighter van.
 * Water matters far more than power (400L tank is the binding constraint).
 */
export const UTILITY_DISCOUNT_FILS = {
  WATER: 750, // 0.750 JOD
  POWER: 250, // 0.250 JOD
} as const;

/** Instant ("wash now") bookings carry a priority fee. */
export const INSTANT_SURCHARGE_BPS = 2000; // +20%

/** Floor price — we never dispatch a van below this, promo codes included. */
export const MINIMUM_CHARGE_FILS = 3000; // 3.000 JOD

// ────────────────────────────── Dispatch ────────────────────────────────────

/** Seconds a cleaner has to accept a pushed offer before it moves on. */
export const OFFER_TTL_SECONDS = 45;

/** Max broadcast rounds before the job escalates to a human dispatcher. */
export const MAX_DISPATCH_ROUNDS = 3;

/** How many cleaners are offered a job simultaneously in each round. */
export const OFFER_FANOUT = [1, 3, 8] as const;

/** Search radius per round, in metres. Widens as rounds progress. */
export const DISPATCH_RADIUS_M = [4000, 8000, 15000] as const;

/**
 * Offer ranking weights (basis points, must sum to 10000).
 * Proximity dominates by day; at night, route-cohesion matters more because
 * the van is doing a batched run through one zone.
 */
export const DISPATCH_WEIGHTS_DAY = {
  proximity: 5000,
  rating: 2000,
  idleTime: 2000, // fairness: whoever has waited longest
  waterRemaining: 1000,
} as const;

export const DISPATCH_WEIGHTS_NIGHT = {
  proximity: 3000,
  rating: 1500,
  idleTime: 1000,
  waterRemaining: 1500,
  zoneCohesion: 3000, // already assigned stops in the same zone
} as const;

/** Minimum jobs before a van is sent out on a night run at all. */
export const NIGHT_MIN_JOBS_PER_ROUTE = 3;

/** Hard cap on stops per night route (06:00 hard stop, ~25 min/wash + travel). */
export const NIGHT_MAX_STOPS_PER_ROUTE = 10;

/** Reserve tank headroom so a van never strands mid-route. */
export const VAN_WATER_RESERVE_L = 40;

// ───────────────────────── Proof-of-completion ──────────────────────────────

/** A booking cannot reach COMPLETED until all of these exist. */
export const REQUIRED_PROOFS = ['BEFORE', 'AFTER'] as const;

/** Max proof photo size accepted from the cleaner app, bytes. */
export const MAX_PROOF_BYTES = 8 * 1024 * 1024;

export const ALLOWED_PROOF_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;

/**
 * A proof photo must be taken within this radius of the pinned car, otherwise
 * it is flagged for ops review. Underground parking kills GPS, so this is a
 * soft flag — never a hard block.
 */
export const PROOF_GEOFENCE_SOFT_RADIUS_M = 300;

/** Cleaner must confirm the parking spot was left dry before completing. */
export const REQUIRE_AREA_DRIED_CONFIRMATION = true;

// ──────────────────────────── Rate limits ───────────────────────────────────

export const RATE_LIMITS = {
  /** OTP requests per phone number. */
  otpRequestPerPhone: { limit: 5, windowSeconds: 3600 },
  /** OTP requests per source IP — blunts enumeration + SMS-pumping fraud. */
  otpRequestPerIp: { limit: 20, windowSeconds: 3600 },
  /** Verification attempts against a single challenge. */
  otpVerifyPerChallenge: { limit: 5, windowSeconds: 300 },
  /** Generic authenticated API ceiling. */
  apiPerUser: { limit: 300, windowSeconds: 60 },
  /** Checkout attempts — stops card-testing. */
  checkoutPerUser: { limit: 10, windowSeconds: 600 },
  /** Location pings from the cleaner app. */
  locationPingPerCleaner: { limit: 120, windowSeconds: 60 },
} as const;

// ─────────────────────────── Helper functions ───────────────────────────────

/** Basis-point multiply that always returns whole fils, rounding half-up. */
export function applyBps(amountFils: number, bps: number): number {
  return Math.round((amountFils * bps) / 10_000);
}

/**
 * Resolve the cancellation fee for a one-time booking.
 * Returns fils to charge and the policy label for the receipt.
 */
export function resolveCancellationFee(
  totalFils: number,
  minutesUntilStart: number,
  status: string,
): { feeFils: number; refundFils: number; policy: string } {
  if ((NO_REFUND_STATUSES as readonly string[]).includes(status)) {
    return { feeFils: totalFils, refundFils: 0, policy: 'NO_REFUND_IN_PROGRESS' };
  }

  // Already dispatched but not yet arrived → at least the late tier applies.
  const tier =
    CANCELLATION_LADDER.find((t) => minutesUntilStart >= t.minMinutesBefore) ??
    CANCELLATION_LADDER[CANCELLATION_LADDER.length - 1];

  const feeFils = applyBps(totalFils, tier.feeBps);
  return { feeFils, refundFils: totalFils - feeFils, policy: tier.label };
}

/** True when a subscription slot is inside the freeze window and may not change. */
export function isSlotFrozen(scheduledFor: Date, now: Date = new Date(), freezeHours = SLOT_FREEZE_HOURS): boolean {
  const msUntil = scheduledFor.getTime() - now.getTime();
  return msUntil <= freezeHours * 3_600_000;
}

/** Minutes remaining before a slot freezes — surfaced in the app as a countdown. */
export function minutesUntilFreeze(scheduledFor: Date, now: Date = new Date(), freezeHours = SLOT_FREEZE_HOURS): number {
  const freezeAt = scheduledFor.getTime() - freezeHours * 3_600_000;
  return Math.max(0, Math.floor((freezeAt - now.getTime()) / 60_000));
}
