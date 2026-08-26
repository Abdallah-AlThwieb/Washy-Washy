-- ============================================================================
-- Washy Washy — PostGIS bootstrap
--
-- Runs BEFORE the Prisma-generated schema migration. Prisma can declare the
-- extensions but not the spatial indexes or the lat/lng → geography triggers,
-- so those live here.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ─────────────────────────────────────────────────────────────────────────────
-- Keep the geography columns in step with their lat/lng pair.
--
-- Without this, a location updated through any path that forgets to call
-- ZonesService.syncLocationGeo would silently drop out of every proximity
-- query — the booking would look fine and simply never be dispatched.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION washy_sync_geo()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.lat IS NOT NULL AND NEW.lng IS NOT NULL THEN
    NEW.geo := ST_SetSRID(ST_MakePoint(NEW.lng::float8, NEW.lat::float8), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION washy_sync_last_geo()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.last_lat IS NOT NULL AND NEW.last_lng IS NOT NULL THEN
    NEW.last_geo := ST_SetSRID(ST_MakePoint(NEW.last_lng::float8, NEW.last_lat::float8), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
