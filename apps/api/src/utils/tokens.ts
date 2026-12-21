import { createHash, randomBytes, randomInt } from 'node:crypto';

/** Single-use tokens: 256 bits of entropy; only the SHA-256 hash is ever stored (TD §6 "Tokens"). */
export const generateToken = () => randomBytes(32).toString('base64url');
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const sha256 = hashToken;

// No 0/O/1/I/L to keep references readable over the phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** ORD-11: human-readable order reference, e.g. STK-261208-K7QX2M */
export function generateOrderReference(now: Date) {
  const d = now.toISOString().slice(2, 10).replaceAll('-', '');
  let suffix = '';
  for (let i = 0; i < 6; i++) suffix += ALPHABET[randomInt(ALPHABET.length)];
  return `STK-${d}-${suffix}`;
}
