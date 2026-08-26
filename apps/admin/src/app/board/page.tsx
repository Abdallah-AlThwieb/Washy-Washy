'use client';

import { useCallback, useEffect, useState } from 'react';
import useSWR from 'swr';
import { formatDistanceToNow } from 'date-fns';

import { api, type ActiveBooking, type Board, type Cleaner, type Van } from '@/lib/api';

/**
 * The live dispatcher board.
 *
 * Built on one assumption: automation handles the normal case, and a human
 * only ever needs to see what broke. So the exception queue is at the top and
 * everything else is reference material below it.
 */
export default function BoardPage() {
  // 10s refresh. The board is glanced at continuously during a shift, so it
  // has to feel live, but a full board query is not cheap enough to poll faster.
  const { data, error, isLoading, mutate } = useSWR<Board>('board', () => api.board(), {
    refreshInterval: 10_000,
    revalidateOnFocus: true,
  });

  if (isLoading) return <Skeleton />;
  if (error) return <ErrorPanel message={(error as Error).message} onRetry={() => mutate()} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-4">
        <h1 className="text-2xl font-bold">Dispatch board</h1>
        <div className="ml-auto flex gap-3">
          <Stat label="Active" value={data.counts.active} />
          <Stat label="On shift" value={data.counts.onShift} />
          <Stat label="Vans idle" value={data.counts.vansAvailable} />
          <Stat
            label="Unassigned"
            value={data.counts.unassigned}
            tone={data.counts.unassigned > 0 ? 'bad' : 'ok'}
          />
        </div>
      </header>

      {data.needsAttention.length > 0 && (
        <AttentionQueue items={data.needsAttention} onChange={() => mutate()} />
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <JobTable bookings={data.active} onChange={() => mutate()} />
        <aside className="space-y-6">
          <FleetPanel vans={data.vans} onChange={() => mutate()} />
          <CleanerPanel cleaners={data.cleaners} />
        </aside>
      </div>
    </div>
  );
}

// ── Exception queue ─────────────────────────────────────────────────────────

function AttentionQueue({
  items,
  onChange,
}: {
  items: Board['needsAttention'];
  onChange: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const redispatch = useCallback(
    async (id: string) => {
      setBusy(id);
      try {
        await api.redispatch(id);
        onChange();
      } finally {
        setBusy(null);
      }
    },
    [onChange],
  );

  return (
    <section className="rounded-2xl border border-bad/40 bg-bad/10 p-5">
      <h2 className="mb-3 flex items-center gap-2 font-semibold text-bad">
        <span aria-hidden>⚠</span>
        Needs attention ({items.length})
      </h2>
      <p className="mb-4 text-sm text-white/60">
        These jobs exhausted every automatic dispatch round. They will not be
        picked up again without a manual assignment.
      </p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-3 rounded-xl bg-surface-card px-4 py-3"
          >
            <code className="font-mono text-sm">{item.reference}</code>
            <span className="text-sm text-white/60">
              {item.zone?.nameEn ?? 'Unknown zone'} · {item.window}
            </span>
            <button
              onClick={() => redispatch(item.id)}
              disabled={busy === item.id}
              className="ml-auto rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-surface disabled:opacity-50"
            >
              {busy === item.id ? 'Retrying…' : 'Re-dispatch'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ── Jobs ────────────────────────────────────────────────────────────────────

function JobTable({
  bookings,
  onChange,
}: {
  bookings: ActiveBooking[];
  onChange: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'night' | 'day'>('all');

  const visible = bookings.filter((b) =>
    filter === 'all' ? true : filter === 'night' ? b.window === 'NIGHT' : b.window !== 'NIGHT',
  );

  return (
    <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
      <div className="mb-4 flex items-center gap-3">
        <h2 className="font-semibold">Active jobs</h2>
        <div className="ml-auto flex gap-1 rounded-lg bg-surface p-1">
          {(['all', 'night', 'day'] as const).map((key) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded-md px-3 py-1 text-sm capitalize ${
                filter === key ? 'bg-brand text-surface font-semibold' : 'text-white/60'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-white/50">Nothing running right now.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-white/40">
              <tr>
                <th className="pb-2">Ref</th>
                <th className="pb-2">Car / spot</th>
                <th className="pb-2">Zone</th>
                <th className="pb-2">Cleaner</th>
                <th className="pb-2">Status</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {visible.map((b) => (
                <tr key={b.id} className="align-top">
                  <td className="py-3">
                    <code className="font-mono text-xs">{b.reference}</code>
                    {b.routeSequence != null && (
                      <span className="ml-2 rounded bg-night/25 px-1.5 py-0.5 text-xs text-night">
                        stop {b.routeSequence}
                      </span>
                    )}
                  </td>
                  <td className="py-3">
                    <div>{b.snapshotCarLabel}</div>
                    <div className="text-xs text-brand">
                      {[b.snapshotParkingFloor, b.snapshotParkingSpot]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td className="py-3 text-white/70">{b.zone?.nameEn ?? '—'}</td>
                  <td className="py-3 text-white/70">
                    {b.cleaner?.user.fullName ?? <span className="text-warn">unassigned</span>}
                    {b.van && <div className="text-xs text-white/40">{b.van.code}</div>}
                  </td>
                  <td className="py-3">
                    <StatusPill status={b.status} />
                    {b.etaMinutes != null && (
                      <div className="mt-1 text-xs text-white/40">ETA {b.etaMinutes}m</div>
                    )}
                  </td>
                  <td className="py-3 text-right">
                    <CancelButton bookingId={b.id} reference={b.reference} onDone={onChange} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CancelButton({
  bookingId,
  reference,
  onDone,
}: {
  bookingId: string;
  reference: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <button
      disabled={busy}
      onClick={async () => {
        // A reason is mandatory: this is a full refund and it lands in the
        // audit log, so "why" has to be answerable months later.
        const reason = window.prompt(`Cancel ${reference} with a full refund.\n\nReason:`);
        if (!reason?.trim()) return;

        setBusy(true);
        try {
          await api.cancelBooking(bookingId, reason.trim());
          onDone();
        } catch (e) {
          window.alert((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
      className="rounded-lg border border-bad/50 px-2.5 py-1 text-xs text-bad disabled:opacity-40"
    >
      Cancel
    </button>
  );
}

// ── Fleet ───────────────────────────────────────────────────────────────────

function FleetPanel({ vans, onChange }: { vans: Van[]; onChange: () => void }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
      <h2 className="mb-4 font-semibold">Fleet</h2>
      <ul className="space-y-3">
        {vans.map((van) => {
          const pct = van.waterCapacityL ? van.waterRemainingL / van.waterCapacityL : 0;
          // Water, not battery or signal, is what strands a van mid-route.
          const low = pct < 0.2;

          return (
            <li key={van.id} className="rounded-xl bg-surface-card p-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{van.code}</span>
                <span className="text-xs text-white/50">{van.status}</span>
                {low && (
                  <button
                    onClick={async () => {
                      await api.refillVan(van.id);
                      onChange();
                    }}
                    className="ml-auto rounded-md bg-warn/20 px-2 py-1 text-xs text-warn"
                  >
                    Mark refilled
                  </button>
                )}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full ${low ? 'bg-warn' : 'bg-brand'}`}
                  style={{ width: `${Math.round(pct * 100)}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between text-xs text-white/50">
                <span>
                  {van.waterRemainingL} / {van.waterCapacityL} L
                </span>
                <span>≈ {Math.floor(van.waterRemainingL / 18)} washes</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CleanerPanel({ cleaners }: { cleaners: Cleaner[] }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
      <h2 className="mb-4 font-semibold">On shift ({cleaners.length})</h2>
      {cleaners.length === 0 ? (
        <p className="text-sm text-white/50">Nobody is on shift.</p>
      ) : (
        <ul className="space-y-3">
          {cleaners.map((c) => {
            const stale =
              c.lastPingAt != null &&
              Date.now() - new Date(c.lastPingAt).getTime() > 10 * 60_000;

            return (
              <li key={c.id} className="flex items-center gap-3 rounded-xl bg-surface-card p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{c.user.fullName ?? c.employeeCode}</div>
                  <div className="text-xs text-white/50">
                    {c.van?.code ?? 'no van'} · ★ {Number(c.ratingAvg).toFixed(1)} ·{' '}
                    {c._count.bookings} active
                    {c.nightShiftCertified && <span className="ml-1 text-night">· night</span>}
                  </div>
                </div>
                {/* A stale ping means the phone is asleep or out of coverage —
                    dispatch will skip them, so ops needs to see it. */}
                {stale && (
                  <span
                    title={`Last ping ${formatDistanceToNow(new Date(c.lastPingAt!))} ago`}
                    className="rounded bg-warn/20 px-2 py-0.5 text-xs text-warn"
                  >
                    stale
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ── Bits ────────────────────────────────────────────────────────────────────

function Stat({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  tone?: 'neutral' | 'ok' | 'bad';
}) {
  const colour = tone === 'bad' ? 'text-bad' : tone === 'ok' ? 'text-ok' : 'text-white';
  return (
    <div className="rounded-xl bg-surface-raised px-4 py-2 text-center">
      <div className={`text-xl font-bold ${colour}`}>{value}</div>
      <div className="text-xs text-white/50">{label}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'IN_PROGRESS' || status === 'ARRIVED'
      ? 'bg-brand/20 text-brand'
      : status === 'DISPATCHING'
        ? 'bg-warn/20 text-warn'
        : 'bg-white/10 text-white/70';

  return (
    <span className={`rounded px-2 py-0.5 text-xs ${tone}`}>{status.replaceAll('_', ' ')}</span>
  );
}

function Skeleton() {
  return (
    <div className="space-y-4">
      {[...Array(4)].map((_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface-raised" />
      ))}
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-2xl border border-bad/40 bg-bad/10 p-6">
      <p className="mb-3 text-bad">{message}</p>
      <button onClick={onRetry} className="rounded-lg bg-brand px-4 py-2 text-sm text-surface">
        Retry
      </button>
    </div>
  );
}
