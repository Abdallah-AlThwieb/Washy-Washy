'use client';

/**
 * Admin API client.
 *
 * Deliberately thin. The dashboard is a read-heavy view over the same API the
 * mobile apps use, so there is no separate admin backend to keep in sync — and
 * every mutation goes through the audited endpoints rather than touching the
 * database directly.
 */

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

const ACCESS_KEY = 'bariq.admin.access';
const REFRESH_KEY = 'bariq.admin.refresh';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Tokens live in sessionStorage, not localStorage.
 *
 * A dispatcher console is often a shared machine in an ops room. sessionStorage
 * dies with the tab, which is the behaviour you want when someone walks away
 * from a terminal that can issue refunds.
 */
function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(ACCESS_KEY);
}

export function setTokens(access: string, refresh: string): void {
  sessionStorage.setItem(ACCESS_KEY, access);
  sessionStorage.setItem(REFRESH_KEY, refresh);
}

export function clearTokens(): void {
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

export function isSignedIn(): boolean {
  return getToken() !== null;
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  // Coalesce: five parallel widgets hitting a 401 must not fire five refreshes,
  // which the server's reuse detection would treat as a stolen token.
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = sessionStorage.getItem(REFRESH_KEY);
    if (!refreshToken) return false;

    try {
      const res = await fetch(`${BASE}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;

      const data = await res.json();
      setTokens(data.accessToken, data.refreshToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  isRetry = false,
): Promise<T> {
  const token = getToken();

  const res = await fetch(`${BASE}/api/v1${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      // Ops staff read English; customer-facing copy stays Arabic-first.
      'Accept-Language': 'en',
      ...init.headers,
    },
  });

  if (res.status === 401 && !isRetry) {
    if (await refreshTokens()) return request<T>(path, init, true);
    clearTokens();
    if (typeof window !== 'undefined') window.location.href = '/login';
    throw new ApiError('SESSION_EXPIRED', 'Your session has expired.', 401);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(
      body?.error?.code ?? `HTTP_${res.status}`,
      body?.error?.message ?? 'Request failed',
      res.status,
    );
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  // ── Auth ───────────────────────────────────────────────────────────────
  async login(email: string, password: string, totpCode?: string) {
    const res = await fetch(`${BASE}/api/v1/auth/staff/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, totpCode }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new ApiError(
        data?.error?.code ?? 'LOGIN_FAILED',
        data?.error?.message ?? 'Sign-in failed',
        res.status,
      );
    }

    setTokens(data.accessToken, data.refreshToken);
    return data.user;
  },

  logout: () => request<void>('/auth/logout', { method: 'POST' }).finally(clearTokens),

  // ── Reads ──────────────────────────────────────────────────────────────
  board: () => request<Board>('/admin/board'),
  overview: (days = 30) => request<Overview>(`/admin/overview?days=${days}`),
  proofCompliance: (days = 7) =>
    request<ProofCompliance[]>(`/admin/proof-compliance?days=${days}`),
  auditTrail: (entityType: string, entityId: string) =>
    request<AuditEntry[]>(`/admin/audit/${entityType}/${entityId}`),

  // ── Mutations (all audited server-side) ────────────────────────────────
  assign: (bookingId: string, cleanerId: string) =>
    request(`/admin/bookings/${bookingId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ cleanerId }),
    }),

  redispatch: (bookingId: string) =>
    request(`/admin/bookings/${bookingId}/redispatch`, { method: 'POST' }),

  cancelBooking: (bookingId: string, reason: string) =>
    request(`/admin/bookings/${bookingId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  rebuildNightRoutes: (serviceDate?: string) =>
    request<{ routesCreated: number; jobsAssigned: number; unassigned: number }>(
      '/admin/night-routes/rebuild',
      { method: 'POST', body: JSON.stringify({ serviceDate }) },
    ),

  refillVan: (vanId: string, litres?: number) =>
    request(`/admin/vans/${vanId}/refill`, {
      method: 'POST',
      body: JSON.stringify({ litres }),
    }),

  reconcileWallets: () =>
    request<{ checked: number; drifted: string[] }>('/admin/wallet/reconcile', {
      method: 'POST',
    }),
};

// ── Types ─────────────────────────────────────────────────────────────────

export interface Board {
  active: ActiveBooking[];
  vans: Van[];
  cleaners: Cleaner[];
  needsAttention: { id: string; reference: string; window: string; zone?: { nameEn: string } }[];
  counts: { active: number; onShift: number; vansAvailable: number; unassigned: number };
}

export interface ActiveBooking {
  id: string;
  reference: string;
  status: string;
  window: string;
  scheduledStart: string;
  etaMinutes: number | null;
  snapshotLat: string;
  snapshotLng: string;
  snapshotCarLabel: string;
  snapshotParkingFloor: string | null;
  snapshotParkingSpot: string | null;
  routeSequence: number | null;
  zone: { nameEn: string; nameAr: string } | null;
  cleaner: { id: string; user: { fullName: string | null } } | null;
  van: { code: string } | null;
}

export interface Van {
  id: string;
  code: string;
  status: string;
  capability: string;
  lastLat: string | null;
  lastLng: string | null;
  lastPingAt: string | null;
  waterRemainingL: number;
  waterCapacityL: number;
  homeZone: { nameEn: string } | null;
}

export interface Cleaner {
  id: string;
  employeeCode: string;
  lastLat: string | null;
  lastLng: string | null;
  lastPingAt: string | null;
  ratingAvg: string;
  nightShiftCertified: boolean;
  user: { fullName: string | null; phone: string };
  van: { code: string } | null;
  _count: { bookings: number };
}

export interface Overview {
  periodDays: number;
  revenueByDay: { day: string; revenueFils: number; jobs: number }[];
  totalRevenueFils: number;
  jobs: { total: number; completed: number; cancelled: number; failed: number };
  completionRate: number;
  byWindow: { window: string; jobs: number; revenueFils: number }[];
  nightShare: number;
  subscriptions: { active: number; mrrFils: number; byStatus: { status: string; count: number }[] };
  rating: { average: number; count: number };
  topZones: { zone: string; jobs: number; revenueFils: number }[];
}

export interface ProofCompliance {
  cleaner: string;
  jobs: number;
  withBoth: number;
  compliancePct: number;
}

export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  actor: { fullName: string | null; email: string | null; role: string } | null;
}

/** 12500 → "12.500 JD". Money is integer fils everywhere. */
export function formatFils(fils: number): string {
  return `${(fils / 1000).toFixed(3)} JD`;
}
