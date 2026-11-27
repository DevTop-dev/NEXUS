import { normalizeServerUrl } from '../../shared/server-url.ts';

const KEY = 'nexus.session';
const SERVER_KEY = 'nexus.server';

// Set by the build. Empty: the NEXUS server itself serves this page. Otherwise the
// page is hosted separately (e.g. on Vercel) and this is the suggested server address.
declare const __NEXUS_DEFAULT_SERVER__: string;
export const DEFAULT_SERVER: string = __NEXUS_DEFAULT_SERVER__;
export const HOSTED = DEFAULT_SERVER !== '';

/** `server` is the origin the token belongs to; empty means this page's own origin. */
export interface Session { token: string; expiresAt: number; server: string }

/** The server address last used in a hosted build. Never read from the page URL. */
export function savedServer(): string {
  if (!HOSTED) return '';
  try { return normalizeServerUrl(localStorage.getItem(SERVER_KEY) ?? '') ?? DEFAULT_SERVER; } catch { return DEFAULT_SERVER; }
}

export function rememberServer(server: string): void {
  try { localStorage.setItem(SERVER_KEY, server); } catch { /* ignore */ }
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Storage can be unavailable (privacy modes); the session then lives only in memory. */
export function loadSession(): Session | null {
  for (const kind of ['sessionStorage', 'localStorage'] as const) {
    try {
      const s = JSON.parse(window[kind].getItem(KEY) ?? 'null') as Session | null;
      if (s && s.expiresAt > Date.now() && (HOSTED ? !!normalizeServerUrl(s.server ?? '') : !s.server)) return { ...s, server: s.server ?? '' };
    } catch { /* ignore */ }
  }
  return null;
}

export function saveSession(session: Session | null, remember = false): void {
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
    if (session) (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(session));
  } catch { /* ignore */ }
}

export async function request<T>(server: string, token: string | null, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(server + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError('OFFLINE', server
      ? `A szerver nem érhető el itt: ${server}. Fut a NEXUS szerver, szerepel ez az oldal (${location.origin}) az ALLOWED_ORIGINS beállításban, és a böngésző engedi a helyi hálózati hozzáférést?`
      : 'A szerver nem érhető el.', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data === null) throw new ApiError('OFFLINE', 'A megadott címen nem NEXUS szerver válaszol.', res.status);
  if (!res.ok) throw new ApiError(data?.error?.code ?? 'INTERNAL', data?.error?.message ?? `HTTP ${res.status}`, res.status);
  return data as T;
}
