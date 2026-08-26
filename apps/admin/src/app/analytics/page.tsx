'use client';

import { useState } from 'react';
import useSWR from 'swr';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { api, formatFils, type Overview, type ProofCompliance } from '@/lib/api';

/**
 * Business analytics.
 *
 * The headline metric is deliberately **night share** rather than revenue.
 * Revenue tells you the business is working; night share tells you whether the
 * thing that differentiates it is working. If night share collapses, Washy Washy is
 * just another car wash that comes to you.
 */
export default function AnalyticsPage() {
  const [days, setDays] = useState(30);

  const { data, isLoading } = useSWR<Overview>(['overview', days], () => api.overview(days), {
    refreshInterval: 60_000,
  });
  const { data: compliance } = useSWR<ProofCompliance[]>('compliance', () =>
    api.proofCompliance(7),
  );

  if (isLoading || !data) {
    return <div className="h-96 animate-pulse rounded-2xl bg-surface-raised" />;
  }

  const revenueSeries = data.revenueByDay.map((d) => ({
    day: d.day.slice(5),
    revenue: d.revenueFils / 1000,
    jobs: d.jobs,
  }));

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <h1 className="text-2xl font-bold">Analytics</h1>
        <div className="ml-auto flex gap-1 rounded-lg bg-surface-raised p-1">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className={`rounded-md px-3 py-1 text-sm ${
                days === d ? 'bg-brand font-semibold text-surface' : 'text-white/60'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </header>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Kpi label="Revenue" value={formatFils(data.totalRevenueFils)} />
        <Kpi
          label="Night share"
          value={`${data.nightShare}%`}
          tone="night"
          hint="Share of completed washes done on the 12–6 AM shift. This is the USP metric."
        />
        <Kpi
          label="Completion rate"
          value={`${data.completionRate}%`}
          tone={data.completionRate >= 90 ? 'ok' : 'warn'}
        />
        <Kpi label="MRR" value={formatFils(data.subscriptions.mrrFils)} hint={`${data.subscriptions.active} active plans`} />
        <Kpi
          label="Rating"
          value={data.rating.count ? `★ ${data.rating.average.toFixed(2)}` : '—'}
          hint={`${data.rating.count} reviews`}
        />
      </div>

      <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
        <h2 className="mb-4 font-semibold">Revenue (JOD)</h2>
        <ResponsiveContainer width="100%" height={260}>
          <AreaChart data={revenueSeries}>
            <defs>
              <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2BC4F3" stopOpacity={0.5} />
                <stop offset="100%" stopColor="#2BC4F3" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#ffffff12" />
            <XAxis dataKey="day" stroke="#ffffff55" fontSize={12} />
            <YAxis stroke="#ffffff55" fontSize={12} />
            <Tooltip
              contentStyle={{
                background: '#1A2740',
                border: '1px solid #ffffff20',
                borderRadius: 12,
              }}
            />
            <Area
              type="monotone"
              dataKey="revenue"
              stroke="#2BC4F3"
              strokeWidth={2}
              fill="url(#rev)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
          <h2 className="mb-1 font-semibold">Jobs by window</h2>
          <p className="mb-4 text-sm text-white/50">
            Night is highlighted — it should be the tallest bar for the strategy to hold.
          </p>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.byWindow}>
              <CartesianGrid strokeDasharray="3 3" stroke="#ffffff12" />
              <XAxis dataKey="window" stroke="#ffffff55" fontSize={12} />
              <YAxis stroke="#ffffff55" fontSize={12} />
              <Tooltip
                contentStyle={{
                  background: '#1A2740',
                  border: '1px solid #ffffff20',
                  borderRadius: 12,
                }}
              />
              <Bar dataKey="jobs" radius={[8, 8, 0, 0]}>
                {data.byWindow.map((entry) => (
                  <Cell
                    key={entry.window}
                    fill={entry.window === 'NIGHT' ? '#8B7CF6' : '#2BC4F3'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </section>

        <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
          <h2 className="mb-1 font-semibold">Proof compliance (7 days)</h2>
          <p className="mb-4 text-sm text-white/50">
            Before + after photos on completed jobs. Anything under 100% is a job
            we cannot defend in a damage dispute.
          </p>
          {!compliance?.length ? (
            <p className="py-8 text-center text-sm text-white/40">No completed jobs yet.</p>
          ) : (
            <ul className="space-y-2">
              {compliance.map((row) => (
                <li key={row.cleaner} className="flex items-center gap-3 text-sm">
                  <span className="w-40 truncate">{row.cleaner}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full ${row.compliancePct === 100 ? 'bg-ok' : 'bg-warn'}`}
                      style={{ width: `${row.compliancePct}%` }}
                    />
                  </div>
                  <span
                    className={`w-24 text-right ${
                      row.compliancePct === 100 ? 'text-ok' : 'text-warn'
                    }`}
                  >
                    {row.compliancePct}% ({row.withBoth}/{row.jobs})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-white/10 bg-surface-raised p-5">
        <h2 className="mb-4 font-semibold">Top zones</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-white/40">
            <tr>
              <th className="pb-2">Zone</th>
              <th className="pb-2">Jobs</th>
              <th className="pb-2 text-right">Revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {data.topZones.map((z) => (
              <tr key={z.zone}>
                <td className="py-2">{z.zone}</td>
                <td className="py-2 text-white/70">{z.jobs}</td>
                <td className="py-2 text-right">{formatFils(z.revenueFils)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'ok' | 'warn' | 'night';
}) {
  const colour = {
    default: 'text-white',
    ok: 'text-ok',
    warn: 'text-warn',
    night: 'text-night',
  }[tone];

  return (
    <div className="rounded-2xl border border-white/10 bg-surface-raised p-5">
      <div className="text-xs uppercase tracking-wide text-white/40">{label}</div>
      <div className={`mt-2 text-2xl font-bold ${colour}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-white/45">{hint}</div>}
    </div>
  );
}
