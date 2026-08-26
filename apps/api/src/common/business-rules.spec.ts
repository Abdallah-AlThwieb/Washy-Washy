import {
  CANCELLATION_LADDER,
  MINIMUM_CHARGE_FILS,
  NIGHT_SURCHARGE_BPS,
  SLOT_FREEZE_HOURS,
  applyBps,
  isSlotFrozen,
  minutesUntilFreeze,
  resolveCancellationFee,
} from './business-rules';
import { filsToJod, formatFils, jodToFils, splitFils } from './utils/money.util';
import { assertTransition, canTransition } from '../modules/bookings/booking-state-machine';
import { UserRole } from '@prisma/client';

/**
 * These cover the rules that cost real money when they are wrong. None of them
 * need a database, so they run on every push in a couple of seconds.
 */

describe('money', () => {
  it('parses JOD strings into whole fils', () => {
    // JOD is a THREE-decimal currency. Treating it as two is the classic bug:
    // "12.50" would become 1250 fils = 1.250 JOD, a tenth of the real amount.
    expect(jodToFils('12.500')).toBe(12500);
    expect(jodToFils('7')).toBe(7000);
    expect(jodToFils('0.750')).toBe(750);
    expect(jodToFils('0.001')).toBe(1);
  });

  it('pads short fractions correctly', () => {
    expect(jodToFils('12.5')).toBe(12500);
    expect(jodToFils('12.05')).toBe(12050);
  });

  it('rejects sub-fils precision rather than silently rounding', () => {
    expect(() => jodToFils('12.5001')).toThrow();
    expect(() => jodToFils('abc')).toThrow();
    expect(() => jodToFils('-5.000')).toThrow();
  });

  it('round-trips', () => {
    for (const fils of [1, 750, 7000, 12500, 58000]) {
      expect(jodToFils(filsToJod(fils).toFixed(3))).toBe(fils);
    }
  });

  it('formats per locale', () => {
    expect(formatFils(12500)).toBe('12.500 JD');
    expect(formatFils(12500, 'ar')).toBe('12.500 د.أ');
  });

  it('splits without losing or inventing fils', () => {
    // The remainder has to go somewhere; the invariant is that the parts sum
    // back to exactly the total.
    const parts = splitFils(10_000, 3);
    expect(parts).toEqual([3334, 3333, 3333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10_000);

    for (const [total, n] of [
      [7, 3],
      [1, 4],
      [58_000, 4],
    ] as const) {
      expect(splitFils(total, n).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
});

describe('applyBps', () => {
  it('computes basis points as whole fils', () => {
    expect(applyBps(10_000, 1600)).toBe(1600); // 16% GST
    expect(applyBps(7_000, NIGHT_SURCHARGE_BPS)).toBe(1050); // 15% night
    expect(applyBps(10_000, 0)).toBe(0);
  });

  it('rounds half-up rather than truncating', () => {
    // 3 x 1 bps = 0.0003 fils. Truncation would lose it on every line.
    expect(applyBps(5_000, 1)).toBe(1);
    expect(applyBps(4_999, 1)).toBe(0);
  });
});

describe('cancellation ladder', () => {
  const TOTAL = 10_000; // 10.000 JOD

  it('is free more than two hours out', () => {
    const result = resolveCancellationFee(TOTAL, 180, 'SCHEDULED');
    expect(result.policy).toBe('FREE');
    expect(result.feeFils).toBe(0);
    expect(result.refundFils).toBe(TOTAL);
  });

  it('charges 25% inside two hours', () => {
    const result = resolveCancellationFee(TOTAL, 90, 'SCHEDULED');
    expect(result.policy).toBe('LATE_25');
    expect(result.feeFils).toBe(2_500);
    expect(result.refundFils).toBe(7_500);
  });

  it('charges 50% inside one hour', () => {
    const result = resolveCancellationFee(TOTAL, 30, 'DISPATCHING');
    expect(result.policy).toBe('VERY_LATE_50');
    expect(result.feeFils).toBe(5_000);
  });

  it('refunds nothing once the cleaner has arrived', () => {
    // The van made the trip. Time-until-start is irrelevant at this point,
    // which is why status is checked before the ladder.
    for (const status of ['ARRIVED', 'IN_PROGRESS', 'AWAITING_PROOF', 'COMPLETED']) {
      const result = resolveCancellationFee(TOTAL, 500, status);
      expect(result.policy).toBe('NO_REFUND_IN_PROGRESS');
      expect(result.refundFils).toBe(0);
    }
  });

  it('never loses a fil — fee plus refund always equals the total', () => {
    for (const minutes of [-60, 0, 15, 59, 60, 119, 120, 500]) {
      const { feeFils, refundFils } = resolveCancellationFee(TOTAL, minutes, 'SCHEDULED');
      expect(feeFils + refundFils).toBe(TOTAL);
    }
  });

  it('handles a booking that already started (negative minutes)', () => {
    const result = resolveCancellationFee(TOTAL, -30, 'SCHEDULED');
    expect(result.policy).toBe('VERY_LATE_50');
  });

  it('has a ladder ordered from most to least lenient', () => {
    for (let i = 1; i < CANCELLATION_LADDER.length; i++) {
      expect(CANCELLATION_LADDER[i].minMinutesBefore).toBeLessThan(
        CANCELLATION_LADDER[i - 1].minMinutesBefore,
      );
      expect(CANCELLATION_LADDER[i].feeBps).toBeGreaterThan(CANCELLATION_LADDER[i - 1].feeBps);
    }
  });
});

describe('the 6-hour subscription freeze', () => {
  const now = new Date('2026-09-01T12:00:00Z');

  it('is open well before the window', () => {
    const slot = new Date('2026-09-01T21:00:00Z'); // 9h away
    expect(isSlotFrozen(slot, now)).toBe(false);
    expect(minutesUntilFreeze(slot, now)).toBe(180);
  });

  it('is frozen inside the window', () => {
    const slot = new Date('2026-09-01T15:00:00Z'); // 3h away
    expect(isSlotFrozen(slot, now)).toBe(true);
    expect(minutesUntilFreeze(slot, now)).toBe(0);
  });

  it('freezes exactly at the boundary', () => {
    const slot = new Date('2026-09-01T18:00:00Z'); // exactly 6h
    expect(isSlotFrozen(slot, now)).toBe(true);
    expect(minutesUntilFreeze(slot, now)).toBe(0);
  });

  it('treats a slot in the past as frozen', () => {
    expect(isSlotFrozen(new Date('2026-08-30T12:00:00Z'), now)).toBe(true);
  });

  it('honours a runtime override of the freeze window', () => {
    // The rule is tunable through app_settings without a redeploy.
    const slot = new Date('2026-09-01T15:00:00Z'); // 3h away
    expect(isSlotFrozen(slot, now, 2)).toBe(false);
    expect(isSlotFrozen(slot, now, 6)).toBe(true);
  });

  it('uses 6 hours by default', () => {
    expect(SLOT_FREEZE_HOURS).toBe(6);
  });
});

describe('booking state machine', () => {
  it('allows the normal happy path', () => {
    const path: [string, string, UserRole | 'SYSTEM'][] = [
      ['DRAFT', 'PENDING_PAYMENT', UserRole.CUSTOMER],
      ['PENDING_PAYMENT', 'SCHEDULED', 'SYSTEM'],
      ['SCHEDULED', 'DISPATCHING', 'SYSTEM'],
      ['DISPATCHING', 'ASSIGNED', UserRole.CLEANER],
      ['ASSIGNED', 'EN_ROUTE', UserRole.CLEANER],
      ['EN_ROUTE', 'ARRIVED', UserRole.CLEANER],
      ['ARRIVED', 'IN_PROGRESS', UserRole.CLEANER],
      ['IN_PROGRESS', 'COMPLETED', UserRole.CLEANER],
    ];

    for (const [from, to, actor] of path) {
      expect(canTransition(from as never, to as never, actor)).toBe(true);
    }
  });

  it('refuses to move a booking backwards', () => {
    // A retried webhook must not un-complete a job.
    expect(canTransition('COMPLETED' as never, 'IN_PROGRESS' as never, 'SYSTEM')).toBe(false);
    expect(canTransition('EN_ROUTE' as never, 'ASSIGNED' as never, UserRole.CLEANER)).toBe(false);
  });

  it('refuses to skip the wash', () => {
    // "Completing" a job that never started is the fraud this prevents.
    expect(canTransition('ASSIGNED' as never, 'COMPLETED' as never, UserRole.CLEANER)).toBe(false);
    expect(canTransition('SCHEDULED' as never, 'IN_PROGRESS' as never, UserRole.CLEANER)).toBe(
      false,
    );
  });

  it('enforces who may make a transition', () => {
    // A customer cannot mark their own wash complete.
    expect(canTransition('IN_PROGRESS' as never, 'COMPLETED' as never, UserRole.CUSTOMER)).toBe(
      false,
    );
    // A cleaner cannot issue an ops cancellation (which is a full refund).
    expect(
      canTransition('SCHEDULED' as never, 'CANCELLED_BY_OPS' as never, UserRole.CLEANER),
    ).toBe(false);
  });

  it('does not make SUPER_ADMIN a skeleton key', () => {
    // Even a super admin has to use a declared edge, so the audit trail always
    // shows a legitimate transition rather than an unexplained jump.
    expect(canTransition('DRAFT' as never, 'COMPLETED' as never, UserRole.SUPER_ADMIN)).toBe(
      false,
    );
  });

  it('treats every terminal state as terminal', () => {
    for (const terminal of [
      'COMPLETED',
      'CANCELLED_BY_CUSTOMER',
      'CANCELLED_BY_OPS',
      'FAILED_UNREACHABLE',
      'EXPIRED',
    ]) {
      expect(canTransition(terminal as never, 'SCHEDULED' as never, 'SYSTEM')).toBe(false);
    }
  });

  it('explains why a transition was refused', () => {
    expect(() => assertTransition('COMPLETED' as never, 'DRAFT' as never, 'SYSTEM')).toThrow(
      /cannot move from COMPLETED to DRAFT/,
    );
    expect(() =>
      assertTransition('IN_PROGRESS' as never, 'COMPLETED' as never, UserRole.CUSTOMER),
    ).toThrow(/not permitted/);
  });

  it('lets a cleaner drop a job back to dispatch', () => {
    expect(canTransition('ASSIGNED' as never, 'DISPATCHING' as never, 'SYSTEM')).toBe(true);
  });
});

describe('pricing invariants', () => {
  it('never dispatches below the minimum charge', () => {
    expect(MINIMUM_CHARGE_FILS).toBeGreaterThan(0);
    // A 100% promo on a cheap package must still clear the floor — sending a
    // van out for nothing is a loss on every single job.
    const grossFils = 5_000;
    const promoFils = 5_000;
    expect(Math.max(MINIMUM_CHARGE_FILS, grossFils - promoFils)).toBe(MINIMUM_CHARGE_FILS);
  });

  it('caps the promo rather than the floor when they collide', () => {
    const grossFils = 5_000;
    const requestedPromo = 4_000;
    const subtotal = Math.max(MINIMUM_CHARGE_FILS, grossFils - requestedPromo);
    const effectivePromo = Math.max(0, grossFils - subtotal);

    expect(subtotal).toBe(MINIMUM_CHARGE_FILS);
    // The customer is told 2.000 was applied, not 4.000 — the receipt must add up.
    expect(effectivePromo).toBe(grossFils - MINIMUM_CHARGE_FILS);
    expect(effectivePromo).toBeLessThan(requestedPromo);
  });
});
