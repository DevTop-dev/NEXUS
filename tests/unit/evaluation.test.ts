import { test } from 'node:test';
import assert from 'node:assert/strict';
import { START_FEN, parseFen } from '../../shared/chess/index.ts';
import { classifyMove, formatScore, sacrificeValue, summarize, winPercent } from '../../shared/analysis/evaluation.ts';
import { positionFeatures } from '../../shared/analysis/features.ts';
import type { EngineLine } from '../../shared/types.ts';

const line = (rank: number, move: string, cp: number): EngineLine => ({ rank, depth: 10, score: { type: 'cp', value: cp }, pv: [move], san: [] });
const start = parseFen(START_FEN);

test('win probability is monotonic and symmetric', () => {
  assert.equal(winPercent({ type: 'cp', value: 0 }), 50);
  assert.ok(Math.abs(winPercent({ type: 'cp', value: 150 }) + winPercent({ type: 'cp', value: -150 }) - 100) < 1e-9);
  assert.equal(winPercent({ type: 'mate', value: -2 }), 0);
  assert.equal(formatScore({ type: 'cp', value: -35 }), '-0.35');
  assert.equal(formatScore({ type: 'mate', value: -3 }), '-M3');
});

test('classification follows win-probability loss', () => {
  const before = [line(1, 'e2e4', 40), line(2, 'd2d4', 35)];
  const run = (move: string, cp: number) =>
    classifyMove({ position: start, playedUci: move, before, after: { type: 'cp', value: cp } }).classification;
  assert.equal(run('e2e4', 30), 'best');
  assert.equal(run('d2d4', 25), 'excellent');
  assert.equal(run('a2a3', 0), 'good');
  assert.equal(run('a2a3', -50), 'inaccuracy');
  assert.equal(run('a2a3', -130), 'mistake');
  assert.equal(run('g2g4', -300), 'blunder');
});

test('black perspective is handled', () => {
  const p = parseFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  // White POV +300 after black's move means black lost a lot.
  const v = classifyMove({ position: p, playedUci: 'f7f6', before: [line(1, 'e7e5', 30)], after: { type: 'cp', value: 300 } });
  assert.equal(v.classification, 'blunder');
  assert.equal(v.bestSan, 'e5');
});

test('sacrifice detection and brilliant', () => {
  // Bxh7+ in a typical Greek gift structure: bishop for pawn.
  const p = parseFen('rnbq1rk1/pppn1ppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 1');
  assert.equal(sacrificeValue(p, 'd3h7'), 2);
  assert.equal(sacrificeValue(p, 'e1g1'), 0);
  const v = classifyMove({ position: p, playedUci: 'd3h7', before: [line(1, 'd3h7', 180), line(2, 'e1g1', 60)], after: { type: 'cp', value: 175 } });
  assert.equal(v.classification, 'brilliant');
  // Same sacrifice when another quiet move already wins completely is not brilliant.
  const w = classifyMove({ position: p, playedUci: 'd3h7', before: [line(1, 'd3h7', 900), line(2, 'e1g1', 850)], after: { type: 'cp', value: 900 } });
  assert.equal(w.classification, 'best');
});

test('delivering mate is best; allowing mate is a blunder', () => {
  const p = parseFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
  const v = classifyMove({ position: p, playedUci: 'd1d8', before: [{ rank: 1, depth: 5, score: { type: 'mate', value: 1 }, pv: ['d1d8'], san: [] }], after: null });
  assert.equal(v.classification, 'best');
  assert.equal(v.san, 'Rd8#');
  const q = classifyMove({ position: start, playedUci: 'g2g4', before: [line(1, 'e2e4', 30)], after: { type: 'mate', value: -1 } });
  assert.equal(q.classification, 'blunder');
  assert.match(q.reason, /mattot/);
});

test('summary and features', () => {
  const s = summarize([{ color: 'w', classification: 'best', accuracy: 100 }, { color: 'w', classification: 'blunder', accuracy: 20 }], 'w');
  assert.equal(s.accuracy, 60);
  assert.equal(s.counts.blunder, 1);
  const f = positionFeatures(start);
  assert.equal(f.materialBalance, 0);
  assert.equal(f.phase, 'opening');
  assert.equal(f.white.king.shieldPawns, 3);
  assert.deepEqual(f.white.hangingPieces, []);
  const pin = positionFeatures(parseFen('4k3/4n3/8/8/8/8/4R3/4K3 b - - 0 1'));
  assert.deepEqual(pin.black.pinnedPieces, ['huszár e7']);
  const fork = positionFeatures(parseFen('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1'));
  assert.ok(fork.forks.some((x) => x.startsWith('Nc7+')), fork.forks.join());
});
