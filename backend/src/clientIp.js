// Client identification behind the Google Global External ALB (AC-15, SR-15, SR-16, D-8).
//
// The ALB appends "<client-ip>, <lb-ip>" to whatever X-Forwarded-For the client sent, so the
// trustworthy client IP is the entry `hopFromRight` positions from the right (default 2).
// Fastify's trustProxy / request.ip are never used: they return the left-most, attacker
// controlled entry. Missing or invalid -> the shared "unknown" bucket (fails safe).

import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export const UNKNOWN = 'unknown';

/** Split an X-Forwarded-For header (string or array) into trimmed entries. */
export function xffEntries(header) {
  if (header === undefined || header === null) return [];
  const joined = Array.isArray(header) ? header.join(',') : String(header);
  if (joined.trim() === '') return [];
  return joined.split(',').map((s) => s.trim());
}

/** Expand an IPv6 address (already accepted by net.isIP) into 8 four-digit hextets, or null. */
function expandIpv6(addr) {
  let a = addr.toLowerCase();
  const lastColon = a.lastIndexOf(':');
  const last = a.slice(lastColon + 1);
  if (last.includes('.')) {
    // Embedded IPv4 (e.g. ::ffff:1.2.3.4) -> two hextets.
    if (isIP(last) !== 4) return null;
    const o = last.split('.').map(Number);
    a = `${a.slice(0, lastColon + 1)}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const parts = a.split('::');
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(':') : [];
  const rest = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  let groups = head;
  if (parts.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...Array(fill).fill('0'), ...rest];
  }
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.padStart(4, '0'));
}

/**
 * Normalise an IP string. Returns { family: 4|6, ip, key } or null.
 *  - ip:  canonical form used for the HMAC (IPv4 dotted; IPv6 fully expanded)
 *  - key: rate-limit key (IPv4 full address; IPv6 /64 prefix)
 * IPv4-mapped IPv6 (::ffff:a.b.c.d) is treated as IPv4.
 */
export function normaliseIp(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  const zone = s.indexOf('%');
  if (zone !== -1) s = s.slice(0, zone);
  const fam = isIP(s);
  if (fam === 4) {
    const ip = s.split('.').map((o) => String(Number(o))).join('.');
    return { family: 4, ip, key: ip };
  }
  if (fam === 6) {
    const groups = expandIpv6(s);
    if (!groups) return null;
    if (groups.slice(0, 5).every((g) => g === '0000') && groups[5] === 'ffff') {
      const v4 = [
        parseInt(groups[6].slice(0, 2), 16), parseInt(groups[6].slice(2), 16),
        parseInt(groups[7].slice(0, 2), 16), parseInt(groups[7].slice(2), 16),
      ].join('.');
      return { family: 4, ip: v4, key: v4 };
    }
    const ip = groups.join(':');
    return { family: 6, ip, key: `${groups.slice(0, 4).join(':')}::/64` };
  }
  return null;
}

/**
 * Resolve the client from the X-Forwarded-For header.
 * Returns { key, ip, xffCount }. `ip` is null when the bucket is "unknown".
 */
export function resolveClient(xffHeader, hopFromRight = 2) {
  const entries = xffEntries(xffHeader);
  const xffCount = entries.length;
  const idx = entries.length - hopFromRight;
  if (idx < 0) return { key: UNKNOWN, ip: null, xffCount };
  const n = normaliseIp(entries[idx]);
  if (!n) return { key: UNKNOWN, ip: null, xffCount };
  return { key: n.key, ip: n.ip, xffCount };
}

/** HMAC-SHA-256 over the normalised client IP (or "unknown"), lower-case hex (AC-16, D-8). */
export function hashIp(ip, key) {
  return createHmac('sha256', key).update(ip ?? UNKNOWN, 'utf8').digest('hex');
}
