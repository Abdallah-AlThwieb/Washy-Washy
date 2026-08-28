import type { Config } from 'tailwindcss';

/**
 * The dashboard shares the mobile palette so a dispatcher moving between the
 * cleaner app and the web board is not looking at two different products.
 *
 * That palette is matte: a warm neutral family — espresso and card brown on the
 * dark end, limestone tile on the light — with antique gold as the only accent.
 * Nothing here glows or gradients. Keep these values in sync with
 * `customer_app/lib/core/theme/app_theme.dart` and `cleaner_app/lib/core/theme.dart`.
 */
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Gold, in three weights. `lit` is the only one legible on espresso;
        // `ink` is the only one legible on tile. Picking the wrong one is the
        // easiest way to ship unreadable text, so they are named for where
        // they go rather than for how bright they are.
        gold: { lit: '#C9A961', DEFAULT: '#A88742', ink: '#7A5F26' },

        // `brand` is the accent as the dashboard markup already spells it.
        // Every `bg-brand` in this app is paired with `text-surface`, which
        // puts espresso on gold at 7.9:1 — so it points at the lit gold, and
        // must keep doing so. Pointing it at #A88742 would drop those buttons
        // to 5.6:1 and `text-brand` on espresso to unreadable.
        brand: { DEFAULT: '#C9A961', deep: '#A88742' },

        // Dark surfaces — the ops room runs on these.
        surface: {
          DEFAULT: '#1A1815', // espresso
          raised: '#232019',
          card: '#2E2A22',
          edge: '#3A342A',
        },

        // The tile ramp, for print views and anything on a light ground.
        tile: {
          chalk: '#FBF8F3',
          bone: '#F4EFE6',
          DEFAULT: '#EAE3D7',
          sand: '#DED5C6',
          greige: '#CFC5B3',
          stone: '#C3BDB2',
        },

        ink: { DEFAULT: '#2A2622', 2: '#4A443C', 3: '#6B6459' },
        parchment: '#EDE7DA', // body text on dark
        ash: '#B8B4AC',
        slate: '#8E8A83',

        // Semantics stay in the earth family rather than reaching for the
        // stock traffic-light ramp.
        ok: '#7E9B71',
        warn: '#D09A47',
        bad: '#C2695A',

        // The night shift is the brand, not an exception to it.
        night: '#C9A961',
      },
      fontFamily: {
        // Amiri carries the brand and every number; Plex Arabic does the
        // reading. Both are self-hosted via next/font in `layout.tsx`, which
        // is what sets these CSS variables on <html>.
        brand: ['var(--font-brand)', 'Georgia', 'serif'],
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        // Matte wants a cut edge, not a soft one.
        DEFAULT: '4px',
        md: '4px',
        lg: '4px',
        xl: '4px',
      },
      boxShadow: {
        // A matte surface does not cast a soft blurred glow. Hairlines do the
        // work elevation would, so there is exactly one shadow and it is faint.
        matte: '0 1px 0 0 rgba(0,0,0,.28)',
      },
    },
  },
  plugins: [],
} satisfies Config;
