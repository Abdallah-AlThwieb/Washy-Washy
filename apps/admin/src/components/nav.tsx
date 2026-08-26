'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { api, isSignedIn } from '@/lib/api';

const LINKS = [
  { href: '/board', label: 'Board' },
  { href: '/analytics', label: 'Analytics' },
];

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Tokens live in sessionStorage, so this can only run client-side.
    if (!isSignedIn() && pathname !== '/login') {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [pathname, router]);

  if (pathname === '/login' || !ready) return null;

  return (
    <nav className="border-b border-white/10 bg-surface-raised">
      <div className="mx-auto flex max-w-[1600px] items-center gap-6 px-6 py-3">
        <span className="text-lg font-bold text-brand">Washy Washy</span>
        <span className="text-xs uppercase tracking-widest text-white/35">Operations</span>

        <div className="ml-6 flex gap-1">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`rounded-lg px-3 py-1.5 text-sm ${
                pathname === link.href
                  ? 'bg-brand font-semibold text-surface'
                  : 'text-white/65 hover:bg-white/5'
              }`}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <button
          onClick={async () => {
            await api.logout().catch(() => {});
            router.replace('/login');
          }}
          className="ml-auto text-sm text-white/50 hover:text-white"
        >
          Sign out
        </button>
      </div>
    </nav>
  );
}
