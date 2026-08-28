import type { Metadata } from 'next';
import { Amiri, IBM_Plex_Sans_Arabic, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';
import { Nav } from '@/components/nav';

/*
 * Self-hosted at build time rather than linked from Google. The dispatch board
 * runs in an ops room that may sit behind a restrictive network, and a font
 * that silently fails to load there would leave every figure on the board in a
 * fallback face with different digit widths.
 */
const amiri = Amiri({
  subsets: ['arabic', 'latin'],
  weight: ['400', '700'],
  variable: '--font-brand',
  display: 'swap',
});

const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Washy Washy Operations',
  description: 'Dispatch board and analytics for Washy Washy mobile car wash.',
  robots: 'noindex, nofollow',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${amiri.variable} ${plexArabic.variable} ${plexMono.variable}`}
    >
      <body className="min-h-screen font-sans">
        <Nav />
        <main className="mx-auto max-w-[1600px] px-6 py-6">{children}</main>
      </body>
    </html>
  );
}
