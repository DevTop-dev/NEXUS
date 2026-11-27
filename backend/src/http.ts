/** REST API and static file hosting on Node's built-in HTTP server. */
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { analyzeSchema, explainSchema, fairplaySchema } from '../../shared/protocol.ts';
import { VERSION } from '../../shared/types.ts';
import { AppError, toAppError } from './errors.ts';
import type { Platform } from './platform.ts';
import { type Principal, RateLimiter } from './security.ts';
import { clientIp } from './ws.ts';

const BODY_LIMIT = 128 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
};

// gstatic and the Google APIs are used only by the "Post" button of the DevTop footer.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' ws: wss: https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.gstatic.com",
  "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
].join('; ');

interface Context {
  req: IncomingMessage;
  principal: Principal;
  params: string[];
  query: URLSearchParams;
  body: () => Promise<unknown>;
  signal: AbortSignal;
}

type Handler = (c: Context) => Promise<unknown>;
interface Route { method: string; pattern: RegExp; admin: boolean; handler: Handler }

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new AppError('BAD_MESSAGE', `Érvénytelen adat: ${r.error.issues[0]?.path.join('.') || 'body'}`);
  return r.data;
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((done, reject) => {
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return reject(new AppError('BAD_MESSAGE', 'A kérés törzse JSON kell legyen.', 415));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        reject(new AppError('BAD_MESSAGE', 'Túl nagy kérés.', 413));
        req.removeAllListeners('data');
        req.resume();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new AppError('BAD_MESSAGE', 'Érvénytelen JSON.')); }
    });
    req.on('error', reject);
  });
}

export function createHandler(platform: Platform, rootDir: string, disconnect: (id: string) => void) {
  const loginLimiter = new RateLimiter(10, 60_000);
  const apiLimiter = new RateLimiter(600, 60_000);
  const routes: Route[] = [];
  const route = (method: string, path: string, admin: boolean, handler: Handler) =>
    routes.push({ method, pattern: new RegExp(`^${path.replace(/:id/g, '([0-9a-fA-F-]{36})')}$`), admin, handler });

  const page = (q: URLSearchParams) => {
    const n = (key: string, fallback: number, max: number) => {
      const v = Number(q.get(key) ?? fallback);
      return Number.isInteger(v) && v >= 0 ? Math.min(v, max) : fallback;
    };
    return [Math.max(1, n('limit', 20, 100)), n('offset', 0, 100_000)] as const;
  };
  const found = <T>(v: T | null | false): T => {
    if (!v) throw new AppError('NOT_FOUND', 'Nem található.', 404);
    return v;
  };

  route('GET', '/api/status', false, async () => platform.status());
  route('GET', '/api/settings', true, async () => platform.settings);
  route('PUT', '/api/settings', true, async (c) => platform.updateSettings(await c.body()));
  route('POST', '/api/analyze', false, async (c) =>
    platform.analyze(c.principal, parse(analyzeSchema, await c.body()), c.signal));
  route('POST', '/api/explain', false, async (c) => {
    const r = parse(explainSchema, await c.body());
    return platform.explain(c.principal, r.analysisId, r.language);
  });
  route('POST', '/api/fairplay', false, async (c) => {
    const r = parse(fairplaySchema, await c.body());
    platform.fairplay.report(r.holder, r.active);
    return { locked: platform.fairplay.locked };
  });
  route('GET', '/api/history', false, async (c) => platform.history(page(c.query)[0]));
  route('GET', '/api/analyses', false, async (c) => {
    platform.fairplay.assertUnlocked();
    return platform.store.listAnalyses(...page(c.query));
  });
  route('GET', '/api/analyses/:id', false, async (c) => {
    platform.fairplay.assertUnlocked();
    return found(await platform.store.getAnalysis(c.params[0]!));
  });
  route('DELETE', '/api/analyses/:id', true, async (c) => ({ deleted: found(await platform.store.deleteAnalysis(c.params[0]!)) }));
  route('GET', '/api/games', false, async (c) => {
    platform.fairplay.assertUnlocked();
    return platform.store.listGames(...page(c.query));
  });
  route('GET', '/api/games/:id', false, async (c) => {
    platform.fairplay.assertUnlocked();
    return found(await platform.store.getGame(c.params[0]!));
  });
  route('DELETE', '/api/games/:id', true, async (c) => ({ deleted: found(await platform.store.deleteGame(c.params[0]!)) }));
  route('GET', '/api/devices', true, async () => platform.store.listDevices());
  route('POST', '/api/devices', true, async (c) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }).strict(), await c.body());
    if ((await platform.store.listDevices()).length >= 20) throw new AppError('BUSY', 'Legfeljebb 20 eszköz párosítható.', 409);
    const { token, hash } = platform.auth.newDeviceToken();
    const device = { id: randomUUID(), name, createdAt: new Date().toISOString(), lastSeenAt: null };
    await platform.store.addDevice(device, hash);
    return { device, token }; // the only time the token is ever visible
  });
  route('DELETE', '/api/devices/:id', true, async (c) => {
    const deleted = found(await platform.store.removeDevice(c.params[0]!));
    disconnect(c.params[0]!);
    return { deleted };
  });
  route('POST', '/api/engine/restart', true, async () => {
    platform.pool.reconfigure(platform.settings.engine);
    const ok = await platform.pool.warmUp();
    return { ok, engine: platform.pool.status() };
  });
  route('POST', '/api/ai/test', true, async (c) => {
    platform.explainer.resetStatus();
    const result = await platform.analyze(
      c.principal,
      { requestId: 'ai-test', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3', depth: 8, multipv: 1, context: { source: 'webapp' } },
      c.signal,
    );
    const explanation = await platform.explain(c.principal, result.analysisId);
    return { ok: explanation.source === 'cloudflare-ai', explanation };
  });

  const staticRoots = {
    web: resolve(rootDir, 'frontend/dist'),
    userscript: resolve(rootDir, 'tampermonkey/dist/nexus-chess.user.js'),
  };

  async function serveStatic(path: string, res: ServerResponse, head: boolean) {
    let file: string;
    if (path === '/nexus-chess.user.js') file = staticRoots.userscript;
    else {
      let decoded: string;
      try { decoded = decodeURIComponent(path); } catch { decoded = '/'; }
      file = join(staticRoots.web, decoded);
      if (file !== staticRoots.web && !file.startsWith(staticRoots.web + sep)) file = join(staticRoots.web, 'index.html');
    }
    let info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      // Client-side routes resolve to the app shell; missing assets stay 404.
      if (extname(path)) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      file = join(staticRoots.web, 'index.html');
      info = await stat(file).catch(() => null);
      if (!info) return void res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }).end('A webalkalmazás nincs lefordítva. Futtasd: npm run build');
    }
    const etag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    if (res.req.headers['if-none-match'] === etag) return void res.writeHead(304, { etag }).end();
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': 'no-cache',
      etag,
    });
    if (head) return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('content-security-policy', CSP);
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    const reply = (status: number, body: unknown) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      if (path === '/health') return reply(200, { ok: true, version: VERSION });
      if (!path.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, { error: { code: 'BAD_MESSAGE', message: 'Nem engedélyezett metódus.' } });
        return await serveStatic(path, res, req.method === 'HEAD');
      }
      const origin = req.headers.origin;
      if (origin) {
        if (!platform.config.allowedOrigins.includes(origin)) throw new AppError('FORBIDDEN', 'Nem engedélyezett eredet.', 403);
        res.setHeader('access-control-allow-origin', origin);
        res.setHeader('vary', 'origin');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-methods': 'GET, POST, PUT, DELETE',
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-max-age': '600',
        });
        return void res.end();
      }
      const ip = clientIp(req, platform.config.trustProxy);

      if (path === '/api/auth/login' && req.method === 'POST') {
        if (!loginLimiter.allow(ip)) throw new AppError('RATE_LIMITED', 'Túl sok bejelentkezési kísérlet. Várj egy percet.', 429);
        const { accessKey } = parse(z.object({ accessKey: z.string().min(1).max(300) }).strict(), await readBody(req));
        const session = platform.auth.login(accessKey);
        if (!session) throw new AppError('AUTH_FAILED', 'Hibás hozzáférési kulcs.', 401);
        return reply(200, session);
      }

      if (!apiLimiter.allow(ip)) throw new AppError('RATE_LIMITED', 'Túl sok kérés.', 429);
      const token = /^Bearer (.{10,600})$/.exec(req.headers.authorization ?? '')?.[1];
      const principal = token ? await platform.auth.verify(token) : null;
      if (!principal) throw new AppError('AUTH_FAILED', 'Bejelentkezés szükséges.', 401);

      for (const r of routes) {
        const match = r.pattern.exec(path);
        if (!match || r.method !== req.method) continue;
        if (r.admin && principal.scope !== 'admin') throw new AppError('FORBIDDEN', 'Ehhez a webalkalmazás-jogosultság szükséges.', 403);
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableFinished) controller.abort(); });
        const result = await r.handler({
          req, principal, params: match.slice(1), query: url.searchParams,
          body: () => readBody(req), signal: controller.signal,
        });
        return reply(200, result);
      }
      throw new AppError('NOT_FOUND', 'Ismeretlen végpont.', 404);
    } catch (e) {
      const error = toAppError(e);
      reply(error.status, { error: { code: error.code, message: error.message } });
    }
  };
}
