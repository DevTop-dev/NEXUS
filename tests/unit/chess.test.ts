import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  START_FEN, applyMove, findUciMove, gameStatus, parseFen, parsePgn, parseSan, perft,
  toFen, toSan, writePgn, legalMoves, pvToSan,
} from '../../shared/chess/index.ts';

// Reference node counts from the Chess Programming Wiki "Perft Results" positions.
const PERFT: [string, string, number[]][] = [
  ['start', START_FEN, [20, 400, 8902, 197281]],
  ['kiwipete', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['endgame', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['promotions', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ['position5', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ['position6', 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890]],
];

for (const [name, fen, counts] of PERFT) {
  test(`perft: ${name}`, () => {
    counts.forEach((expected, i) => assert.equal(perft(parseFen(fen), i + 1), expected, `depth ${i + 1}`));
  });
}

test('FEN round trip', () => {
  for (const [, fen] of PERFT) assert.equal(toFen(parseFen(fen)), fen);
});

test('invalid FENs are rejected', () => {
  const bad = [
    '', 'hello world', '8/8/8/8/8/8/8/8 w - - 0 1',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1',
    'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'P3k3/8/8/8/8/8/8/4K3 w - - 0 1',
    '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', // side not to move is in check
    'k7/8/8/8/8/8/PPPPPPPP/KPPPPPPP w - - 0 1',
    '4k3/8/8/8/8/8/8/4K3 w - e4 0 1',
    '<script>/8/8/8/8/8/8/8 w - - 0 1',
  ];
  for (const f of bad) assert.throws(() => parseFen(f), Error, f);
});

test('impossible castling rights are dropped', () => {
  assert.equal(parseFen('4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1').castling, 'K');
});

test('SAN: disambiguation, castling, mate and round trip', () => {
  const p = parseFen('4k3/8/8/8/8/8/8/R4RK1 w - - 0 1');
  assert.equal(toSan(p, findUciMove(p, 'a1d1')!), 'Rad1');
  assert.ok(parseSan(p, 'Rfd1'));
  const c = parseFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  assert.equal(parseSan(c, '0-0-0')!.flag, 'castle-q');
  const all = parseFen(PERFT[1]![1]);
  for (const m of legalMoves(all)) {
    const back = parseSan(all, toSan(all, m));
    assert.deepEqual(back, m);
  }
});

test('PGN: headers, comments, variations, NAGs and checkmate', () => {
  const g = parsePgn(`[Event "Test \\"quoted\\""]\n[Result "1-0"]\n\n1. e4 {kommentár} e5 2. Bc4 $1 Nc6 (2... d6 (2... Nf6) 3. Nf3) 3. Qh5 Nf6?? ; sor\n4. Qxf7# 1-0`);
  assert.equal(g.plies.length, 7);
  assert.equal(g.plies.at(-1)!.san, 'Qxf7#');
  assert.equal(g.result, '1-0');
  assert.equal(g.headers['Event'], 'Test "quoted"');
  assert.equal(gameStatus(parseFen(g.plies.at(-1)!.fenAfter)), 'checkmate');
  assert.deepEqual(parsePgn(writePgn(g.headers, g.plies, g.result)).plies, g.plies);
});

test('PGN errors', () => {
  assert.throws(() => parsePgn('1. e4 e5 2. Ke3'), /illegális/);
  assert.throws(() => parsePgn('1. e4 {open'), /Lezáratlan/);
  assert.throws(() => parsePgn('[Event "x"]\n\n*'), /nem tartalmaz/);
  assert.throws(() => parsePgn('x'.repeat(100_001)), /hosszú/);
});

test('game status and PV conversion', () => {
  assert.equal(gameStatus(parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), 'stalemate');
  assert.equal(gameStatus(parseFen('4k3/8/8/8/8/8/8/3NK3 w - - 0 1')), 'insufficient');
  const p = parseFen(START_FEN);
  assert.deepEqual(pvToSan(p, ['e2e4', 'e7e5', 'g1f3', 'a1a8']), ['e4', 'e5', 'Nf3']);
  assert.equal(applyMove(p, findUciMove(p, 'e2e4')!).ep, -1);
});
