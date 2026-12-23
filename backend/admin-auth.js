import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

const WINDOW_MS = 10 * 60_000;
const BLOCK_MS = 15 * 60_000;
const MAX_TRACKED = 10000;
const normalizeIp = value => String(value || '').replace(/^::ffff:/, '');

export function createAdminGuard({ token, trustedProxyHost = '', now = Date.now, resolve = lookup }) {
  const failures = new Map();
  const configured = token.length >= 16;
  const expected = crypto.createHash('sha256').update(token).digest();
  async function identity(req) {
    const peer = normalizeIp(req.socket.remoteAddress);
    const forwarded = normalizeIp(req.headers['x-real-ip']);
    if (trustedProxyHost && isIP(forwarded)) {
      try {
        const addresses = await resolve(trustedProxyHost, { all: true });
        if (addresses.some(item => normalizeIp(item.address) === peer)) return forwarded;
      } catch { /* Fail closed: do not trust a header when DNS is unavailable. */ }
    }
    return peer;
  }
  function prune(time = now()) {
    for (const [key, item] of failures) {
      if (item.until ? item.until <= time : time - item.first >= WINDOW_MS) failures.delete(key);
    }
  }
  async function authorize(req) {
    if (!configured) return { status: 503, error: 'admin-disabled' };
    const key = await identity(req);
    const time = now();
    const item = failures.get(key);
    if (item?.until > time) return { status: 429, error: 'too-many-auth-failures' };
    if (item && (item.until || time - item.first >= WINDOW_MS)) failures.delete(key);
    const auth = String(req.headers.authorization || '');
    const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : String(req.headers['x-admin-token'] || '');
    if (supplied && crypto.timingSafeEqual(expected, crypto.createHash('sha256').update(supplied).digest())) return null;
    if (!failures.has(key) && failures.size >= MAX_TRACKED) {
      prune(time);
      if (failures.size >= MAX_TRACKED) return { status: 429, error: 'too-many-auth-failures' };
    }
    const record = failures.get(key) || { first: time, count: 0, until: 0 };
    if (++record.count >= 8) record.until = time + BLOCK_MS;
    failures.set(key, record);
    return { status: 401, error: 'unauthorized' };
  }
  return { authorize, prune };
}
