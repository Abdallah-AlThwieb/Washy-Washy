# Architecture

## The shape of the problem

Washy Washy is a logistics business with an app attached, not an app with vans
attached. Three constraints drive almost every technical decision:

1. **A 400-litre tank is the binding constraint.** Not server capacity, not
   concurrency — water. A van does roughly 22 external washes before it must
   return to depot. Everything about routing exists to maximise washes per tank.
2. **Nobody is awake at 02:00 to accept a job.** The night shift cannot use the
   marketplace dispatch model that works by day. It has to be planned in
   advance and handed to a driver as a fixed run.
3. **A GPS pin does not find a car.** It finds a building. In an Amman tower
   with three basement levels and 400 cars, the floor and spot number are the
   actual address. This is why `parkingSpot` is a required field and not a note.

---

## Stack, and why

| Layer | Choice | Reasoning |
|---|---|---|
| Mobile | **Flutter 3 / Dart** | One codebase for Play + App Store. Critically, the Cleaner app needs reliable background location and in-app camera on low-end Android handsets — Flutter's plugin ecosystem handles both; React Native's background location story is materially worse. |
| Backend | **NestJS + Fastify (TypeScript)** | Typed end-to-end with the admin dashboard. Modular DI made the payment-provider abstraction and the guard stack clean rather than bolted on. Fastify over Express for ~2× throughput on the JSON-heavy endpoints. |
| Database | **PostgreSQL 16 + PostGIS** | Not negotiable. Zone containment (`ST_Contains`) and van proximity (`ST_DWithin`) are the core queries of the dispatcher. Firestore cannot do them; doing them in application code means loading every van on every offer round. |
| Cache / queues | **Redis + BullMQ** | Night route building, subscription billing, dunning, OTP rate limits, dispatch offer TTLs, distributed locks. |
| Admin | **Next.js 15** | SSR dashboard with a live dispatcher map. |
| Hosting | **Cloud Run + Cloud SQL + Memorystore** | Scales to zero between 06:00 and 08:00 when nothing is happening. No Kubernetes to operate for a team this size. |
| Push | **Firebase Cloud Messaging** | Free at any volume Washy Washy will reach; both stores. |
| Maps | **Google Maps Platform** | Best building-level coverage in Amman by a wide margin. |
| Storage | **Cloud Storage** | Proof photos, private, signed-URL access only. |

### Money is integer fils, everywhere

1 JOD = 1000 fils. Every monetary value in the database, the API and both apps
is an `Int` count of fils. A float never touches a price. JOD being a
three-decimal currency is a real source of bugs — a gateway that expects
`"12.50"` when the amount is `"12.500"` silently charges a tenth of the total —
so the conversion lives in exactly one place per adapter.

---

## Services

```
┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
│  Customer App    │   │  Cleaner App     │   │  Admin Dashboard │
│  Flutter         │   │  Flutter         │   │  Next.js         │
└────────┬─────────┘   └────────┬─────────┘   └────────┬─────────┘
         │                      │                      │
         │  REST + WebSocket    │                      │
         └──────────────┬───────┴──────────────────────┘
                        │
              ┌─────────▼──────────┐
              │   Washy Washy API        │   NestJS on Cloud Run
              │   ┌──────────────┐ │
              │   │ Guards       │ │   JWT → Roles → Rate limit
              │   ├──────────────┤ │
              │   │ Modules      │ │   auth · bookings · dispatch
              │   │              │ │   subscriptions · payments · proofs
              │   ├──────────────┤ │
              │   │ Workers      │ │   BullMQ: dispatch, billing, routes
              │   └──────────────┘ │
              └───┬────────┬───────┘
                  │        │
       ┌──────────▼──┐  ┌──▼──────────┐  ┌─────────────┐
       │ PostgreSQL  │  │   Redis     │  │   GCS       │
       │ + PostGIS   │  │  + BullMQ   │  │ proof photos│
       └─────────────┘  └─────────────┘  └─────────────┘
                  │
       ┌──────────▼────────────────────────────────────┐
       │  External: HyperPay · Unifonic · FCM · Maps   │
       └───────────────────────────────────────────────┘
```

---

## The two dispatch models

This is the most important design decision in the system, so it is worth
stating plainly: **day and night dispatch are different algorithms**, not one
algorithm with a flag.

### Daytime — a marketplace

`DispatchService.runRound()`

```
booking becomes due (window opens in ≤45 min)
   ↓
find on-shift cleaners within 4 km whose van has enough water
   ↓
rank: proximity 50% · rating 20% · idle time 20% · water 10%
   ↓
offer to the top 1 cleaner, 45-second TTL
   ↓
accepted?  ──yes──▶ ASSIGNED (single conditional UPDATE decides the winner)
   │
   no
   ↓
round 2: 8 km radius, 3 cleaners
round 3: 15 km radius, 8 cleaners
   ↓
still nothing → escalate to a human dispatcher
```

Fairness is deliberate: `idleTime` at 20% means the cleaner who has waited
longest gets a real edge, so the nearest person does not take every job.

### Night — logistics

`NightDispatcherService.buildTonightsRoutes()`, at 21:00 Amman

```
for each zone with nightEnabled:
   ↓
collect tomorrow's 00:00–06:00 bookings
   ↓
fewer than nightMinJobs (default 3)?
   → defer them all to the morning window, refund the night surcharge,
     and TELL the customer. Silently leaving them SCHEDULED is how someone
     is left waiting at 06:00 for a van that was never coming.
   ↓
first-fit-decreasing bin-pack onto available vans
   constraints: usable water (tank − 40 L reserve), and the 06:00 wall
   (6 h − 30 min depot allowance, ~8 min travel between stops in-zone)
   ↓
optimise stop order — Google Routes API, falling back to
   nearest-neighbour + 2-opt if Maps is down or out of quota
   ↓
claim a night-certified driver (Redis lock so two zones cannot take the same person)
   ↓
write route + stop sequence onto each booking, move them to ASSIGNED
   ↓
push "Tonight's route is ready" to the driver before they sleep
```

The bin packing is FFD rather than a proper VRP solver. At ≤10 stops per van
FFD lands within a few percent of optimal in microseconds, and a real solver
would mean an external service in the critical path of the night build. If the
fleet grows past ~15 vans per zone, revisit that.

---

## Why the booking state machine is a table

`booking-state-machine.ts` declares every legal transition and who may make it.
Every status change in the entire system goes through `assertTransition`.

Without it, the failure modes are all silent: a retried webhook moves a booking
backwards, a double-tapped button double-charges, a cleaner "completes" a job
they never started. With it, those are exceptions with a clear message, and the
`booking_events` table is an append-only audit trail of who moved what and why.

`SUPER_ADMIN` is deliberately **not** a skeleton key. Forcing a booking into a
terminal state still has to be a declared edge, so the audit log always shows a
legitimate transition rather than an unexplained jump.

---

## Concurrency

Three places genuinely race, each handled differently:

| Race | Mechanism | Why this one |
|---|---|---|
| Two customers booking the last night slot in a zone | `SERIALIZABLE` transaction with bounded retry on P2034 | The capacity count must be read inside the same transaction that writes the booking |
| Two cleaners accepting the same offer | Single conditional `UPDATE ... WHERE status = 'DISPATCHING' AND cleanerId IS NULL` | Cheapest possible — the database decides, no lock held |
| Two workers building night routes after a scale-out | Redis lock with token-checked release | Cross-process, and the work is idempotent enough that a lost lock is survivable |
| Wallet double-spend | `SERIALIZABLE` + unique index on `idempotencyKey` | Money must never move twice; the unique index is the real guarantee, serialisable is the fast path |

---

## Idempotency

Jordanian mobile data drops constantly, and the apps retry aggressively. Two
layers:

1. **HTTP** — `IdempotencyInterceptor`. Mutating routes require an
   `Idempotency-Key` header; the first response is cached for 24 h and replayed
   on any repeat. In-flight duplicates get a 409 rather than a second execution.
   Failures are **not** cached — the client must be able to retry a genuine error.
2. **Domain** — every wallet ledger row and every payment carries a unique
   `idempotencyKey`. Even if the HTTP layer were bypassed entirely, the database
   refuses the second write.

The Flutter clients mint one key when a booking flow opens and reuse it for
every attempt of that same logical action, so tapping Confirm twice on a bad
connection produces exactly one booking.

---

## Data model notes

Full schema: [`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma).
Three decisions worth calling out:

**Bookings snapshot their address and vehicle.** `snapshotPlate`,
`snapshotCarLabel`, `snapshotParkingSpot`, `snapshotLat/Lng` are copied at
creation. If a customer edits their address or deletes a car, history and the
cleaner's instructions stay correct.

**The wallet balance is a cache.** `wallets.balanceFils` is denormalised;
`wallet_ledger` is the truth. A nightly reconciliation compares them and
**reports drift loudly rather than auto-correcting** — silent correction would
hide the bug that caused it.

**`booking_events` is append-only.** Never updated, never deleted. It is the
answer to "what actually happened to this booking", including the geo position
at each step.

---

## Security posture

Detail in [`06-security.md`](./06-security.md). The short version:

- **Auth**: phone + OTP for customers and cleaners; password + TOTP for staff,
  because an SMS-only factor is too weak for an account that can issue refunds.
- **Refresh tokens rotate, with reuse detection.** A replayed refresh token
  kills the entire token family.
- **Field encryption** (AES-256-GCM) on gate codes and national IDs.
- **PCI scope is SAQ-A.** Card data goes device → HyperPay directly; our servers
  never see a PAN.
- **Proof photos** are EXIF-stripped, re-encoded, checksummed, and served only
  through 10-minute signed URLs.
- **The API refuses to boot** in production with an unsafe configuration —
  wildcard CORS, a dev OTP bypass, local file storage, or Stripe as the primary
  provider.
