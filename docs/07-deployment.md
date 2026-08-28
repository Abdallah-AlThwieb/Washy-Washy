# Deployment

## Target

```
                        ┌──────────────────────┐
   api.washywashy.jo ───────▶│  Cloud Run           │
                        │  washy-api           │  min 1, max 20
                        │  1 vCPU / 1 GiB      │  concurrency 80
                        └────┬──────────┬──────┘
                             │          │
              ┌──────────────▼──┐   ┌───▼──────────────┐
              │  Cloud SQL      │   │  Memorystore     │
              │  Postgres 16    │   │  Redis 7         │
              │  + PostGIS      │   │  1 GB basic      │
              │  db-g1-small    │   └──────────────────┘
              └─────────────────┘
                             │
              ┌──────────────▼──────────────────────────┐
              │  Cloud Storage — washy-proofs           │
              │  private, uniform access, 2y lifecycle  │
              └─────────────────────────────────────────┘

  admin.washywashy.jo ─────▶ Cloud Run (washy-admin) or Vercel
```

**Region: `europe-west1` (Belgium).** Roughly 60–80 ms RTT to Amman, which is
the best of the available options — `me-central1` (Doha) is closer but has no
Memorystore in every tier and costs noticeably more. Latency at this level is
not the bottleneck; a night route is planned once at 21:00, not per request.

**`min-instances: 1`.** Cloud Run cold starts cost 2–4 s with Prisma's engine
warm-up. That is acceptable for a browsing customer and unacceptable for a
cleaner tapping "Arrived" in a basement with two bars of signal. One warm
instance is about US$12/month and worth it.

---

## One-time infrastructure setup

```bash
export PROJECT=washywashy-production
export REGION=europe-west1

gcloud config set project "$PROJECT"

gcloud services enable \
  run.googleapis.com sqladmin.googleapis.com redis.googleapis.com \
  secretmanager.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com vpcaccess.googleapis.com
```

### Database

```bash
gcloud sql instances create washy-db \
  --database-version=POSTGRES_16 \
  --tier=db-g1-small \
  --region="$REGION" \
  --storage-auto-increase \
  --backup-start-time=01:00 \
  --enable-point-in-time-recovery \
  --retained-backups-count=14

gcloud sql databases create washy --instance=washy-db
gcloud sql users create washy --instance=washy-db --password="$(openssl rand -base64 24)"
```

Then, connected as a superuser, once:

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

> Backups at **01:00 UTC = 04:00 Amman**, deliberately after the night shift
> ends at 06:00 local… which is 03:00 UTC. Check this against your actual
> traffic before trusting it — a backup mid-route is not fatal but it is noise
> you do not want in the p99.

### Redis

BullMQ requires `noeviction`. If Redis silently evicts a queued job, a night
route quietly never gets built:

```bash
gcloud redis instances create washy-redis \
  --size=1 --region="$REGION" \
  --redis-version=redis_7_0 \
  --redis-config maxmemory-policy=noeviction
```

Cloud Run reaches Memorystore over a Serverless VPC connector:

```bash
gcloud compute networks vpc-access connectors create washy-connector \
  --region="$REGION" --range=10.8.0.0/28
```

### Storage

```bash
gsutil mb -l "$REGION" gs://washy-proofs
gsutil uniformbucketlevelaccess set on gs://washy-proofs
gsutil iam ch -d allUsers gs://washy-proofs        # explicitly not public
gsutil lifecycle set infra/gcs-lifecycle.json gs://washy-proofs
```

Proof photos are retained **2 years** — long enough to cover any realistic
damage dispute, short enough that we are not holding photographs of people's
homes indefinitely.

### Secrets

```bash
for name in database-url redis-url jwt-access jwt-refresh field-key \
            hash-pepper gateway-merchant-id gateway-api-key gateway-webhook \
            sms-key firebase-sa maps-server-key; do
  gcloud secrets create "washy-$name" --replication-policy=automatic
done

printf '%s' "$(openssl rand -hex 32)" | \
  gcloud secrets versions add washy-field-key --data-file=-
```

### Service account — least privilege

```bash
gcloud iam service-accounts create washy-api

for role in roles/cloudsql.client \
            roles/secretmanager.secretAccessor \
            roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:washy-api@$PROJECT.iam.gserviceaccount.com" \
    --role="$role"
done
```

`storage.objectAdmin` is scoped to objects, not buckets — the API can write and
sign proof photos but cannot delete the bucket or change its IAM.

---

## Deploys

CI does this ([`.github/workflows/api.yml`](../.github/workflows/api.yml)), but
the sequence matters and is worth understanding:

```
build image → run migrations as a JOB → deploy revision with --no-traffic
            → smoke test the tagged URL → shift traffic
```

**Migrations run as a separate Cloud Run job, before the new revision takes
traffic.** Running them at container start means N instances racing the same
migration on a scale-out, which is how you get a half-applied schema.

**`--no-traffic` plus a tagged URL** means the new revision is reachable and
health-checked *before* a single customer request touches it. If
`/health/ready` never goes green, traffic never shifts and the old revision
keeps serving.

### Rollback

```bash
gcloud run services update-traffic washy-api --region=europe-west1 \
  --to-revisions=washy-api-00042-abc=100
```

Instant, because the old revision was never torn down. **Note that this does not
roll back the database** — write migrations to be backwards-compatible for one
release (add columns nullable, drop them a release later) so a code rollback is
always safe.

---

## Health checks, and why there are two

| Endpoint | Checks | Used by |
|---|---|---|
| `/health` | Nothing. Returns uptime | Container liveness |
| `/health/ready` | Postgres, PostGIS, Redis + latencies | Load balancer readiness |

Liveness is **deliberately dependency-free**. If it checked the database, a
30-second Cloud SQL failover would make Cloud Run kill every healthy container
and cold-start the entire fleet into a database that is still recovering.
Readiness pulls an instance out of rotation; liveness restarts it. Those are
very different remedies and conflating them turns a blip into an outage.

---

## Scheduled work

The cron jobs are **in-process** (`@nestjs/schedule`) and each takes a Redis
lock, so a scale-out to N instances still runs each job exactly once.

| Job | Schedule | Zone | Purpose |
|---|---|---|---|
| `build-night-routes` | 21:00 | Asia/Amman | Plan tonight's runs |
| `close-night-routes` | 07:00 | Asia/Amman | Close out, flag stragglers, restock |
| `renew-subscriptions` | 02:00 | UTC (05:00 Amman) | Monthly charges, in quiet hours |
| `dun-past-due` | :30 hourly | — | Retry failed charges |
| `hydrate-slots` | :15 hourly | — | Materialise slots into bookings |
| `lock-frozen-slots` | */10 min | — | Lock slots entering the 6 h window |

> The two night jobs pass `timeZone: 'Asia/Amman'` rather than a
> pre-converted UTC hour. Jordan is UTC+3 with no DST *today*, but it has
> changed that policy twice since 2012 and a hard-coded offset is precisely
> what nobody remembers to revisit.

> **`min-instances: 1` is load-bearing here.** If Cloud Run scales to zero,
> in-process crons do not fire. If you ever set it to 0 to save money, move
> these to Cloud Scheduler hitting authenticated endpoints instead.

---

## Mobile releases

```bash
flutter build appbundle --release \
  --build-number=$BUILD \
  --dart-define=API_BASE_URL=https://api.washywashy.jo \
  --dart-define=ENV=production \
  -Pmaps.key="$MAPS_API_KEY_ANDROID"
```

`--build-number` must strictly increase on every Play upload; CI uses
`github.run_number`, which is monotonic per repository.

### Play Console: the Location Permissions declaration

The **Cleaner app** requests `ACCESS_BACKGROUND_LOCATION`, which triggers a
mandatory review. Submit wording along these lines:

> Washy Washy Cleaner is an internal tool for employed car-wash technicians,
> distributed only to staff through a closed testing track. Background location
> is required so that the customer's live tracking of their booking continues
> to update while the technician is driving between stops with the screen off,
> and so the dispatch system can assign the nearest available van. Location is
> collected only while a technician has explicitly started a shift in the app,
> and stops entirely when the shift ends. The app shows a persistent foreground
> notification for the whole time location is being collected.

Keep this app on **internal/closed testing**. A consumer-facing listing
requesting background location will very likely be rejected, and it does not
need one — it is a staff tool.

### Customer app Data Safety form

Declare honestly:

| Data | Collected | Shared | Why |
|---|---|---|---|
| Phone number | Yes | No | Account + authentication |
| Precise location | Yes | No | Pin the wash location |
| Photos | Yes | No | Proof of completion |
| Payment info | No | — | Handled entirely by HyperPay; never reaches our servers |
| Device id | No | — | We use a random per-install id, not a hardware id |

That last row is why `AppConfig` generates its own id rather than reading
`ANDROID_ID` — Play treats persistent hardware identifiers as personal data,
and we do not need one.

---

## Monitoring — the four alerts worth having

Everything else is noise until you have these:

1. **`/health/ready` failing for > 2 min** → page someone.
2. **No night route built by 21:30 Amman** → the USP silently does not happen
   tonight, and nobody finds out until 06:00.
3. **Wallet reconciliation reports drift** → a money bug, investigate before the
   next billing run.
4. **Payment failure rate > 20% over 15 min** → the gateway is down or
   credentials expired.

```bash
gcloud logging metrics create night_route_failures \
  --description="Night route builder errors" \
  --log-filter='resource.type="cloud_run_revision"
    jsonPayload.context="NightDispatcherService" severity>=ERROR'
```

---

## Cost estimate

| Item | Monthly (USD) |
|---|---|
| Cloud Run (1 warm + bursts) | 15–30 |
| Cloud SQL `db-g1-small` + backups | 30–40 |
| Memorystore 1 GB | 25 |
| Cloud Storage + egress | 5–15 |
| Maps Platform (after free tier) | 10–50 |
| SMS at ~2 000 OTPs | 40–60 |
| **Total** | **≈ 125–220** |

Maps is the one that can surprise you. **Set a billing budget alert at
US$100/month before you deploy anything** — an unrestricted Maps key that leaks
is a genuine four-figure bill. The Routes API is only called once per night
route (not per request), and the local 2-opt fallback means a quota exhaustion
degrades route quality slightly rather than stopping the night shift.
