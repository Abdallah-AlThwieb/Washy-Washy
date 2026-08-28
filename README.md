# Washy Washy

**Mobile car wash for Jordan.** We come to where the car is already parked and
wash it there — including overnight, between midnight and 6 AM, while the owner
is asleep.

```
apps/
  api/            NestJS + Fastify + Prisma        the whole backend
  customer_app/   Flutter                          iOS + Android
  cleaner_app/    Flutter                          technician / van app
  admin/          Next.js 15                       dispatcher + analytics
  website/        static HTML                      public site + legal pages
docs/                                              architecture, rules, keys
infra/                                             Terraform, GCS lifecycle
```

---

## Run it locally

```bash
npm install
docker compose up -d postgres redis minio
cd apps/api && cp .env.example .env
npm run prisma:generate && npm run prisma:migrate && npm run prisma:seed
npm run start:dev
```

Then `curl localhost:8080/health/ready` — `postgres`, `postgis` and `redis`
should all report green. Swagger is at `/docs`; the seeded dashboard login is
`admin@washywashy.jo` / `ChangeMe!Washy2026`.

**Ports.** Compose publishes Postgres on **5433** and Redis on **6380**, not
their defaults — a locally-installed Postgres holds 5432 on most machines and
silently wins the bind, which sends `DATABASE_URL` to the wrong server with a
confusing auth error. Override with `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT`.
The API itself defaults to 8080; if something else already has it (Adobe ships
a service that does), set `PORT` in `.env`.

`OTP_DEV_BYPASS_CODE=123456` in `.env` makes every OTP that code, so you never
need an SMS gateway to develop against. Staff accounts are exempt — they must
go through `POST /auth/staff/login` with a password.

```bash
cd apps/admin && npm run dev                         # :3000
cd apps/customer_app && flutter run                  # emulator hits 10.0.2.2:8080
```

---

## What is actually built

**Backend** — 17 modules. Phone/OTP auth with rotating refresh tokens and reuse
detection, a booking state machine with declared transitions, dual dispatch
(marketplace by day, batched routes by night), subscriptions with the 6-hour
freeze rule, a pluggable payment layer, double-entry wallet, proof-of-completion
pipeline, and an audited admin surface.

**Customer app** — Arabic-first, RTL, follows the device theme. Five-step booking flow,
live tracking over Socket.IO with polling fallback, subscription management with
a live freeze countdown, before/after photo gallery.

**Cleaner app** — Dark-only, one-thumb operation. Shift toggle with water
budget, offer accept/decline, job flow gated by the state machine, in-app camera
for proof capture, night route with stop ordering.

**Admin** — Live dispatch board built around an exception queue, fleet water
levels, analytics keyed on **night share** rather than revenue.

---

## The three decisions that shaped everything

**1. Day and night dispatch are different algorithms, not one with a flag.**
By day it is a marketplace: offer a job to the nearest cleaner, 45-second TTL,
widen the radius if nobody takes it. At night nobody is awake to accept
anything, so routes are planned at 21:00 — bin-packed against tank capacity and
the 06:00 wall, stop order optimised, handed to a night-certified driver as a
fixed run.

**2. A GPS pin does not find a car. It finds a building.** In an Amman tower
with three basement levels and 400 cars, the floor and spot number *are* the
address. `parkingSpot` is a required field, it is rendered at display size on
the cleaner's screen, and a booking is refused without it.

**3. Stripe does not work in Jordan.** *(This corrects the original brief.)*
Stripe cannot settle JOD to a Jordanian entity. The payment layer is an adapter
interface — `IPaymentProvider` with wallet, cash and Zain Cash implementations
alongside the card acquirer — so the acquirer is a single file, not a rewrite.
**PayTabs Jordan** is the current recommendation; it settles JOD, rides MEPS'
local rails, and unlike HyperPay it onboards Jordan through the normal signup.
The API *refuses to boot in production* with Stripe as the primary provider.

There is a fourth that runs through all of it: **the binding constraint is a
400-litre tank, not server capacity.** A van does ~22 washes before it must
return to depot, which is why water shows up in dispatch ranking, in route
packing, in the cleaner's home screen and on the dispatcher's fleet panel.

---

## Verification status

| | |
|---|---|
| API typecheck (`tsc --noEmit`) | 0 errors |
| API lint (`eslint --max-warnings 0`) | clean |
| API unit tests | 37 passing |
| API production build (`nest build`) | builds |
| Migrations against a real PostGIS 16 | 3 applied |
| Seed | 12 zones, 4 packages, 3 vans, staff + cleaners |
| Customer app (`flutter analyze`) | 0 issues, tests pass |
| Cleaner app (`flutter analyze`) | 0 issues, tests pass |
| Admin (`tsc`, `eslint`, `next build`) | clean, 5 routes |
| `GET /health/ready` | postgres, postgis, redis all green |

Exercised end to end against a live stack: phone/OTP login, catalog, zone
containment (`ST_Contains`), saved location with the geo trigger firing,
vehicle creation, slot availability across all four windows, priced quotes for
day and night, booking creation, cleaner shift start, staff password login and
the admin analytics queries.

**Not yet exercised:** a real card payment (needs live gateway credentials), the
21:00 night-route build against a realistic job volume, push delivery (needs a
Firebase service account), and either mobile app on a physical device.

---

## Documentation

| | |
|---|---|
| [Architecture](docs/01-architecture.md) | Stack rationale, the two dispatch models, concurrency, idempotency |
| [Data model](apps/api/prisma/schema.prisma) | 25 models, commented |
| [API reference](docs/03-api.md) | Every endpoint, error codes, the 3-D Secure round trip |
| [Business rules](docs/04-business-rules.md) | Cancellation ladder, the 6-hour freeze, pricing, dispatch weights |
| [User journeys](docs/05-user-journeys.md) | Annotated wireframes for all three apps |
| [Security](docs/06-security.md) | Auth, encryption, PCI scope, PDPL erasure, known gaps |
| [Deployment](docs/07-deployment.md) | GCP setup, release flow, Play Console declarations, costs |
| [Design system](docs/design-system.html) | The matte palette, the mark, the type, and the contrast rules that constrain them |
| [Public site](apps/website/README.md) | The legal pages a payment gateway checks before it activates your account |
| **[What I need from you](docs/08-api-keys-and-accounts.md)** | **Accounts, API keys, approvals — start with the payment gateway, it has the longest lead time** |

---

## Money is integer fils

1 JOD = 1000 fils. Every amount in the database, the API and both apps is an
integer count of fils. A float never touches a price. JOD being a three-decimal
currency is a real source of bugs — a gateway expecting `"12.50"` when the
amount is `"12.500"` silently charges a tenth of the total — so the conversion
lives in exactly one place per adapter.

---

## Immediate next steps

1. **Register the company.** No card acquirer anywhere onboards an individual —
   a commercial registration (سجل تجاري) and a business bank account in the same
   name are hard prerequisites, and every other item here waits behind them.
2. Fill in [`apps/website/assets/company.js`](apps/website/assets/company.js) and
   deploy [`apps/website/`](apps/website/README.md). The gateway's activation
   team opens your site and checks for the terms, refund and privacy pages, a
   corporate address and a support email on your own domain before they approve
   you. Every page shows a red banner until the placeholders are filled.
3. Apply to **PayTabs Jordan** — see
   [`docs/08-api-keys-and-accounts.md`](docs/08-api-keys-and-accounts.md).
   Whatever provider you sign with drops into the same adapter interface.
4. Redraw the zone polygons properly in the admin dashboard. The seeded ones are
   bounding boxes around real Amman districts — fine to develop against, but a
   box around Abdoun includes streets you may not want to serve.
5. Validate the pricing. 5-17 JOD per wash and 24/58 JOD monthly plans are my
   estimate of the market, not researched fact.
6. Change the seeded staff password before anyone else can reach the dashboard,
   and turn on TOTP for it.
