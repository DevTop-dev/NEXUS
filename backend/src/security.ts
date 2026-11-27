import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Store } from '../../database/store.ts';

export type Scope = 'admin' | 'userscript';
export interface Principal {
  scope: Scope;
  /** Device id for userscript tokens, session id for the web app. */
  id: string;
  expiresAt: number | null;
}

export const SESSION_MS = 12 * 60 * 60 * 1000;
export const sha256 = (v: string): string => createHash('sha256').update(v).digest('hex');
const equal = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

export class Auth {
  private accessKey: string;
  private secret: string;
  private store: Store;

  constructor(accessKey: string, secret: string, store: Store) {
    this.accessKey = accessKey;
    // Rotating the access key also invalidates existing sessions.
    this.secret = createHmac('sha256', secret).update(accessKey).digest('hex');
    this.store = store;
  }

  login(accessKey: string, now = Date.now()): { token: string; expiresAt: number } | null {
    if (!equal(accessKey, this.accessKey)) return null;
    const expiresAt = now + SESSION_MS;
    const body = `${expiresAt}.${randomBytes(12).toString('base64url')}`;
    return { token: `nxs.${body}.${this.sign(body)}`, expiresAt };
  }

  newDeviceToken(): { token: string; hash: string } {
    const token = `nxd_${randomBytes(32).toString('base64url')}`;
    return { token, hash: sha256(token) };
  }

  async verify(token: string, now = Date.now()): Promise<Principal | null> {
    if (token.startsWith('nxd_')) {
      const device = await this.store.findDevice(sha256(token));
      if (!device) return null;
      // Avoid a database write on every request.
      if (!device.lastSeenAt || now - Date.parse(device.lastSeenAt) > 60_000) {
        await this.store.touchDevice(device.id, new Date(now).toISOString());
      }
      return { scope: 'userscript', id: device.id, expiresAt: null };
    }
    const [prefix, expiry, nonce, signature, ...rest] = token.split('.');
    if (prefix !== 'nxs' || !expiry || !nonce || !signature || rest.length) return null;
    if (!equal(signature, this.sign(`${expiry}.${nonce}`))) return null;
    const expiresAt = Number(expiry);
    return expiresAt > now ? { scope: 'admin', id: nonce, expiresAt } : null;
  }

  private sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }
}

/** Fixed-window counter per key, with bounded memory. */
export class RateLimiter {
  private hits = new Map<string, { count: number; reset: number }>();
  private limit: number;
  private windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  allow(key: string, now = Date.now()): boolean {
    let h = this.hits.get(key);
    if (!h || h.reset <= now) {
      if (this.hits.size > 5000) {
        for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
        if (this.hits.size > 5000) this.hits.clear();
      }
      h = { count: 0, reset: now + this.windowMs };
      this.hits.set(key, h);
    }
    return ++h.count <= this.limit;
  }
}
