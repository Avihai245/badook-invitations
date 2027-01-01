import { createHmac, timingSafeEqual } from 'node:crypto';
import type { User } from '@supabase/supabase-js';

/**
 * The middleware has just asked Supabase Auth who is signed in; the page it lets through needs the same
 * answer. Asking again is another trip to the database's region on every screen, so the answer goes along
 * with the request, inside the server: signed (a visitor can send the header too, and it is dropped and
 * replaced on the way in), for this request only (a minute), and only for reading a page (session.ts).
 */
export const VERIFIED_USER_HEADER = 'x-badook-verified-user';
const SECONDS = 60;
/** Longer than any ordinary account's: the page asks Supabase itself rather than risk the headers' limit. */
const MAX_LENGTH = 6000;

function mac(secret: string, body: string): Buffer {
  const key = createHmac('sha256', secret).update('badook:verified-user:v1').digest();
  return createHmac('sha256', key).update(body).digest();
}

/** The header's value; null when it can't be signed or would be too long. */
export function signVerifiedUser(secret: string | undefined, user: User, now = Date.now()): string | null {
  if (!secret) return null;
  const body = `${Buffer.from(JSON.stringify(user)).toString('base64url')}.${Math.floor(now / 1000) + SECONDS}`;
  const value = `${body}.${mac(secret, body).toString('base64url')}`;
  return value.length > MAX_LENGTH ? null : value;
}

/** The user a header names — null when it's missing, malformed, forged or old. */
export function readVerifiedUser(
  secret: string | undefined,
  value: string | null | undefined,
  now = Date.now(),
): User | null {
  if (!secret || !value) return null;
  const [data, exp, sig, ...rest] = value.split('.');
  if (rest.length || !data || !exp || !sig || !/^\d{1,12}$/.test(exp)) return null;
  const expected = mac(secret, `${data}.${exp}`);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(exp) * 1000 <= now) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString()) as User;
  } catch {
    return null;
  }
}
