/**
 * Store contract, run against the memory store and, when NEXUS_TEST_DATABASE_URL
 * points to a disposable PostgreSQL database, against the real SQL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../../database/memory.ts';
import { PostgresStore } from '../../database/postgres.ts';
import type { Store } from '../../database/store.ts';
import { type AnalysisRecord, DEFAULT_SETTINGS, type GameRecord } from '../../shared/types.ts';
import { psqlQueryable } from '../helpers/psql.ts';

const url = process.env['NEXUS_TEST_DATABASE_URL'];

const analysis = (i: number): AnalysisRecord => ({
  id: crypto.randomUUID(), createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), source: 'webapp',
  result: {
    analysisId: 'x', fen: 'fen', depth: i, targetDepth: i, multipv: 1, lines: [], nodes: 0, nps: 0, timeMs: 1,
    engine: `O'Brien \\ "engine" $1`, cached: false, complete: true, terminal: null, createdAt: '',
  },
});
const side = { accuracy: 90.5, counts: { brilliant: 0, best: 1, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } };
const game = (): GameRecord => ({
  id: crypto.randomUUID(), createdAt: new Date().toISOString(), headers: { White: "'; DROP TABLE games; --" }, result: '1-0',
  depth: 8, engine: 'e', startFen: 'f', startScore: { type: 'cp', value: 1 }, white: side, black: side,
  moves: [{ ply: 1, color: 'w', moveNumber: 1, fenAfter: 'f', score: { type: 'cp', value: 1 }, san: 'e4', uci: 'e2e4', classification: 'best', winLoss: 0, cpLoss: 0, accuracy: 100, bestSan: 'e4', reason: 'é' }],
});

async function contract(store: Store) {
  await store.init();
  await store.init(); // schema is idempotent
  await store.ping();

  const items = [1, 2, 3, 4].map(analysis);
  for (const a of items) await store.saveAnalysis(a, 3);
  const page = await store.listAnalyses(2, 0);
  assert.equal(page.total, 3);
  assert.deepEqual(page.items.map((a) => a.id), [items[3]!.id, items[2]!.id]);
  assert.deepEqual(await store.getAnalysis(items[3]!.id), items[3]);
  assert.equal(await store.getAnalysis(items[0]!.id), null);
  assert.equal(await store.deleteAnalysis(items[3]!.id), true);
  assert.equal(await store.deleteAnalysis(items[3]!.id), false);

  const g = game();
  await store.saveGame(g);
  assert.deepEqual(await store.getGame(g.id), g);
  const games = await store.listGames(10, 0);
  assert.equal(games.total, 1);
  assert.equal(games.items[0]!.plyCount, 1);
  assert.equal(await store.deleteGame(g.id), true);
  assert.equal(await store.getGame(g.id), null);

  assert.equal(await store.getSettings(), null);
  await store.saveSettings(DEFAULT_SETTINGS);
  await store.saveSettings({ ...DEFAULT_SETTINGS, history: { enabled: false, maxAnalyses: 10 } });
  assert.equal((await store.getSettings())!.history.enabled, false);

  const device = { id: crypto.randomUUID(), name: "d'1", createdAt: new Date().toISOString(), lastSeenAt: null };
  await store.addDevice(device, 'hash-1');
  assert.deepEqual(await store.findDevice('hash-1'), device);
  assert.equal(await store.findDevice('other'), null);
  const seen = new Date().toISOString();
  await store.touchDevice(device.id, seen);
  assert.equal((await store.listDevices())[0]!.lastSeenAt, seen);
  assert.equal(await store.removeDevice(device.id), true);
  assert.deepEqual(await store.listDevices(), []);
}

test('memory store contract', () => contract(new MemoryStore()));

test('PostgreSQL store contract', { skip: url ? false : 'NEXUS_TEST_DATABASE_URL is not set' }, async () => {
  const db = psqlQueryable(url!);
  await db.query('DROP TABLE IF EXISTS analyses, games, settings, devices');
  await contract(new PostgresStore(db));
});
