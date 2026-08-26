import type { Config } from 'tailwindcss';

/**
 * The dashboard shares the mobile palette so a dispatcher moving between the
 * cleaner app and the web board is not looking at two different products.
 */
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: '#2BC4F3', deep: '#0E8FBF' },
        night: '#8B7CF6',
        surface: { DEFAULT: '#0B1220', raised: '#141E32', card: '#1A2740' },
        ok: '#34D399',
        warn: '#FBBF24',
        bad: '#F87171',
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
} satisfies Config;
