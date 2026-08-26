# Business rules

Every rule here is implemented in
[`apps/api/src/common/business-rules.ts`](../apps/api/src/common/business-rules.ts)
and enforced server-side. The apps mirror them for a good UI, but the client is
never the authority — a countdown running out on the phone and a slot being
frozen on the server are two different facts, and only the second one counts.

Values marked **tunable** can be changed at runtime through the `app_settings`
table without a redeploy.

---

## 1. Cancellation — one-time bookings

A ladder, evaluated top-down against minutes until the window opens. First
match wins.

| When the customer cancels | Fee | They get back | Policy code |
|---|---|---|---|
| More than 2 hours before | 0% | 100% | `FREE` |
| 1–2 hours before | 25% | 75% | `LATE_25` |
| Under 1 hour before | 50% | 50% | `VERY_LATE_50` |
| Cleaner has **arrived** or later | 100% | nothing | `NO_REFUND_IN_PROGRESS` |

**The reasoning.** Before dispatch, a cancellation costs us a slot we can
usually resell — charging for it would be rent-seeking. Once a van is en route
we have burned fuel and a time slot that can no longer be filled. Once the
cleaner is standing next to the car, the trip is fully spent.

**Where refunds go.** Card payments are refunded to the card through the
gateway. Wallet and cash payments are credited to the in-app wallet — you
cannot push cash back into someone's hand through an app, and a wallet credit
is instant rather than 5–10 business days. The customer is told which happened.

### Ops cancellations
Always a **full refund**, always audited, always with a reason pushed to the
customer. If we cannot deliver, that is not the customer's cost to carry.

### Car unreachable
The cleaner arrived, the car was not there or was blocked in. Charged at **50%**,
but only after all of:
- 10 minutes of on-site waiting (`UNREACHABLE_WAIT_MINUTES`)
- an attempt to contact the customer
- a photo of the empty spot as evidence

The server rejects the report if any of those is missing.

---

## 2. Subscriptions

### 2.1 The 6-hour freeze — the flagship rule

**Tunable:** `subscription.slot_freeze_hours`, default 6.

A subscriber may **move, relocate or skip** any upcoming weekly wash right up
until 6 hours before it starts. Inside that window the slot is `LOCKED`.

**Why 6 hours specifically.** Night routes are built at 21:00 for a 00:00 start.
By then the stops are bin-packed against tank capacity, the order is optimised,
the driver has been assigned and the van has been loaded with the right amount
of water. Moving a stop after that point does not just reshuffle a calendar — it
invalidates the packing for the whole route.

The apps show this as a **live countdown** ("you can still change this for
4h 12m") rather than a warning. It reads as flexibility rather than restriction,
which is what it is, and it means the `SLOT_FROZEN` rejection almost never fires.

### 2.2 Rescheduling

| Rule | Basic | Premium VIP |
|---|---|---|
| Free reschedules per cycle | 2 | 4 |
| Beyond that | Requires explicit `acceptFee` acknowledgement | same |
| Target must be | Outside the freeze window, and inside the current billing cycle | same |

Rescheduling moves **one occurrence only**. The recurring day is untouched.

### 2.3 Pause

- Basic: **1** consecutive cycle. Premium: **2**.
- Billing stops while paused — that is the whole point of pausing.
- Slots outside the freeze window are skipped. **Slots already inside it still
  run**, because that van is already loaded for that route.
- Beyond the pause limit, the customer is told to cancel instead. A plan paused
  indefinitely is a cancellation nobody admitted to.

### 2.4 Cancellation

Default is **cancel at period end**: the customer keeps the washes they already
paid for. Immediate cancellation is offered but presented second, with the
consequence spelled out.

**No pro-rata refund** by default (`SUBSCRIPTION_PRORATA_REFUND = false`) —
the slot reservation has already consumed capacity we turned other customers
away from. If the business decides otherwise, it is one constant, not a
refactor.

### 2.5 Unused washes do not roll over

4 per month means 4 per month. Instead of silently pocketing it, a subscriber
who used **under 50%** of their entitlement is flagged as a churn risk for ops
to reach out. A silent renewal on an unused plan is the fastest route to a
chargeback.

### 2.6 Failed payments — dunning

Retries at **0h, 24h, 72h, 168h** after the first failure.

Service is **not** cut on the first decline. A Jordanian card failing once is
far more often a daily online-spend limit than a dead card. Status goes
`PAST_DUE`, the customer is notified with a link to update their card, and only
after all four attempts does it move to `CANCELLED`.

If the card fails but the customer has wallet balance, **the wallet is charged
instead**. Someone with credit in the app should not lose their plan because
their bank declined a 03:00 merchant-initiated transaction.

---

## 3. Pricing

Composed in `PricingService.quote()`. Checkout **always re-quotes server-side**
and ignores any client-supplied total.

```
  base price (for a sedan)
+ vehicle size uplift
± zone multiplier
+ night surcharge          15%   ← the USP costs money to staff
+ instant surcharge        20%   ← priority dispatch
− on-site water discount   0.750 JOD
− on-site power discount   0.250 JOD
− promo code
= subtotal   (floored at MINIMUM_CHARGE_FILS = 3.000 JOD)
+ GST 16%
= total
```

**Size uplifts** scale with the package, because a VIP detail on a Land Cruiser
is a materially bigger job than the same package on a Corolla:

| Class | Uplift on a 7.000 JOD base |
|---|---|
| Sedan | — |
| SUV | +1.500 |
| Pickup | +2.000 |
| Van | +2.500 |
| Luxury | +3.000 |

Size class is **inferred server-side** from make and model. Asking the customer
to self-classify invites everyone to pick "sedan".

**The utility discount** is an operational question dressed as a customer
benefit, and the framing is deliberate. The real reason we ask is that the tank
is the binding constraint — a customer with a tap lets us route a lighter van
and fit more stops. So the copy leads with the discount. "Neither" is a
first-class answer with no guilt attached, because a wrong "yes" is far more
expensive than a "no": the van arrives unequipped.

**The floor.** No booking dispatches below 3.000 JOD, promo codes included. If
a promo would breach it, the promo is capped rather than the floor.

---

## 4. Dispatch

| Rule | Value |
|---|---|
| Offer TTL | 45 s |
| Rounds before human escalation | 3 |
| Fan-out per round | 1 → 3 → 8 cleaners |
| Radius per round | 4 km → 8 km → 15 km |
| Stale-ping cutoff | 10 min (a phone asleep is not an available cleaner) |

**Ranking weights**

| Factor | Day | Night |
|---|---|---|
| Proximity | 50% | 30% |
| Rating | 20% | 15% |
| Idle time (fairness) | 20% | 10% |
| Water remaining | 10% | 15% |
| Zone cohesion | — | 30% |

Night weights differ because the operational constraint differs: by day it is
response time, at night it is keeping a van inside one zone so the batched run
stays efficient.

### Night routes

| Rule | Value | Why |
|---|---|---|
| Build time | 21:00 Amman | Before the driver sleeps |
| Minimum jobs per route | 3 | Below this the van costs more than the jobs earn |
| Maximum stops | 10 | 6-hour window at ~25 min/wash + travel |
| Water reserve | 40 L | So a van never strands mid-route |
| Time budget | 5h 30m | 6 h minus depot allowance |
| Driver | Must be night-certified | Night-driving clearance is a real requirement |

Zones can opt out of night service entirely (`nightEnabled = false`) — Jabal
Amman is seeded that way, being noise-sensitive and residential.

---

## 5. Proof of completion

A booking **cannot** reach `COMPLETED` without all of:

1. A `BEFORE` photo — uploaded before the wash may even start
2. An `AFTER` photo
3. An explicit tick that the parking spot was **left dry and clean**

Item 3 is not a formality. A wet floor in an underground garage is a genuine
liability, and it is the single most common complaint in this business.

**Photos must be taken in-app.** The Cleaner app has no gallery picker — a
gallery pick would let someone submit yesterday's photo, or a photo of a
different car, which defeats the entire point.

**Geofencing is a soft flag.** A photo taken more than 300 m from the pinned car
is flagged for ops review, never blocked. Underground parking routinely kills
GPS, and blocking a legitimate completion because a basement has no signal would
be worse than the fraud it prevents.

Every photo stores a **SHA-256 of its bytes**, so tampering after the fact is
detectable. That checksum is exposed in the API, which is what makes the photos
usable as evidence in a damage dispute.

---

## 6. Rate limits

| Action | Limit | Bucket | Why |
|---|---|---|---|
| OTP request | 5 / hour | phone | SMS costs money |
| OTP request | 20 / hour | IP | Blunts enumeration and SMS-pumping fraud |
| OTP verify | 5 attempts | challenge | Brute force |
| Checkout | 10 / 10 min | user | Card testing |
| Location ping | 120 / min | cleaner | Runaway client |
| General API | 300 / min | user | Blanket ceiling |

---

## 7. Time windows

All scheduling is computed in **Asia/Amman** and stored in UTC. Jordan
abolished DST in 2022 and sits permanently at UTC+3, but the code still goes
through a timezone library so a future policy change is a data problem rather
than a code problem.

| Window | Local hours | Booking closes |
|---|---|---|
| Morning | 08:00–12:00 | 60 min before |
| Afternoon | 12:00–17:00 | 60 min before |
| Evening | 17:00–22:00 | 60 min before |
| **Night** | **00:00–06:00** | **180 min before** |

Night closes earlier because routes are batched and optimised at 21:00.

**A night job belongs to the calendar day it starts on.** A "Tuesday night" wash
runs in the small hours of Tuesday, not Tuesday→Wednesday. That matches how
dispatchers and customers actually talk about the shift, and getting it
backwards is a subtle source of off-by-one-day bugs.
