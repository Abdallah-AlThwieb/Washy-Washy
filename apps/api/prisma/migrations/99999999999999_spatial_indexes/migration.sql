-- ============================================================================
-- Washy Washy — spatial indexes and geo triggers
--
-- Runs AFTER the Prisma-generated tables exist. Everything here is idempotent
-- so a re-run during a rollback/replay is safe.
-- ============================================================================

-- ── Attach the sync triggers ────────────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_saved_locations_geo ON saved_locations;
CREATE TRIGGER trg_saved_locations_geo
  BEFORE INSERT OR UPDATE OF lat, lng ON saved_locations
  FOR EACH ROW EXECUTE FUNCTION washy_sync_geo();

DROP TRIGGER IF EXISTS trg_cleaner_profiles_geo ON cleaner_profiles;
CREATE TRIGGER trg_cleaner_profiles_geo
  BEFORE INSERT OR UPDATE OF last_lat, last_lng ON cleaner_profiles
  FOR EACH ROW EXECUTE FUNCTION washy_sync_last_geo();

DROP TRIGGER IF EXISTS trg_vans_geo ON vans;
CREATE TRIGGER trg_vans_geo
  BEFORE INSERT OR UPDATE OF last_lat, last_lng ON vans
  FOR EACH ROW EXECUTE FUNCTION washy_sync_last_geo();

-- ── Spatial indexes ─────────────────────────────────────────────────────────
-- GiST is what makes ST_DWithin and ST_Contains sub-millisecond instead of a
-- full scan. The dispatcher runs findNearbyCleaners on every offer round.

CREATE INDEX IF NOT EXISTS idx_zones_boundary       ON zones          USING GIST (boundary);
CREATE INDEX IF NOT EXISTS idx_locations_geo        ON saved_locations USING GIST (geo);
CREATE INDEX IF NOT EXISTS idx_cleaners_last_geo    ON cleaner_profiles USING GIST (last_geo);
CREATE INDEX IF NOT EXISTS idx_vans_last_geo        ON vans           USING GIST (last_geo);

-- ── Partial indexes for the hot dispatch paths ──────────────────────────────
-- Only on-shift cleaners are ever queried, so indexing the rest is waste.

CREATE INDEX IF NOT EXISTS idx_cleaners_on_shift
  ON cleaner_profiles (last_ping_at DESC)
  WHERE is_on_shift = true;

CREATE INDEX IF NOT EXISTS idx_bookings_dispatchable
  ON bookings (scheduled_start, zone_id)
  WHERE status IN ('SCHEDULED', 'DISPATCHING') AND cleaner_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_night_unrouted
  ON bookings (zone_id, scheduled_start)
  WHERE time_window = 'NIGHT' AND status = 'SCHEDULED' AND night_route_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_offers_open
  ON dispatch_offers (expires_at)
  WHERE accepted_at IS NULL AND declined_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_slots_pending
  ON subscription_slots (scheduled_for)
  WHERE status = 'PLANNED' AND booking_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_billable
  ON subscriptions (next_billing_at)
  WHERE status IN ('ACTIVE', 'PAST_DUE');

-- ── Trigram index for admin search ──────────────────────────────────────────
-- Lets the dispatcher find "camry" or a partial plate without a full scan.

CREATE INDEX IF NOT EXISTS idx_bookings_reference_trgm
  ON bookings USING GIN (reference gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_bookings_car_label_trgm
  ON bookings USING GIN (snapshot_car_label gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_vehicles_plate_trgm
  ON vehicles USING GIN (plate_number gin_trgm_ops);

-- ── Backfill geography for any rows that predate the triggers ───────────────

UPDATE saved_locations
SET geo = ST_SetSRID(ST_MakePoint(lng::float8, lat::float8), 4326)::geography
WHERE geo IS NULL AND lat IS NOT NULL AND lng IS NOT NULL;

UPDATE cleaner_profiles
SET last_geo = ST_SetSRID(ST_MakePoint(last_lng::float8, last_lat::float8), 4326)::geography
WHERE last_geo IS NULL AND last_lat IS NOT NULL AND last_lng IS NOT NULL;

UPDATE vans
SET last_geo = ST_SetSRID(ST_MakePoint(last_lng::float8, last_lat::float8), 4326)::geography
WHERE last_geo IS NULL AND last_lat IS NOT NULL AND last_lng IS NOT NULL;

-- ── Data-integrity constraints Prisma cannot express ────────────────────────

ALTER TABLE wallets           DROP CONSTRAINT IF EXISTS chk_wallet_non_negative;
ALTER TABLE wallets           ADD  CONSTRAINT chk_wallet_non_negative CHECK (balance_fils >= 0);

ALTER TABLE bookings          DROP CONSTRAINT IF EXISTS chk_booking_total_non_negative;
ALTER TABLE bookings          ADD  CONSTRAINT chk_booking_total_non_negative CHECK (total_fils >= 0);

ALTER TABLE bookings          DROP CONSTRAINT IF EXISTS chk_booking_window_order;
ALTER TABLE bookings          ADD  CONSTRAINT chk_booking_window_order CHECK (scheduled_end > scheduled_start);

ALTER TABLE wallet_ledger     DROP CONSTRAINT IF EXISTS chk_ledger_positive;
ALTER TABLE wallet_ledger     ADD  CONSTRAINT chk_ledger_positive CHECK (amount_fils > 0);

ALTER TABLE vans              DROP CONSTRAINT IF EXISTS chk_van_water;
ALTER TABLE vans              ADD  CONSTRAINT chk_van_water
  CHECK (water_remaining_l >= 0 AND water_remaining_l <= water_capacity_l);

ALTER TABLE reviews           DROP CONSTRAINT IF EXISTS chk_review_rating;
ALTER TABLE reviews           ADD  CONSTRAINT chk_review_rating CHECK (rating BETWEEN 1 AND 5);
