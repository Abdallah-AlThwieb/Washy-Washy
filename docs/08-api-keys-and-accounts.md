# What I need from you — accounts, keys and approvals

Everything below is something only you can obtain, because it needs a company
identity, a bank relationship or a paid account. I have built the code so each
one drops into a single environment variable; nothing needs restructuring when
a key arrives.

Until you supply them the platform still runs end to end in development mode:
SMS is logged instead of sent, payments run against a sandbox, maps fall back
to a local route solver, and photos are stored on disk.

---

## 1. Blocking — you cannot launch without these

### 1.1 Google Play Developer account
| | |
|---|---|
| **Cost** | US$25, one-time |
| **Where** | https://play.google.com/console/signup |
| **Time** | Identity verification takes 1–3 days for an individual, up to 2 weeks for an organisation |

Register as an **organisation**, not an individual. Play now shows the developer
name publicly, and "Washy Washy" reads very differently from a personal name on a
listing that takes payments. You will need a Jordanian commercial registration
(سجل تجاري) and a D-U-N-S number for the organisation route.

Two apps get published from one account:
- `jo.washywashy.customer` — public
- `jo.washywashy.cleaner` — **internal / closed testing track only**

> The cleaner app requests background location. If you publish it publicly,
> Google will demand a video demonstration and a prominent-disclosure review,
> and it will still likely be rejected for a consumer listing. Keep it on a
> closed track distributed to your staff — that is both easier and correct.

### 1.2 Payment gateway
| | |
|---|---|
| **Recommended** | PayTabs Jordan — https://merchant.paytabs.com |
| **Alternative** | MEPS PAY (https://www.mepspay.com), the CBJ-licensed local acquirer PayTabs itself routes through |
| **Time** | Days once your documents are in order; weeks if the company registration is not |
| **Needs** | Commercial registration, owner ID/passport, bank certificate showing account title and IBAN, a live website |

**This is the long pole. Start it first.**

> **You cannot do this as an individual.** Every card acquirer in Jordan — and
> everywhere else — onboards a *registered entity*, not a person. A commercial
> registration (سجل تجاري) and a business bank account in the same name are
> hard prerequisites, and no amount of paperwork elsewhere substitutes for
> them. If you do not have them yet, that registration is the real critical
> path for this project, not the gateway choice.

> **Correction to the original brief:** Stripe does not operate in Jordan and
> cannot settle JOD to a Jordanian entity. The code has a `STRIPE_SANDBOX`
> adapter for local testing only, and the API *refuses to boot in production*
> if you set Stripe as the primary provider.

**On HyperPay.** Their self-service signup is built around Saudi Arabia and
asks for a KSA mobile number and a KSA-shaped company identity, which is why it
is a dead end from Jordan. They do serve Jordan, but only through a sales
conversation with the regional team rather than the web form. Given PayTabs
onboards Jordan directly, is already integrated with MEPS' local rails, and
settles JOD, there is no reason to fight the HyperPay form.

**The website requirement.** A gateway's activation team opens your site before
approving you and checks for a service description, pricing in JOD, terms and
conditions, a refund/cancellation policy, a privacy policy, a delivery
timeframe, a corporate address, and a support email **on your own domain**
(a Gmail address is a common rejection). All of that is built and ready in
[`apps/website/`](../apps/website/README.md) — fill in `assets/company.js` and
deploy it.

Whichever provider you sign with, ask specifically for:
- **Recurring / standing-instruction (MIT)** enabled — without it monthly
  subscriptions cannot auto-charge and every renewal needs the customer present.
- **Apple Pay** enabled (usually a separate identifier from the card one).
- The **webhook signing or decryption key**, and which header carries it.
- Confirmation that settlement is **JOD into a Jordanian account**.

The payment layer is an adapter interface, so a new provider is a new file
next to `hyperpay.provider.ts` — nothing in booking, wallet or subscription
logic changes. Two things to check on day one, because they are where the
money bugs live:

1. **Amount format.** JOD has *three* decimals. A gateway expecting `"12.50"`
   when the amount is `"12.500"` silently charges a tenth of the total.
2. **Webhook verification.** Reject before reading any field — an unverified
   webhook is an attacker asserting that a payment succeeded.

```
PAYMENT_PRIMARY_PROVIDER=PAYTABS
PAYTABS_PROFILE_ID=
PAYTABS_SERVER_KEY=
PAYTABS_REGION=JOR
```

### 1.3 SMS gateway (OTP delivery)
| | |
|---|---|
| **Recommended** | Unifonic (https://unifonic.com) or Infobip |
| **Cost** | ~0.02–0.04 JOD per SMS in Jordan |
| **Time** | 3–7 days, mostly sender-ID registration |

Register the sender ID **WASHYWASHY** with the TRC. Without a registered alphanumeric
sender your codes arrive from a random shortcode and delivery rates drop badly.

Avoid Twilio for +962 traffic — it routes internationally, is 3–5× the price and
noticeably slower.

```
SMS_PROVIDER=unifonic
SMS_API_KEY=
SMS_SENDER_ID=WASHYWASHY
```

### 1.4 Google Cloud project
| | |
|---|---|
| **Where** | https://console.cloud.google.com |
| **Cost** | Free tier covers early volume; budget ~US$40–80/month at launch scale |

Create one project, `washywashy-production`, then enable:

| API | Used for | Notes |
|---|---|---|
| **Maps SDK for Android** | Map in both apps | |
| **Maps SDK for iOS** | Map in both apps | |
| **Routes API** | Night route optimisation | Falls back to a local solver if absent |
| **Geocoding API** | Address text from a pin | Optional |
| **Cloud SQL Admin** | Postgres | |
| **Secret Manager** | All secrets | |
| **Cloud Run** | API hosting | |
| **Artifact Registry** | Docker images | |

You need **three separate Maps keys**, each restricted — an unrestricted Maps
key that leaks is a genuine four-figure bill:

```
MAPS_API_KEY_ANDROID   # restricted to the two package names + SHA-1 fingerprints
MAPS_API_KEY_IOS       # restricted to the two bundle ids
GOOGLE_MAPS_SERVER_KEY # restricted by IP to Cloud Run, Routes + Geocoding only
```

Set a **billing budget alert at US$100/month** before you do anything else.

### 1.5 Firebase (push notifications + crash reporting)
Add Firebase to the *same* Google Cloud project — do not create a second one.

Register four apps:
- `jo.washywashy.customer` (Android + iOS)
- `jo.washywashy.cleaner` (Android + iOS)

Download and place:
- `android/app/google-services.json` in each Flutter app
- `ios/Runner/GoogleService-Info.plist` in each Flutter app

Then uncomment the two `google-services` plugin lines in each
`android/app/build.gradle.kts`.

For the API, generate a service account key (Project settings → Service
accounts) and pass it base64-encoded:

```bash
base64 -w0 service-account.json    # → FIREBASE_SERVICE_ACCOUNT_B64
```

---

## 2. Needed before public launch

### 2.1 Apple Developer Program
US$99/year, https://developer.apple.com/programs/ — only if you want iOS.
Requires the same commercial registration + D-U-N-S. **Start this early too**;
enrolment for an organisation regularly takes 2–4 weeks.

### 2.2 Domain + TLS
Register `washywashy.jo` (through a local registrar) or `washy.app`. You need it for:
- the API host (`api.washywashy.jo`)
- the admin dashboard (`admin.washywashy.jo`)
- Android App Links on shared tracking URLs (`https://washywashy.jo/track/...`)
- a privacy policy URL, which **Play requires** before you can publish

Cloud Run issues and renews the certificate automatically once the domain is
mapped.

### 2.3 Privacy policy and terms
Play will reject the listing without a live privacy policy URL. It must
disclose, honestly:
- phone number collection (authentication)
- precise location (both apps; background for the cleaner app)
- camera and photo storage (proof of completion)
- payment processing via a third party
- retention: PII erasable on request, financial records retained for the period
  Jordanian tax law requires

The API already implements the erasure side (`DELETE /api/v1/auth/account`
scrubs PII while keeping the financial ledger keyed to an opaque id).

---

## 3. Optional — improves the product, not required to launch

| Service | Why | Env var |
|---|---|---|
| **Zain Cash** | Mobile wallet; reaches customers who will not use a card online. No merchant-initiated recurring, so subscribers on it get prompted each cycle. | `ZAINCASH_MERCHANT_ID`, `ZAINCASH_SECRET`, `ZAINCASH_MERCHANT_MSISDN` |
| **eFAWATEERcom** | Jordan's national bill-payment rail. Adapter interface is in place; the adapter itself is not written yet. | — |
| **Sentry** | Backend error tracking with stack traces | `SENTRY_DSN` |
| **WhatsApp Business API** | Support channel + booking confirmations. Higher engagement than SMS in Jordan. | — |

---

## 4. Generate these yourself — do not ask anyone for them

Run this and keep the output somewhere safe. **Never commit these.**

```bash
openssl rand -base64 48   # JWT_ACCESS_SECRET
openssl rand -base64 48   # JWT_REFRESH_SECRET
openssl rand -base64 32   # HASH_PEPPER
openssl rand -hex 32      # FIELD_ENCRYPTION_KEY  (must be exactly 64 hex chars)
```

`FIELD_ENCRYPTION_KEY` encrypts customers' gate codes and access notes at rest.
**If you lose it, that data is unrecoverable** — there is no backdoor by design.
Store it in Secret Manager and nowhere else.

---

## 5. Suggested order

The dependencies between these matter more than the list itself:

```
Week 0  └─ Commercial registration + business bank account
                                                 ← EVERYTHING below waits on this

Week 1  ├─ Google Play organisation account      (blocks everything downstream)
        ├─ Domain + support@yourdomain email     (the gateway checks both)
        ├─ Deploy apps/website, fill company.js  (the gateway reads it)
        ├─ PayTabs merchant application          ← start the moment the CR exists
        └─ Google Cloud project + billing alert

Week 2  ├─ SMS gateway + WASHYWASHY sender-ID with the TRC
        └─ Firebase apps + config files

Week 3  ├─ Apple Developer (if doing iOS)
        ├─ Lawyer reviews the terms / privacy / refund pages
        └─ Deploy to staging, run the full flow on real devices

Week 4  └─ Play internal testing track, then closed beta in one Amman zone
```

---

## 6. What I could not verify in this session

Being straight with you about the limits of what I checked:

- **Docker would not start** in this environment, so I could not run the
  migrations against a live Postgres, seed the database, or boot the API and
  exercise a real request. What I *did* verify: the TypeScript compiles clean
  (`tsc --noEmit`, zero errors), the production build succeeds (`nest build`),
  and both Flutter apps pass `flutter analyze` with zero issues and their tests
  green.
- **The exact HyperPay result-code regexes** in `hyperpay.provider.ts` follow
  the documented OPPWA ranges, but you should confirm them against the
  integration guide they send you with your credentials, and test each decline
  path in their sandbox before going live.
- **Zone polygons** in the seed are bounding boxes around real Amman districts,
  good enough to develop against. Redraw them properly in the admin dashboard
  before launch — a box around Abdoun includes streets you may not want to serve.
- **Pricing** is my estimate of the Jordanian market (5–17 JOD per wash,
  24/58 JOD monthly plans). Validate against what Amman customers will actually
  pay before you print it on anything.

Run this to confirm the database layer yourself once Docker is up:

```bash
docker compose up -d postgres redis && npm run db:migrate && npm run db:seed && npm run dev:api
```
