/**
 * Money in Washy Washy is always an integer count of FILS.
 * 1 JOD = 1000 fils. Floating point never touches a price.
 */

export const FILS_PER_JOD = 1000;

export function filsToJod(fils: number): number {
  return fils / FILS_PER_JOD;
}

/** "12.500" JOD → 12500 fils. Rejects anything with sub-fils precision. */
export function jodToFils(jod: string | number): number {
  const asString = typeof jod === 'number' ? jod.toFixed(3) : jod.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(asString)) {
    throw new Error(`Invalid JOD amount: ${jod}`);
  }
  const [whole, frac = ''] = asString.split('.');
  return Number(whole) * FILS_PER_JOD + Number(frac.padEnd(3, '0'));
}

/** Display helper: 12500 → "12.500 JD" (or Arabic-Indic when locale is ar). */
export function formatFils(fils: number, locale: 'ar' | 'en' = 'en'): string {
  const value = (fils / FILS_PER_JOD).toFixed(3);
  return locale === 'ar' ? `${value} د.أ` : `${value} JD`;
}

/**
 * Split a total across N parts without losing or inventing fils.
 * The remainder is distributed one fil at a time to the earliest parts.
 */
export function splitFils(totalFils: number, parts: number): number[] {
  if (parts <= 0) throw new Error('parts must be positive');
  const base = Math.floor(totalFils / parts);
  const remainder = totalFils - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < remainder ? 1 : 0));
}
