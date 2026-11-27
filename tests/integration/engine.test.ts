import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AbortedError, EngineError } from '../../chess-engine/engine.ts';
import { pickEngineFile, locateStockfish } from '../../chess-engine/locate.ts';
import { EnginePool, resourcePlan } from '../../chess-engine/pool.ts';
import { parseInfo } from '../../chess-engine/uci.ts';
import { START, fakeCommand } from '../helpers/server.ts';

const settings = { poolSize: 1, threads: 1, hashMb: 16, cpuLimitPercent: 100 };
const request = { fen: START, depth: 4, multipv: 3, movetimeMs: 5000 };

test('UCI info parsing', () => {
  const i = parseInfo('info depth 12 seldepth 18 multipv 2 score cp -34 nodes 1000 nps 5000 hashfull 3 time 12 pv e2e4 e7e5 bmc 1')!;
  assert.deepEqual(i, { depth: 12, multipv: 2, score: { type: 'cp', value: -34 }, nodes: 1000, nps: 5000, timeMs: 12, pv: ['e2e4', 'e7e5'] });
  assert.deepEqual(parseInfo('info depth 3 score mate -2 pv a2a1q')!.score, { type: 'mate', value: -2 });
  assert.equal(parseInfo('info depth 5 score cp 10 lowerbound pv e2e4'), null);
  assert.equal(parseInfo('info string NNUE evaluation using nn.nnue'), null);
  assert.equal(parseInfo('info depth 5 currmove e2e4'), null);
});

test('engine file selection and missing engine', () => {
  const files = ['stockfish-19.js', 'stockfish-19-lite.js', 'stockfish-19-single.js', 'stockfish-19-lite-single.js', 'stockfish-19-asm.js', 'stockfish-19-lite-single.wasm'];
  assert.equal(pickEngineFile(files), 'stockfish-19-lite-single.js');
  assert.equal(pickEngineFile(files, 'asm'), 'stockfish-19-asm.js');
  assert.equal(pickEngineFile(files, 'single'), 'stockfish-19-single.js');
  assert.equal(pickEngineFile(['stockfish-17.1-lite-single-03e3232.js'], 'lite-single'), 'stockfish-17.1-lite-single-03e3232.js');
  assert.equal(pickEngineFile(['readme.md']), null);
  assert.equal(locateStockfish({ STOCKFISH_PATH: '/nonexistent' }).command, null);
});

test('resource plan respects the CPU limit', () => {
  assert.deepEqual(resourcePlan({ ...settings, poolSize: 4, threads: 8, cpuLimitPercent: 50 }, 8), { workers: 4, threads: 1 });
  assert.deepEqual(resourcePlan({ ...settings, threads: 8, cpuLimitPercent: 75 }, 8), { workers: 1, threads: 6 });
  assert.deepEqual(resourcePlan({ ...settings, poolSize: 4, cpuLimitPercent: 10 }, 2), { workers: 1, threads: 1 });
});

test('pool: handshake, multipv search, iterative depth', async () => {
  const pool = new EnginePool(fakeCommand, settings);
  const depths: number[] = [];
  const result = await pool.search({ ...request, onInfo: (i) => depths.push(i.depth) });
  assert.match(result.engine, /TEST ENGINE/);
  assert.equal(result.infos.length, 3);
  assert.ok(result.bestMove);
  assert.deepEqual([...new Set(depths)], [1, 2, 3, 4]);
  assert.equal(pool.status().state, 'ready');
  pool.close();
});

test('pool: cancel running and queued jobs, then continue', async () => {
  process.env['FAKE_ENGINE_DELAY'] = '40';
  const pool = new EnginePool(fakeCommand, settings);
  const a = new AbortController();
  const b = new AbortController();
  const running = pool.search({ ...request, depth: 30, signal: a.signal, onInfo: () => a.abort() });
  const queued = pool.search({ ...request, signal: b.signal });
  b.abort();
  await assert.rejects(queued, AbortedError);
  await assert.rejects(running, AbortedError);
  assert.ok((await pool.search({ ...request, depth: 2 })).bestMove);
  pool.close();
  delete process.env['FAKE_ENGINE_DELAY'];
});

test('pool: priority order', async () => {
  const pool = new EnginePool(fakeCommand, settings);
  const order: string[] = [];
  await Promise.all([
    pool.search({ ...request, depth: 3 }).then(() => order.push('first')),
    pool.search({ ...request, depth: 2 }, -1).then(() => order.push('batch')),
    pool.search({ ...request, depth: 2 }, 1).then(() => order.push('interactive')),
  ]);
  assert.deepEqual(order, ['first', 'interactive', 'batch']);
  pool.close();
});

test('pool: crash is reported and the engine restarts', async () => {
  const pool = new EnginePool(fakeCommand, settings);
  await assert.rejects(pool.search({ ...request, fen: START.replace(' 0 1', ' 99 80') }), EngineError);
  assert.ok((await pool.search(request)).bestMove);
  assert.equal(pool.status().state, 'ready');
  pool.close();
});

test('pool: unavailable engine is stated honestly', async () => {
  const none = new EnginePool(null, settings, 'Stockfish is not installed.');
  assert.equal(none.status().state, 'unavailable');
  await assert.rejects(none.search(request), /not installed/);
  const broken = new EnginePool({ command: '/definitely/missing', args: [] }, settings);
  assert.equal(await broken.warmUp(), false);
  assert.equal(broken.status().state, 'unavailable');
  assert.match(broken.status().error!, /could not start|exited/i);
  broken.close();
});
