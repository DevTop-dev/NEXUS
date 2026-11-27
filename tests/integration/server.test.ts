import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NexusSocket } from '../../shared/client.ts';
import { DEFAULT_SETTINGS } from '../../shared/types.ts';
import { ACCESS_KEY, START, api, testApp, wsClient } from '../helpers/server.ts';

const web = { source: 'webapp' } as const;
const us = { source: 'userscript', page: 'analysis' } as const;
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const uuid = () => crypto.randomUUID();
const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('condition not met');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('authentication, scopes, origins and security headers', async () => {
  const app = await testApp();
  try {
    assert.equal((await api(app.url, null, 'GET', '/health')).status, 200);
    assert.equal((await api(app.url, null, 'GET', '/api/status')).status, 401);
    assert.equal((await api(app.url, 'nxs.999999999999999.abc.forged', 'GET', '/api/status')).status, 401);
    assert.equal((await api(app.url, null, 'POST', '/api/auth/login', { accessKey: 'wrong' })).status, 401);
    // Tampering with the expiry invalidates the signature.
    const [p, exp, n, sig] = app.admin.split('.');
    assert.equal((await api(app.url, `${p}.${Number(exp) + 1}.${n}.${sig}`, 'GET', '/api/status')).status, 401);

    for (const [method, path] of [['GET', '/api/settings'], ['GET', '/api/devices'], ['POST', '/api/engine/restart']] as const) {
      assert.equal((await api(app.url, app.userscript, method, path)).status, 403, path);
    }
    assert.equal((await api(app.url, app.admin, 'GET', '/api/status', undefined, { origin: 'https://evil.example' })).status, 403);
    const res = await api(app.url, app.admin, 'GET', '/api/status');
    assert.match(res.headers.get('content-security-policy')!, /default-src 'self'/);
    await assert.rejects(wsClient(app.url, undefined, 'https://evil.example'));

    const devices = (await api(app.url, app.admin, 'GET', '/api/devices')).body;
    assert.equal(devices.length, 1);
    assert.ok(!JSON.stringify(devices).includes('nxd_'), 'tokens are never listed');

    const socket = await wsClient(app.url, app.userscript);
    await api(app.url, app.admin, 'DELETE', `/api/devices/${app.deviceId}`);
    assert.equal(await socket.closeCode(), 4003);
    assert.equal((await api(app.url, app.userscript, 'GET', '/api/status')).status, 401);
  } finally { await app.stop(); }
});

test('login is rate limited', async () => {
  const app = await testApp();
  try {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await api(app.url, null, 'POST', '/api/auth/login', { accessKey: 'nope' })).status;
    assert.equal(last, 429);
  } finally { await app.stop(); }
});

test('websocket rejects unauthenticated and malformed traffic', async () => {
  const app = await testApp({ hub: { authTimeoutMs: 300 } });
  try {
    const silent = await wsClient(app.url);
    assert.equal(await silent.closeCode(), 4001);
    const eager = await wsClient(app.url);
    eager.send({ type: 'status', requestId: 'a' });
    assert.equal(await eager.closeCode(), 4001);
    const garbage = await wsClient(app.url);
    garbage.send('{not json');
    assert.equal(await garbage.closeCode(), 4002);
    const bad = await wsClient(app.url);
    bad.send({ type: 'auth', token: 'nxd_wrongwrongwrong', protocol: 1 });
    assert.equal((await bad.next((m) => m.type === 'error')).code, 'AUTH_FAILED');

    const ok = await wsClient(app.url, app.admin);
    ok.send('{oops');
    assert.equal((await ok.next((m) => m.type === 'error')).code, 'BAD_MESSAGE');
    ok.send({ type: 'analyze', requestId: 'x', fen: START, context: web, extra: 1 });
    assert.equal((await ok.next((m) => m.type === 'error')).code, 'BAD_MESSAGE');
    ok.send({ type: 'analyze', requestId: 'y', fen: '9/9/9/9/9/9/9/9 w - - 0 1', context: web });
    assert.equal((await ok.next((m) => m.type === 'error')).code, 'INVALID_FEN');
    ok.send({ type: 'ping', t: 5 });
    assert.equal((await ok.next((m) => m.type === 'pong')).t, 5);
    ok.send('x'.repeat(200_000));
    assert.equal(await ok.closeCode(), 1009);
  } finally { await app.stop(); }
});

test('analysis: result, progress, history, cache, duplicates and mirroring', async () => {
  process.env['FAKE_ENGINE_DELAY'] = '60';
  const app = await testApp();
  try {
    const admin = await wsClient(app.url, app.admin);
    const script = await wsClient(app.url, app.userscript);
    script.send({ type: 'analyze', requestId: 'r1', fen: AFTER_E4, depth: 6, multipv: 2, previous: { fen: START, move: 'e2e4' }, context: us });
    const info = await script.next((m) => m.type === 'analysis_info');
    assert.equal(info.requestId, 'r1');
    const done = await script.next((m) => m.type === 'analysis_result', 20_000);
    assert.equal(done.result.lines.length, 2);
    assert.equal(done.result.complete, true);
    assert.equal(done.result.lastMove.san, 'e4');
    assert.ok(done.result.lines[0].san.length);
    assert.equal((await admin.next((m) => m.type === 'mirror')).result.fen, AFTER_E4);

    script.send({ type: 'analyze', requestId: 'r1', fen: AFTER_E4, context: us });
    assert.equal((await script.next((m) => m.type === 'error')).code, 'DUPLICATE_REQUEST');
    script.send({ type: 'analyze', requestId: 'r2', fen: AFTER_E4, depth: 6, multipv: 2, context: us });
    assert.equal((await script.next((m) => m.type === 'analysis_result')).result.cached, true);

    script.send({ type: 'history', requestId: 'h' });
    const history = await script.next((m) => m.type === 'history');
    assert.equal(history.analyses.length, 1);
    assert.equal(history.analyses[0].source, 'userscript');

    script.send({ type: 'analyze', requestId: 'r3', fen: START, context: web });
    assert.equal((await script.next((m) => m.type === 'error')).code, 'FORBIDDEN');
    script.send({ type: 'analyze', requestId: 'r4', fen: START, previous: { fen: START, move: 'e2e4' }, context: us });
    assert.equal((await script.next((m) => m.type === 'error')).code, 'INVALID_MOVE');
  } finally {
    delete process.env['FAKE_ENGINE_DELAY'];
    await app.stop();
  }
});

test('stale requests are superseded; identical concurrent requests share one search', async () => {
  process.env['FAKE_ENGINE_DELAY'] = '50';
  const app = await testApp();
  try {
    const c = await wsClient(app.url, app.admin);
    c.send({ type: 'analyze', requestId: 'old', fen: START, depth: 30, context: web });
    await c.next((m) => m.type === 'analysis_info');
    c.send({ type: 'analyze', requestId: 'new', fen: AFTER_E4, depth: 3, context: web });
    assert.equal((await c.next((m) => m.type === 'cancelled')).requestId, 'old');
    assert.equal((await c.next((m) => m.type === 'analysis_result')).requestId, 'new');
    assert.ok(!c.inbox.some((m) => m.type === 'analysis_result' && m.requestId === 'old'));

    const before = app.platform.analysis.stats.searches;
    const body = { fen: START, depth: 5, context: web };
    const [a, b] = await Promise.all([
      api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'p1', ...body }),
      api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'p2', ...body }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(app.platform.analysis.stats.searches - before, 1);

    c.send({ type: 'analyze', requestId: 'long', fen: START, depth: 29, context: web });
    await c.next((m) => m.type === 'analysis_info' && m.requestId === 'long');
    c.send({ type: 'cancel', requestId: 'long' });
    assert.equal((await c.next((m) => m.type === 'cancelled')).requestId, 'long');
    await until(() => app.platform.pool.status().busy === 0);

    // Disconnecting frees the engine.
    c.send({ type: 'analyze', requestId: 'gone', fen: START, depth: 28, context: web });
    await c.next((m) => m.type === 'analysis_info' && m.requestId === 'gone');
    c.close();
    await until(() => app.platform.pool.status().busy === 0);
  } finally {
    delete process.env['FAKE_ENGINE_DELAY'];
    await app.stop();
  }
});

test('terminal positions need no engine', async () => {
  const app = await testApp({ engine: false });
  try {
    const mate = await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'm', fen: '3R2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1', context: web });
    assert.equal(mate.body.terminal, 'checkmate');
    const none = await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'n', fen: START, context: web });
    assert.equal(none.status, 503);
    assert.match(none.body.error.message, /not installed/);
    assert.equal((await api(app.url, app.admin, 'GET', '/api/status')).body.engine.state, 'unavailable');
  } finally { await app.stop(); }
});

test('game analysis: progress, grades, storage and deletion', async () => {
  const app = await testApp();
  try {
    const c = await wsClient(app.url, app.admin);
    const pgn = '[White "A"]\n[Black "B"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
    c.send({ type: 'analyze_game', requestId: 'g', pgn, depth: 4, context: web });
    await c.next((m) => m.type === 'game_progress');
    const { game } = await c.next((m) => m.type === 'game_result', 20_000);
    assert.equal(game.moves.length, 4);
    assert.equal(game.moves[3].classification, 'best');
    assert.equal(game.moves[2].classification, 'blunder');
    assert.equal(game.white.counts.blunder, 1);
    const list = (await api(app.url, app.admin, 'GET', '/api/games')).body;
    assert.equal(list.total, 1);
    assert.equal(list.items[0].plyCount, 4);
    assert.equal((await api(app.url, app.userscript, 'DELETE', `/api/games/${game.id}`)).status, 403);
    assert.equal((await api(app.url, app.admin, 'DELETE', `/api/games/${game.id}`)).status, 200);
    assert.equal((await api(app.url, app.admin, 'GET', `/api/games/${game.id}`)).status, 404);
    c.send({ type: 'analyze_game', requestId: 'g2', pgn: '1. e4 e4', context: web });
    assert.equal((await c.next((m) => m.type === 'error')).code, 'INVALID_PGN');
  } finally { await app.stop(); }
});

test('fair-play lock stops running work, blocks everything and lifts afterwards', async () => {
  process.env['FAKE_ENGINE_DELAY'] = '50';
  const app = await testApp();
  try {
    const admin = await wsClient(app.url, app.admin);
    admin.send({ type: 'analyze', requestId: 'run', fen: START, depth: 30, context: web });
    await admin.next((m) => m.type === 'analysis_info');

    const lock = await api(app.url, app.userscript, 'POST', '/api/fairplay', { holder: 'tab-12345678', active: true });
    assert.equal(lock.body.locked, true);
    const stopped = await admin.next((m) => m.type === 'error' && m.requestId === 'run');
    assert.equal(stopped.code, 'FAIRPLAY_LOCK');
    assert.equal((await admin.next((m) => m.type === 'fairplay_state' && m.locked)).locked, true);
    assert.ok(!admin.inbox.some((m) => m.type === 'analysis_result'));

    for (const [method, path, body] of [
      ['POST', '/api/analyze', { requestId: 'a', fen: START, context: web }],
      ['GET', '/api/history'], ['GET', '/api/analyses'], ['GET', '/api/games'],
      ['POST', '/api/explain', { requestId: 'e', analysisId: uuid() }],
    ] as const) {
      assert.equal((await api(app.url, app.admin, method, path, body)).status, 423, path);
    }
    admin.send({ type: 'analyze_game', requestId: 'gl', pgn: '1. e4 e5', context: web });
    assert.equal((await admin.next((m) => m.type === 'error')).code, 'FAIRPLAY_LOCK');

    await api(app.url, app.userscript, 'POST', '/api/fairplay', { holder: 'tab-12345678', active: false });
    await admin.next((m) => m.type === 'fairplay_state' && !m.locked);
    assert.equal((await api(app.url, app.admin, 'GET', '/api/history')).status, 200);
  } finally {
    delete process.env['FAKE_ENGINE_DELAY'];
    await app.stop();
  }
});

test('fair-play lock expires only without heartbeats', async () => {
  const app = await testApp({ fairplayTtlMs: 150 });
  try {
    app.platform.fairplay.report('holder-1', true);
    assert.equal(app.platform.fairplay.locked, true);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(app.platform.fairplay.locked, false);
  } finally { await app.stop(); }
});

test('settings are validated, saved and applied', async () => {
  const app = await testApp();
  try {
    const current = (await api(app.url, app.admin, 'GET', '/api/settings')).body;
    assert.deepEqual(current, DEFAULT_SETTINGS);
    const bad = await api(app.url, app.admin, 'PUT', '/api/settings', { ...current, engine: { ...current.engine, depth: 99 } });
    assert.equal(bad.status, 400);
    const evil = await api(app.url, app.admin, 'PUT', '/api/settings', { ...current, ai: { ...current.ai, model: '@cf/../../x/y' } });
    assert.equal(evil.status, 400);
    const next = { ...current, engine: { ...current.engine, depth: 7, multipv: 1 } };
    assert.equal((await api(app.url, app.admin, 'PUT', '/api/settings', next)).status, 200);
    const r = await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 's', fen: START, context: web });
    assert.equal(r.body.targetDepth, 7);
    assert.equal(r.body.lines.length, 1);
    assert.deepEqual(await app.platform.store.getSettings(), next);
  } finally { await app.stop(); }
});

test('static files cannot escape the web root', async () => {
  const app = await testApp();
  try {
    for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/.env', '/....//package.json']) {
      const res = await api(app.url, null, 'GET', path);
      assert.ok(!String(res.body).includes('"nexus-chess-ai"') && !String(res.body).includes('NEXUS_ACCESS_KEY'), path);
    }
  } finally { await app.stop(); }
});

test('client: connects, reconnects after server restart, stops on bad token', async () => {
  let app = await testApp();
  const port = app.port;
  let token = app.userscript;
  const client = new NexusSocket({ url: () => `ws://127.0.0.1:${port}/ws`, token: () => token, heartbeatMs: 100 });
  const seen: string[] = [];
  client.onState((s) => seen.push(s));
  client.connect();
  try {
    await until(() => client.state === 'online' && client.latencyMs !== null);
    const { store } = app.platform;
    await app.stop();
    await until(() => client.state !== 'online');
    app = await testApp({ env: { PORT: String(port) }, store });
    await until(() => client.state === 'online', 15_000);
    token = 'nxd_revoked_token_value';
    client.connect();
    await until(() => client.state === 'auth-failed');
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(client.state, 'auth-failed');
    assert.ok(seen.includes('offline'));
  } finally {
    client.close();
    await app.stop();
  }
});

test('login with the right key issues a working session', async () => {
  const app = await testApp();
  try {
    const login = await api(app.url, null, 'POST', '/api/auth/login', { accessKey: ACCESS_KEY });
    assert.ok(login.body.expiresAt > Date.now());
    assert.equal((await api(app.url, login.body.token, 'GET', '/api/status')).status, 200);
  } finally { await app.stop(); }
});
