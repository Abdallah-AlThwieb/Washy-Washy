import { BookingStatus, UserRole } from '@prisma/client';

/**
 * The booking lifecycle, expressed once.
 *
 * Every transition in the system goes through `assertTransition`. Without this
 * it is far too easy for a retried webhook or a double-tapped button to move a
 * booking backwards, or for a cleaner to "complete" a job they never started.
 */

type Transition = {
  to: BookingStatus;
  /** Roles permitted to make this move. SYSTEM means only internal workers. */
  actors: Array<UserRole | 'SYSTEM'>;
  /** Human-readable rule, surfaced in errors and in the audit trail. */
  rule: string;
};

const T = (
  to: BookingStatus,
  actors: Array<UserRole | 'SYSTEM'>,
  rule: string,
): Transition => ({ to, actors, rule });

export const TRANSITIONS: Record<BookingStatus, Transition[]> = {
  DRAFT: [
    T('PENDING_PAYMENT', ['CUSTOMER', 'SYSTEM'], 'Customer submits checkout'),
    T('SCHEDULED', ['SYSTEM'], 'Wallet or cash payment settles instantly'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer abandons the cart'),
  ],

  PENDING_PAYMENT: [
    T('SCHEDULED', ['SYSTEM'], 'Gateway authorised the payment'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer cancels before paying'),
    T('EXPIRED', ['SYSTEM'], 'Payment window elapsed without authorisation'),
  ],

  SCHEDULED: [
    T('DISPATCHING', ['SYSTEM', 'DISPATCHER'], 'Dispatch window opened'),
    T('ASSIGNED', ['DISPATCHER', 'ADMIN'], 'Dispatcher assigns manually'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer cancels — fee ladder applies'),
    T('CANCELLED_BY_OPS', ['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'], 'Ops cancels — full refund'),
    T('EXPIRED', ['SYSTEM'], 'Window passed with no van available'),
  ],

  DISPATCHING: [
    T('ASSIGNED', ['SYSTEM', 'CLEANER', 'DISPATCHER'], 'A cleaner accepted the offer'),
    T('SCHEDULED', ['SYSTEM'], 'All offer rounds exhausted — back to the queue'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer cancels mid-search'),
    T('CANCELLED_BY_OPS', ['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'], 'Ops intervenes'),
    T('EXPIRED', ['SYSTEM'], 'No van found before the window closed'),
  ],

  ASSIGNED: [
    T('EN_ROUTE', ['CLEANER'], 'Cleaner started driving'),
    T('DISPATCHING', ['SYSTEM', 'DISPATCHER'], 'Cleaner dropped the job — re-offer'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer cancels — fee ladder applies'),
    T('CANCELLED_BY_OPS', ['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'], 'Ops cancels'),
  ],

  EN_ROUTE: [
    T('ARRIVED', ['CLEANER'], 'Cleaner reached the parking spot'),
    T('DISPATCHING', ['DISPATCHER', 'ADMIN'], 'Van broke down — reassign'),
    T('CANCELLED_BY_CUSTOMER', ['CUSTOMER'], 'Customer cancels — late fee applies'),
    T('CANCELLED_BY_OPS', ['DISPATCHER', 'ADMIN', 'SUPER_ADMIN'], 'Ops cancels'),
  ],

  ARRIVED: [
    T('IN_PROGRESS', ['CLEANER'], 'BEFORE photo uploaded, wash started'),
    T('FAILED_UNREACHABLE', ['CLEANER'], 'Car absent or blocked after the wait period'),
    T('CANCELLED_BY_OPS', ['ADMIN', 'SUPER_ADMIN'], 'Ops overrides on site'),
  ],

  IN_PROGRESS: [
    T('AWAITING_PROOF', ['CLEANER'], 'Wash finished, proof still uploading'),
    T('COMPLETED', ['CLEANER'], 'Wash finished with all proof already attached'),
    T('CANCELLED_BY_OPS', ['ADMIN', 'SUPER_ADMIN'], 'Ops aborts mid-wash'),
  ],

  AWAITING_PROOF: [
    T('COMPLETED', ['CLEANER', 'SYSTEM'], 'BEFORE + AFTER photos present and area confirmed dry'),
    T('CANCELLED_BY_OPS', ['ADMIN', 'SUPER_ADMIN'], 'Ops voids an unverifiable job'),
  ],

  // Terminal states.
  COMPLETED: [],
  CANCELLED_BY_CUSTOMER: [],
  CANCELLED_BY_OPS: [],
  FAILED_UNREACHABLE: [],
  EXPIRED: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: BookingStatus,
    readonly to: BookingStatus,
    readonly reason: 'NOT_ALLOWED' | 'WRONG_ACTOR',
  ) {
    super(
      reason === 'NOT_ALLOWED'
        ? `A booking cannot move from ${from} to ${to}.`
        : `Your role is not permitted to move a booking from ${from} to ${to}.`,
    );
    this.name = 'InvalidTransitionError';
  }
}

/** Throws unless `actor` may move a booking from `from` to `to`. */
export function assertTransition(
  from: BookingStatus,
  to: BookingStatus,
  actor: UserRole | 'SYSTEM',
): Transition {
  const transition = TRANSITIONS[from]?.find((t) => t.to === to);
  if (!transition) throw new InvalidTransitionError(from, to, 'NOT_ALLOWED');

  // SUPER_ADMIN is intentionally not a universal skeleton key: forcing a
  // booking into a terminal state still has to be an explicit allowed edge,
  // so the audit trail always shows a legitimate transition.
  if (!transition.actors.includes(actor)) {
    throw new InvalidTransitionError(from, to, 'WRONG_ACTOR');
  }
  return transition;
}

export function canTransition(
  from: BookingStatus,
  to: BookingStatus,
  actor: UserRole | 'SYSTEM',
): boolean {
  try {
    assertTransition(from, to, actor);
    return true;
  } catch {
    return false;
  }
}

/** Statuses where the customer is still allowed to cancel from the app. */
export const CUSTOMER_CANCELLABLE: BookingStatus[] = [
  'DRAFT',
  'PENDING_PAYMENT',
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'EN_ROUTE',
];

/** Statuses that occupy a slot in zone capacity planning. */
export const ACTIVE_STATUSES: BookingStatus[] = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'AWAITING_PROOF',
];

/** Statuses the cleaner app should show in "my jobs today". */
export const CLEANER_ACTIVE_STATUSES: BookingStatus[] = [
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'AWAITING_PROOF',
];
