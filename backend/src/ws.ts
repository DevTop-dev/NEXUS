/** WebSocket transport: authentication, validation, stale-request cancellation and heartbeats. */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { type ClientMessage, type ErrorCode, clientMessageSchema } from '../../shared/protocol.ts';
import { VERSION } from '../../shared/types.ts';
import { toAppError } from './errors.ts';
import type { Platform } from './platform.ts';
import { type Principal, RateLimiter } from './security.ts';

interface Client {
  socket: WebSocket;
  sessionId: string;
  ip: string;
  principal: Principal | null;
  authenticating: boolean;
  alive: boolean;
  live: { requestId: string; controller: AbortController } | null;
  game: { requestId: string; controller: AbortController } | null;
  seen: Set<string>;
  authTimer: ReturnType<typeof setTimeout>;
}

export interface HubOptions {
  authTimeoutMs?: number;
  heartbeatMs?: number;
  maxConnections?: number;
}

const BACKPRESSURE_LIMIT = 1_000_000;

export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
  return forwarded || req.socket.remoteAddress || 'unknown';
}

export function attachWebSocket(server: Server, platform: Platform, options: HubOptions = {}) {
  const clients = new Set<Client>();
  const messageLimiter = new RateLimiter(200, 10_000);
  // Per address, so reconnecting tabs have headroom while token guessing is throttled.
  const authAttempts = new RateLimiter(60, 60_000);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const path = (req.url ?? '').split('?')[0];
    const origin = req.headers.origin;
    if (path !== '/ws') return refuse('404 Not Found');
    // Non-browser clients send no Origin; they still need a valid token.
    if (origin && !platform.config.allowedOrigins.includes(origin)) return refuse('403 Forbidden');
    if (clients.size >= (options.maxConnections ?? 50)) return refuse('503 Service Unavailable');
    wss.handleUpgrade(req, socket, head, (ws) => accept(ws, clientIp(req, platform.config.trustProxy)));
  });

  const send = (c: Client, message: object, droppable = false) => {
    if (c.socket.readyState !== WebSocket.OPEN) return;
    if (droppable && c.socket.bufferedAmount > BACKPRESSURE_LIMIT) return;
    c.socket.send(JSON.stringify(message));
  };
  const fail = (c: Client, code: ErrorCode, message: string, requestId?: string) =>
    send(c, { type: 'error', code, message, ...(requestId ? { requestId } : {}) });

  function accept(socket: WebSocket, ip: string) {
    const client: Client = {
      socket, ip, sessionId: randomUUID(), principal: null, authenticating: false, alive: true,
      live: null, game: null, seen: new Set(),
      authTimer: setTimeout(() => socket.close(4001, 'Authentication timeout'), options.authTimeoutMs ?? 5000),
    };
    clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => { /* 'close' follows */ });
    socket.on('close', () => {
      clearTimeout(client.authTimer);
      client.live?.controller.abort();
      client.game?.controller.abort();
      clients.delete(client);
    });
    socket.on('message', (data, isBinary) => {
      client.alive = true;
      if (!messageLimiter.allow(client.sessionId)) return socket.close(4008, 'Rate limit');
      let message: ClientMessage;
      try {
        if (isBinary) throw new Error('binary');
        const parsed = clientMessageSchema.safeParse(JSON.parse(data.toString()));
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          if (!client.principal) return socket.close(4002, 'Invalid message');
          return fail(client, 'BAD_MESSAGE', `Érvénytelen üzenet: ${issue?.path.join('.') || 'type'}`);
        }
        message = parsed.data;
      } catch {
        return client.principal ? fail(client, 'BAD_MESSAGE', 'Érvénytelen JSON.') : socket.close(4002, 'Invalid message');
      }
      handle(client, message).catch((e) => {
        const error = toAppError(e);
        fail(client, error.code, error.message, 'requestId' in message ? message.requestId : undefined);
      });
    });
  }

  async function authenticate(c: Client, token: string) {
    c.authenticating = true;
    if (!authAttempts.allow(c.ip)) return c.socket.close(4008, 'Rate limit');
    const principal = await platform.auth.verify(token);
    c.authenticating = false;
    if (!principal) {
      fail(c, 'AUTH_FAILED', 'Érvénytelen vagy lejárt token.');
      return c.socket.close(4003, 'Authentication failed');
    }
    clearTimeout(c.authTimer);
    c.principal = principal;
    send(c, { type: 'auth_ok', sessionId: c.sessionId, scope: principal.scope, serverVersion: VERSION });
    send(c, { type: 'fairplay_state', locked: platform.fairplay.locked });
  }

  async function handle(c: Client, m: ClientMessage) {
    if (m.type === 'auth') {
      if (c.principal || c.authenticating) return fail(c, 'BAD_MESSAGE', 'A kapcsolat már hitelesített.');
      return authenticate(c, m.token);
    }
    const principal = c.principal;
    if (!principal) return c.socket.close(4001, 'Authenticate first');
    if (principal.expiresAt && principal.expiresAt <= Date.now()) {
      fail(c, 'AUTH_FAILED', 'A munkamenet lejárt.');
      return c.socket.close(4003, 'Session expired');
    }

    if (m.type === 'analyze' || m.type === 'analyze_game' || m.type === 'explain') {
      if (c.seen.has(m.requestId)) return fail(c, 'DUPLICATE_REQUEST', 'Ez a kérés már beérkezett.', m.requestId);
      c.seen.add(m.requestId);
      if (c.seen.size > 500) c.seen.delete(c.seen.values().next().value!);
    }

    switch (m.type) {
      case 'ping':
        return send(c, { type: 'pong', t: m.t });
      case 'fairplay':
        platform.fairplay.report(m.holder, m.active);
        return;
      case 'status':
        return send(c, { type: 'status', requestId: m.requestId, status: platform.status() });
      case 'history':
        return send(c, { type: 'history', requestId: m.requestId, ...(await platform.history(m.limit ?? 20)) });
      case 'cancel':
        for (const job of [c.live, c.game]) {
          if (job?.requestId === m.requestId) job.controller.abort();
        }
        return;
      case 'analyze': {
        // A newer position supersedes the one still being analysed on this connection.
        c.live?.controller.abort();
        const job = { requestId: m.requestId, controller: new AbortController() };
        c.live = job;
        const { type: _type, ...request } = m;
        try {
          let seq = 0;
          const result = await platform.analyze(principal, request, job.controller.signal, (partial) => {
            if (c.live === job) send(c, { type: 'analysis_info', requestId: m.requestId, seq: ++seq, result: partial }, true);
          });
          if (c.live === job) send(c, { type: 'analysis_result', requestId: m.requestId, result });
          else send(c, { type: 'cancelled', requestId: m.requestId });
        } catch (e) {
          const error = toAppError(e);
          if (error.code === 'CANCELLED') send(c, { type: 'cancelled', requestId: m.requestId });
          else fail(c, error.code, error.message, m.requestId);
        } finally {
          if (c.live === job) c.live = null;
        }
        return;
      }
      case 'analyze_game': {
        if (c.game) return fail(c, 'BUSY', 'Már fut egy játszmaelemzés.', m.requestId);
        const job = { requestId: m.requestId, controller: new AbortController() };
        c.game = job;
        const { type: _type, ...request } = m;
        try {
          const game = await platform.analyzeGame(principal, request, job.controller.signal, (done, total) =>
            send(c, { type: 'game_progress', requestId: m.requestId, done, total }, done < total));
          send(c, { type: 'game_result', requestId: m.requestId, game });
        } catch (e) {
          const error = toAppError(e);
          if (error.code === 'CANCELLED') send(c, { type: 'cancelled', requestId: m.requestId });
          else fail(c, error.code, error.message, m.requestId);
        } finally {
          c.game = null;
        }
        return;
      }
      case 'explain':
        return send(c, { type: 'explanation', requestId: m.requestId, analysisId: m.analysisId, explanation: await platform.explain(principal, m.analysisId, m.language) });
    }
  }

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive || (c.principal?.expiresAt && c.principal.expiresAt <= Date.now())) {
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }, options.heartbeatMs ?? 30_000);
  heartbeat.unref();

  platform.connectionCounts = () => {
    const authed = [...clients].filter((c) => c.principal);
    const userscript = authed.filter((c) => c.principal!.scope === 'userscript').length;
    return { total: authed.length, webapp: authed.length - userscript, userscript };
  };
  platform.mirror = (result) => {
    for (const c of clients) if (c.principal?.scope === 'admin') send(c, { type: 'mirror', result }, true);
  };
  platform.fairplay.onChange((locked) => {
    for (const c of clients) if (c.principal) send(c, { type: 'fairplay_state', locked });
  });

  return {
    /** Drops connections that used a revoked device token. */
    disconnect(principalId: string) {
      for (const c of clients) if (c.principal?.id === principalId) c.socket.close(4003, 'Token revoked');
    },
    close() {
      clearInterval(heartbeat);
      for (const c of clients) c.socket.terminate();
      wss.close();
    },
  };
}
