import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';

/**
 * AES-256-GCM field encryption for the handful of columns that hold sensitive
 * free text (parking access notes, national IDs). Format:
 *   v1.<iv-b64>.<tag-b64>.<ciphertext-b64>
 * The version prefix lets us rotate the algorithm later without a big-bang migration.
 */
const ALGO = 'aes-256-gcm';
const VERSION = 'v1';

function keyFromHex(hex: string): Buffer {
  const key = Buffer.from(hex, 'hex');
  if (key.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY must be 32 bytes (64 hex chars)');
  return key;
}

export function encryptField(plaintext: string, keyHex: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, keyFromHex(keyHex), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.');
}

export function decryptField(payload: string, keyHex: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split('.');
  if (version !== VERSION) throw new Error(`Unsupported ciphertext version: ${version}`);
  const decipher = createDecipheriv(ALGO, keyFromHex(keyHex), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

/** Peppered SHA-256. Used for OTP codes, refresh tokens and IP addresses. */
export function pepperedHash(value: string, pepper: string): string {
  return createHash('sha256').update(`${pepper}:${value}`).digest('hex');
}

/** Constant-time compare for anything secret-adjacent. */
export function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Cryptographically-secure numeric OTP (no Math.random anywhere near auth). */
export function generateOtp(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += randomInt(0, 10).toString();
  return out;
}

/** Unambiguous booking reference — no 0/O/1/I to survive being read aloud. */
const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function generateBookingReference(): string {
  let body = '';
  for (let i = 0; i < 6; i++) body += REF_ALPHABET[randomInt(0, REF_ALPHABET.length)];
  return `BRQ-${body}`;
}

export function generateReferralCode(): string {
  let body = '';
  for (let i = 0; i < 6; i++) body += REF_ALPHABET[randomInt(0, REF_ALPHABET.length)];
  return body;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
