# API reference

Base URL: `https://api.washywashy.jo/api/v1`
Interactive spec (non-production only): `GET /docs` — Swagger UI.

## Conventions

**Auth.** `Authorization: Bearer <accessToken>`. Access tokens live 15 minutes;
refresh tokens rotate on every use and live 60 days.

**Money.** Every amount is an integer count of **fils**. 1 JOD = 1000 fils.
`12500` is 12.500 JOD.

**Errors.** One shape, always:

```json
{
  "error": {
    "code": "SLOT_FROZEN",
    "message": "Changes close 6 hours before a wash. The van is already loaded for this run.",
    "details": { "freezeHours": 6, "scheduledFor": "2026-09-02T21:00:00.000Z" },
    "traceId": "01J8Z…"
  }
}
```

`message` is already localised to the caller's `Accept-Language`, so clients
should display it rather than inventing their own copy. `code` is stable and
safe to branch on. 5xx messages are deliberately generic — the detail is in the
logs under `traceId`.

**Idempotency.** Routes marked 🔑 require an `Idempotency-Key` header (8–80
chars). The first response is cached 24 h and replayed for repeats; an in-flight
duplicate returns `409 REQUEST_IN_FLIGHT`. Failures are not cached.

**Headers accepted:** `Accept-Language` (`ar` | `en`), `X-App-Version`,
`X-Device-Id`, `X-Request-Id`.

**Rate limit headers returned:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`,
`Retry-After`.

---

## Auth

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth/otp/request` | — | Returns the same shape whether or not the phone exists — deliberately not an enumeration oracle |
| POST | `/auth/otp/verify` | — | Unknown number = signup, known = login. The client never has to know which |
| POST | `/auth/staff/login` | — | Email + password + optional TOTP. The OTP route refuses staff roles outright |
| POST | `/auth/refresh` | — | Rotates. A replayed token kills the whole family |
| POST | `/auth/logout` | ✓ | Revokes the session and deny-lists the live access token |
| POST | `/auth/logout/all` | ✓ | Every device |
| GET | `/auth/me` | ✓ | Profile, vehicles, addresses, wallet, active plan — one cold-start call |
| POST | `/auth/devices` | ✓ | Register an FCM token |
| DELETE | `/auth/account` | ✓ | PDPL erasure — PII scrubbed, financial rows retained under an opaque id |

<details>
<summary><code>POST /auth/otp/request</code></summary>

```jsonc
// → 200
{ "phone": "0791234567" }

// ← 200
{
  "challengeId": "3f9a…",
  "expiresInSeconds": 300,
  "devCode": "123456"   // only when OTP_DEV_BYPASS_CODE is set; never in production
}
```
Accepts `07XXXXXXXX`, `7XXXXXXXX`, `00962…`, `+962…` — normalised server-side.
Rejects anything that is not a valid Jordanian mobile (`77`/`78`/`79` + 7 digits).
</details>

---

## Catalogue

| Method | Path | Auth |
|---|---|---|
| GET | `/catalog/packages?sizeClass=SUV` | — |
| GET | `/subscriptions/plans` | — |
| GET | `/zones` | — |
| GET | `/zones/check?lat=&lng=` | — |
| GET | `/payments/methods` | — |

`GET /zones/check` is what lets the map grey out uncovered areas *before* the
customer invests effort filling in a form.

---

## Customer assets

| Method | Path | Notes |
|---|---|---|
| GET / POST / PATCH / DELETE | `/vehicles` | Size class is inferred from make/model server-side |
| GET / POST / PATCH / DELETE | `/locations` | `parkingSpot` is **required** |
| GET | `/locations/access-notes/:bookingId` | Cleaner-only, decrypted, scoped to a live assignment |

<details>
<summary><code>POST /locations</code></summary>

```jsonc
{
  "label": "Home",
  "lat": 31.9391,
  "lng": 35.8797,
  "buildingName": "Zara Tower B",
  "parkingFloor": "B2",
  "parkingSpot": "14",           // required — this is how the cleaner finds the car
  "accessNotes": "Gate code 4471. Tell the guard it's for the car wash.",
  "hasWaterOutlet": true,
  "hasPowerOutlet": false
}
```
`accessNotes` is encrypted at rest with AES-256-GCM and is only ever decrypted
for the cleaner currently assigned to a job at that address.

Returns `400 OUT_OF_SERVICE_AREA` if the pin falls outside every active zone.
</details>

---

## Bookings

| Method | Path | Auth | |
|---|---|---|---|
| POST | `/bookings/quote` | customer | Itemised price, no commitment |
| GET | `/bookings/availability` | customer | Bookable windows for the next N days |
| POST | `/bookings` | customer | 🔑 Creates a `DRAFT` and reserves capacity |
| GET | `/bookings` | customer | Paginated, filterable by status |
| GET | `/bookings/:id` | customer | Full detail + timeline + proofs |
| POST | `/bookings/:id/cancel` | customer | Applies the fee ladder |
| GET | `/bookings/track/:token` | — | Public shareable tracking view |

<details>
<summary><code>GET /bookings/availability</code></summary>

```jsonc
// ← 200
[{
  "serviceDate": "2026-09-02",
  "dayOfWeek": 3,
  "windows": [
    { "window": "NIGHT",   "startUtc": "2026-09-01T21:00:00.000Z",
      "available": true,  "remainingSlots": 4 },
    { "window": "MORNING", "startUtc": "2026-09-02T05:00:00.000Z",
      "available": false, "remainingSlots": 0, "reason": "FULL" },
    { "window": "EVENING", "startUtc": "2026-09-02T14:00:00.000Z",
      "available": false, "remainingSlots": 0, "reason": "CUTOFF_PASSED" }
  ]
}]
```

Unavailable windows are returned **with a reason** rather than omitted.
"Fully booked" teaches the customer something about demand; a missing row just
looks broken.
</details>

<details>
<summary><code>POST /bookings</code></summary>

```jsonc
// Headers: Idempotency-Key: <stable per attempt>
{
  "vehicleId": "…", "locationId": "…", "packageId": "…",
  "window": "NIGHT",
  "serviceDate": "2026-09-02",
  "siteWaterAvailable": true,
  "promoCode": "NIGHT25",
  "customerNote": "Behind the black Kia, near the lift."
}
```

Errors worth handling explicitly:

| Code | Meaning | What the app should do |
|---|---|---|
| `PARKING_DETAIL_REQUIRED` | No spot number on the address | Send them back to the location step |
| `OUT_OF_SERVICE_AREA` | Pin outside coverage | Location step |
| `SLOT_FULL` | Zone/window at capacity | Time step |
| `WINDOW_CLOSED` | Past the booking cutoff | Time step |
| `NIGHT_NOT_AVAILABLE_IN_ZONE` | Zone opted out of nights | Time step |

The price is **recomputed server-side**; any total sent by the client is ignored.
</details>

---

## Subscriptions

| Method | Path | |
|---|---|---|
| GET | `/subscriptions/plans` | Public |
| POST | `/subscriptions` | 🔑 Creates `PENDING_PAYMENT` |
| GET | `/subscriptions` | Mine, with the next few slots |
| GET | `/subscriptions/:id/slots` | **Carries the freeze countdown** |
| PATCH | `/subscriptions/slots/:slotId` | Move one week |
| POST | `/subscriptions/slots/:slotId/skip` | Skip one week |
| POST | `/subscriptions/:id/pause` · `/resume` · `/cancel` | |

<details>
<summary><code>GET /subscriptions/:id/slots</code> — the flexibility promise</summary>

```jsonc
[{
  "id": "…",
  "scheduledFor": "2026-09-04T21:00:00.000Z",
  "window": "NIGHT",
  "status": "PLANNED",
  "isFrozen": false,
  "minutesUntilFreeze": 252,     // → "you can still change this for 4h 12m"
  "canReschedule": true
}]
```

The app recomputes the countdown locally from `scheduledFor` so it ticks live,
but the server is the authority: a `PATCH` inside the window is refused with
`SLOT_FROZEN` regardless of what the client shows.
</details>

---

## Payments

| Method | Path | |
|---|---|---|
| GET | `/payments/methods` | What is available in this market |
| POST | `/payments/checkout` | 🔑 Booking, subscription, or wallet top-up |
| POST | `/payments/:id/confirm` | After returning from 3-D Secure |
| POST | `/payments/webhooks/hyperpay` | Signature-verified, deduped |
| GET | `/wallet` | Balance + ledger |

<details>
<summary>The 3-D Secure round trip</summary>

```
POST /payments/checkout  { provider: "HYPERPAY", bookingId }
   ↓
{ paymentId, requiresAction: true, checkoutId, redirectUrl }
   ↓
app opens redirectUrl in the SYSTEM BROWSER — not a webview.
(The bank's page must visibly be the bank's page, and OTP autofill
 does not work inside a webview.)
   ↓
bank redirects → API → 302 → washy://payment/<paymentId>
   ↓
POST /payments/:id/confirm
   ↓
API asks the gateway server-to-server what actually happened.
The redirect itself is never treated as proof of payment.
```

The webhook arrives independently and settles the same payment. Both paths are
idempotent, so whichever lands first wins and the second is a no-op.
</details>

---

## Cleaner

All require the `CLEANER` role.

| Method | Path | |
|---|---|---|
| POST | `/cleaner/shift/start` · `/shift/end` | End is refused while jobs are open |
| POST | `/cleaner/ping` | Buffered in Redis, persisted ≤ every 30 s |
| GET | `/cleaner/jobs` | Active jobs + live offers + tonight's route |
| GET | `/cleaner/jobs/:id` | Full detail including parking |
| POST | `/cleaner/offers/:bookingId/accept` | 🔑 First-come wins |
| POST | `/cleaner/offers/:bookingId/decline` | |
| POST | `/cleaner/jobs/:id/en-route` · `/arrived` · `/start` | Geo-stamped |
| POST | `/cleaner/jobs/:id/complete` | 🔑 Requires both photos + dry confirmation |
| POST | `/cleaner/jobs/:id/unreachable` | Requires 10-min wait + evidence photo |

---

## Proofs

| Method | Path | |
|---|---|---|
| POST | `/proofs/bookings/:bookingId` | multipart: `file`, `kind`, `lat`, `lng` |
| GET | `/proofs/bookings/:bookingId` | Signed URLs, 10-minute expiry |
| GET | `/proofs/bookings/:bookingId/checklist` | Drives the completion gate |

`kind` ∈ `BEFORE` | `AFTER` | `PARKED_CAR` | `AREA_DRIED` | `DAMAGE_NOTE`.
Customers may only upload `PARKED_CAR`, and only before the wash starts.

Images are EXIF-stripped, re-encoded to JPEG at 1600px, and checksummed
(SHA-256). The checksum is returned so the photos hold up as dispute evidence.

---

## Admin

`DISPATCHER` or above.

| Method | Path | Role | |
|---|---|---|---|
| GET | `/admin/board` | dispatcher | Live jobs, fleet, on-shift cleaners |
| GET | `/admin/overview?days=30` | admin | Revenue, completion rate, **night share**, MRR |
| GET | `/admin/proof-compliance` | admin | Per-cleaner photo compliance |
| POST | `/admin/bookings/:id/assign` | dispatcher | Manual assignment |
| POST | `/admin/bookings/:id/redispatch` | dispatcher | Push a stuck job back through |
| POST | `/admin/bookings/:id/cancel` | dispatcher | Full refund, audited |
| POST | `/admin/night-routes/rebuild` | admin | Re-run the 21:00 build by hand |
| POST | `/admin/vans/:id/refill` | dispatcher | Record a water refill |
| POST | `/admin/zones/:id/capacity` | admin | Set the job cap |
| GET | `/admin/audit/:entityType/:entityId` | admin | Who changed what |
| POST | `/admin/wallet/reconcile` | super admin | Reports drift, never auto-corrects |

`nightShare` on the overview is the number that tells you whether the USP is
actually working.

---

## Realtime

Socket.IO at `/live`.

```js
socket.emit('track', { trackingToken });   // token IS the authorisation
socket.on('position', ({ lat, lng, heading, etaMinutes }) => …);
socket.on('status',   ({ status, etaMinutes }) => …);
```

Anonymous sockets may join a tracking room — possession of the unguessable
token is the authorisation, and the room exposes no customer PII. Staff sockets
authenticate and auto-join `ops` for the dispatcher alert feed.

**The socket is never a correctness dependency.** Both apps poll alongside it,
so a dropped connection degrades to a slightly staler map rather than a frozen
one. On Jordanian mobile data that matters.

---

## Health

| Path | |
|---|---|
| `GET /health` | Liveness. Dependency-free by design — a Cloud SQL blip must not kill healthy containers |
| `GET /health/ready` | Readiness. Checks Postgres, PostGIS and Redis with latencies |

Both sit **outside** `/api/v1`. They are excluded from the global prefix and
declared `VERSION_NEUTRAL`, so the load balancer polls `/health/ready` and never
has to be re-pointed when the API version changes.

```json
{
  "status": "ready",
  "checks": {
    "postgres": { "ok": true, "latencyMs": 2 },
    "postgis":  { "ok": true, "latencyMs": 2 },
    "redis":    { "ok": true, "latencyMs": 1 }
  }
}
```
