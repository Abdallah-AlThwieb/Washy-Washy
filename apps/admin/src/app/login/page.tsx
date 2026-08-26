'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { api, ApiError } from '@/lib/api';

/**
 * Staff sign-in.
 *
 * Password plus optional TOTP — never SMS OTP. An SMS-only factor is too weak
 * for an account that can issue refunds and cancel other people's bookings.
 */
export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await api.login(email, password, needsMfa ? totpCode : undefined);
      router.replace('/board');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MFA_REQUIRED') {
        // Second factor is only revealed once the password is known-good, so
        // the form does not leak whether MFA is enabled for an account.
        setNeedsMfa(true);
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-surface-raised p-8"
      >
        <div className="mb-1 text-2xl font-bold text-brand">Washy Washy</div>
        <div className="mb-8 text-xs uppercase tracking-widest text-white/35">Operations</div>

        <label className="mb-4 block">
          <span className="mb-1 block text-sm text-white/60">Email</span>
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl bg-surface px-4 py-3 outline-none ring-brand focus:ring-2"
          />
        </label>

        <label className="mb-4 block">
          <span className="mb-1 block text-sm text-white/60">Password</span>
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl bg-surface px-4 py-3 outline-none ring-brand focus:ring-2"
          />
        </label>

        {needsMfa && (
          <label className="mb-4 block">
            <span className="mb-1 block text-sm text-white/60">Authenticator code</span>
            <input
              inputMode="numeric"
              maxLength={6}
              autoFocus
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-xl bg-surface px-4 py-3 text-center text-xl tracking-[0.4em] outline-none ring-brand focus:ring-2"
            />
          </label>
        )}

        {error && (
          <p className="mb-4 rounded-lg bg-bad/15 px-3 py-2 text-sm text-bad">{error}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-brand py-3 font-semibold text-surface disabled:opacity-50"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
