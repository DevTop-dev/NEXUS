import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { MemoryStore } from '../../database/memory.ts';
import { startApp } from '../../backend/src/app.ts';
import { type Config, loadConfig } from '../../backend/src/config.ts';
import type { HubOptions } from '../../backend/src/ws.ts';
import type { Store } from '../../database/store.ts';

export const FAKE_ENGINE = fileURLToPath(new URL('./fake-engine.ts', import.meta.url));
export const fakeCommand = { command: process.execPath, args: ['--import', 'tsx', FAKE_ENGINE] };
export const ACCESS_KEY = 'test-access-key-0123456789abcdef';
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ PORT: '0', NEXUS_ACCESS_KEY: ACCESS_KEY, NEXUS_SESSION_SECRET: 's'.repeat(40), ...env });
}

export async function testApp(options: { env?: Record<string, string>; store?: Store; hub?: HubOptions; engine?: boolean; fairplayTtlMs?: number } = {}) {
  const app = await startApp({
    config: testConfig(options.env),
    store: options.store ?? new MemoryStore(),
    engine: options.engine === false ? { command: null, description: 'Stockfish is not installed.' } : { command: fakeCommand, description: 'fake' },
    ...(options.hub ? { hub: options.hub } : {}),
    ...(options.fairplayTtlMs ? { fairplayTtlMs: options.fairplayTtlMs } : {}),
  });
  const admin = (await api(app.url, null, 'POST', '/api/auth/login', { accessKey: ACCESS_KEY })).body.token as string;
  const device = (await api(app.url, admin, 'POST', '/api/devices', { name: 'test' })).body;
  return { ...app, admin, userscript: device.token as string, deviceId: device.device.id as string };
}

export async function api(base: string, token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: any = text;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed, headers: res.headers };
}

/** Raw protocol client with a message mailbox. */
export async function wsClient(base: string, token?: string, origin?: string) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws', origin ? { origin } : {});
  const inbox: any[] = [];
  const waiters: (() => void)[] = [];
  let closed: number | null = null;
  ws.on('message', (d) => { inbox.push(JSON.parse(d.toString())); waiters.splice(0).forEach((f) => f()); });
  ws.on('close', (code) => { closed = code; waiters.splice(0).forEach((f) => f()); });
  await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject); });
  const next = async (match: (m: any) => boolean, ms = 8000): Promise<any> => {
    const end = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex(match);
      if (i >= 0) return inbox.splice(i, 1)[0];
      if (closed !== null) throw new Error(`socket closed (${closed})`);
      if (Date.now() > end) throw new Error(`timeout; inbox: ${JSON.stringify(inbox).slice(0, 400)}`);
      await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 100); });
    }
  };
  const send = (m: unknown) => ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  const closeCode = async () => {
    const end = Date.now() + 8000;
    while (closed === null && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    return closed;
  };
  if (token) {
    send({ type: 'auth', token, protocol: 1 });
    await next((m) => m.type === 'auth_ok');
  }
  return { ws, inbox, next, send, closeCode, close: () => ws.close() };
}

/** Local stand-in for the Cloudflare REST endpoint (tests only). */
export async function mockCloudflare(reply: (body: any) => { status?: number; json: unknown }) {
  const calls: { url: string; auth: string | undefined; body: any }[] = [];
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      const body = JSON.parse(data);
      calls.push({ url: req.url!, auth: req.headers.authorization, body });
      const r = reply(body);
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(r.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    calls,
    env: { CLOUDFLARE_ACCOUNT_ID: 'acc123', CLOUDFLARE_API_TOKEN: 'secret-token-xyz', CLOUDFLARE_API_BASE: url },
    stop: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
