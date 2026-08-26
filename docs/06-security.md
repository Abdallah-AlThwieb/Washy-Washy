# Security

Washy Washy holds three categories of data that matter: **where people live and where
their car is parked**, **gate codes to their building**, and **payment
instruments**. A breach of the first two is a physical-safety problem, not just
a privacy one — the database knows that a specific car is unattended in a
specific basement at a specific hour.

That shapes the posture below.

---

## 1. Authentication

### Customers and cleaners — phone + OTP

| Control | Implementation |
|---|---|
| Codes are hashed | SHA-256 with a server-side pepper. A database dump alone does not yield live codes |
| Codes are single-use | Requesting a new one consumes every outstanding challenge for that number |
| Attempts are capped | 5 per challenge, then the challenge is dead |
| Rate limited two ways | 5/hour per phone (SMS cost), 20/hour per IP (enumeration + SMS-pumping fraud) |
| Not an enumeration oracle | The response is byte-identical whether or not the number is known |
| Codes are CSPRNG | `crypto.randomInt`, never `Math.random` |

### Staff — password + TOTP

Dashboard accounts never use SMS OTP. SIM-swap is a real attack in the region,
and an SMS-only factor is too weak for an account that can issue refunds.

This is enforced, not just a convention: `POST /auth/otp/verify` refuses any
account whose role is `DISPATCHER`, `ADMIN` or `SUPER_ADMIN` with
`STAFF_MUST_USE_PASSWORD_LOGIN`. Without that check, knowing a dispatcher's
mobile number would be enough to hold their session — which is exactly what a
SIM-swap buys an attacker.

- **Argon2id** hashing (memory-hard; GPU cracking is impractical)
- A **dummy hash is verified** when the account does not exist, so response
  timing does not reveal which emails are registered
- TOTP secrets are **AES-256-GCM encrypted at rest**
- MFA is only *revealed* after the password is known-good, so the form does not
  leak whether MFA is enabled for a given account

### Tokens

```
access token   15 min   JWT, RS/HS256, carries { sub, role, phone, sid, jti }
refresh token  60 days  opaque 48-byte random, only its SHA-256 is stored
```

**Rotation with reuse detection.** Every refresh issues a new token and revokes
the old one. If a *already-rotated* token is presented, we assume theft and
revoke **the entire token family** — every device in that lineage is signed out.
This is the standard defence against refresh-token replay, and it is the reason
the mobile clients coalesce concurrent refreshes: five parallel 401s firing five
refreshes would look exactly like an attack and log the user out for nothing.

**Immediate revocation.** Logout deny-lists the live access token's `jti` in
Redis for its remaining lifetime, so a signed-out session cannot keep working
for up to 15 minutes.

**Status is re-checked on every request** (cached 30 s). Suspending an account
takes effect immediately rather than at the next token expiry.

---

## 2. Authorisation

Three guards run in order on every request: **authenticate → authorise →
throttle**.

`CUSTOMER` and `CLEANER` are **peers, not rungs on a ladder** — a cleaner is not
a "more privileged customer" and must not inherit customer routes. Only staff
roles inherit downwards (`SUPER_ADMIN` ⊃ `ADMIN` ⊃ `DISPATCHER`).

Ownership is checked at the query, not after it. Every customer-scoped read is
`findFirst({ where: { id, userId } })` rather than fetch-then-compare, so an
IDOR attempt returns 404 and never touches another user's row.

### Gate codes are scoped to a live assignment

`accessNotesEnc` is decrypted **only** for the cleaner currently holding an
active job at that address:

```ts
where: {
  id: bookingId,
  cleaner: { userId: cleanerUserId },
  status: { in: ['ASSIGNED','EN_ROUTE','ARRIVED','IN_PROGRESS','AWAITING_PROOF'] },
}
```

A cleaner cannot browse gate codes, and the code stops being readable the moment
the job closes. It is also never included in any list payload — it requires a
deliberate, separate request that is attributable in the logs.

---

## 3. Data protection

### Encrypted at rest (field level, AES-256-GCM)
- Parking access notes / gate codes
- Cleaner national IDs
- Staff TOTP secrets

Ciphertext is versioned (`v1.<iv>.<tag>.<data>`) so the algorithm can be rotated
without a big-bang migration.

> **If `FIELD_ENCRYPTION_KEY` is lost, that data is unrecoverable.** There is no
> backdoor, by design. It lives in Secret Manager and nowhere else.

### Hashed, never stored raw
- OTP codes, refresh tokens, IP addresses — all peppered SHA-256

IPs are hashed because rate limiting needs to *distinguish* clients, not
*identify* them. The hash is sufficient for the former and useless for the latter.

### Never stored at all
- Card numbers, CVV, expiry. Card data goes **device → HyperPay** directly via
  COPYandPAY. This keeps us in **PCI-DSS SAQ-A** rather than SAQ-D, which is a
  materially different compliance burden — SAQ-A is ~20 questions, SAQ-D is
  ~300 plus quarterly scans.

### Proof photos
- **EXIF stripped and re-encoded.** A photo of someone's home should not carry
  their GPS coordinates into a bucket. The coordinates we legitimately need are
  captured separately on the `BookingProof` row where they are governed.
- Re-encoding also neutralises malformed-image exploits.
- **SHA-256 checksum** stored per object — tampering after the fact is
  detectable, which is what makes the photos usable as dispute evidence.
- **Never public.** Served only through 10-minute signed URLs.

### Log redaction
`Authorization`, `Cookie`, `Idempotency-Key`, `phone`, `code`, `password` and
`accessNotes` are redacted at the pino transport. Phone numbers are masked
(`+9627****89`) even in development SMS logs.

---

## 4. Input handling

- **Global `ValidationPipe`** with `whitelist` and `forbidNonWhitelisted` — an
  unknown property is not merely stripped, it is a 400. That closes mass-assignment.
- **Prisma parameterises everything.** The only raw SQL in the codebase is the
  PostGIS work in `ZonesService`, and every one of those queries binds its
  inputs via tagged templates — no interpolation anywhere.
- **Uploads**: MIME allowlist, 8 MB cap enforced *mid-stream* (the request is
  aborted rather than buffered), and every image is re-encoded through sharp.
- **Zone polygons** are validated with `ST_IsValid` before being stored, so a
  self-intersecting hand-drawn boundary cannot poison every later containment check.

---

## 5. Money

Four independent controls, because a payment bug is not recoverable by an
apology:

1. **The client's total is ignored.** Checkout re-quotes server-side from the
   database and charges that. A tampered request buys nothing.
2. **Idempotency at two layers.** HTTP (`Idempotency-Key`, 24 h replay cache)
   and domain (unique index on every ledger row and payment). Even if the HTTP
   layer were bypassed entirely, the database refuses the second write.
3. **Webhooks are verified before a single field is read.** An unverified
   webhook is an attacker asserting a payment succeeded. Signature failure is a
   400, full stop. Events are deduped on `(provider, externalId)`.
4. **Amount cross-check.** If the gateway reports an amount that differs from
   what we asked for, the webhook is rejected and logged as an error.

**Wallets can never go negative** — enforced in a `SERIALIZABLE` transaction
*and* by a `CHECK` constraint, because application logic can be bypassed by a
future migration script and a constraint cannot.

**The wallet balance is a cache.** `wallet_ledger` is the truth. Nightly
reconciliation compares them and **reports drift loudly rather than
auto-correcting** — silently fixing a discrepancy would hide the bug that
created it.

**Chargebacks freeze the wallet** automatically pending review.

---

## 6. Transport & platform

- **HSTS** with preload, one year.
- **Helmet** security headers; CSP in production.
- **CORS is an explicit allowlist.** A wildcard origin makes the app refuse to
  boot in production.
- **Cleartext HTTP is disabled on Android** except loopback for local dev, via
  `network_security_config.xml`. A release build talking to a plain-HTTP host
  fails rather than silently sending a bearer token in the clear.
- **Tokens live in the Keychain / Android Keystore**, never `SharedPreferences`.
- The container runs **unprivileged** (uid 1001), from a distroless-adjacent
  slim base with no compiler and no dev dependencies.
- **Workload Identity Federation** for deploys — no long-lived service-account
  JSON key in GitHub.

### The app refuses to boot on unsafe config

`loadConfiguration()` hard-fails in production if any of these are true:

- `OTP_DEV_BYPASS_CODE` is set
- `STORAGE_DRIVER=local` (not durable)
- `CORS_ORIGINS` contains `*`
- `PAYMENT_PRIMARY_PROVIDER=STRIPE_SANDBOX`
- HyperPay is primary but `HYPERPAY_ENTITY_ID` is missing

Each of these is a mistake that would otherwise be discovered in production by a
customer, and each has actually happened to someone.

---

## 7. Abuse and fraud

| Vector | Control |
|---|---|
| SMS pumping (premium-rate fraud) | Per-IP OTP limits, per-phone limits, Jordanian-mobile-only regex |
| Card testing | 10 checkouts / 10 min per user; failed payments are not cached as idempotent |
| Promo abuse | Per-user redemption cap, global cap, first-order-only flag, window restriction |
| Fake completions | Photos must be captured **in-app** — no gallery picker exists in the Cleaner app |
| Cleaner claiming an absent car | 10-minute wait enforced server-side + evidence photo required |
| Account takeover | Refresh reuse detection, immediate revocation, MFA on staff |
| Tracking-link leakage | Unguessable UUID token; the room exposes van position and status only, never customer PII |

### Geofencing is a soft flag, deliberately

A proof photo taken more than 300 m from the pinned car is **flagged for ops
review, never blocked**. Underground parking routinely kills GPS. Blocking a
legitimate completion because a basement has no signal would cost far more than
the fraud it prevents — and the cleaner would simply stop using the app
correctly.

---

## 8. Auditability

- **`booking_events`** — append-only, never updated or deleted. Every status
  change with actor, role, reason, and the geo position at that moment.
- **`audit_logs`** — every staff mutation, written **in the same transaction as
  the change**. If the audit write fails, the change rolls back. An
  unattributable admin action is worse than a failed one.
- **`webhook_events`** — every raw gateway payload retained for dispute evidence.

`SUPER_ADMIN` is deliberately **not a skeleton key**. Forcing a booking into a
terminal state still has to be a declared edge in the state machine, so the
audit trail always shows a legitimate transition rather than an unexplained jump.

---

## 9. Privacy (Jordan PDPL)

`DELETE /api/v1/auth/account` implements the right to erasure honestly:

**Scrubbed:** phone (replaced with a placeholder that satisfies the unique
constraint), email, name, avatar, password hash, TOTP secret, referral code,
address lines, building names, **access notes**, device tokens. All sessions
revoked, subscriptions cancelled.

**Retained:** bookings, payments and ledger rows — keyed only to an opaque id,
because Jordanian tax law requires financial records to be kept and orphaning
them would corrupt the ledger.

The user is told exactly this, rather than being shown a "deleted" toast that
is not quite true.

Deletion is refused while bookings are still open — a van is already routed to
that address.

---

## 10. Known gaps

Being straight about what is *not* done:

- **No WAF / bot protection** in front of Cloud Run. Cloud Armor is the obvious
  addition before public launch.
- **No pen test.** Worth one before handling real cards at volume.
- **Secret rotation is manual.** `JWT_ACCESS_SECRET_PREVIOUS` is anticipated in
  the config shape but dual-key verification is not implemented.
- **No anomaly detection** on booking patterns — a customer creating 50
  bookings across 50 addresses would be rate-limited but not flagged.
- **The Cleaner app has no jailbreak/root detection.** For an internally
  distributed staff tool this is a reasonable trade; revisit if the app is ever
  given to contractors.
