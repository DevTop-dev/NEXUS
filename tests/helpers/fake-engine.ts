/**
 * TEST DOUBLE – NOT A CHESS ENGINE. Speaks UCI so the process handling, protocol
 * and server can be tested without Stockfish. Scores come from a one-move material count.
 */
import { createInterface } from 'node:readline';
import { type Position, START_FEN, applyMove, gameStatus, legalMoves, moveToUci, parseFen, typeOf } from '../../shared/chess/index.ts';
import { PIECE_VALUE } from '../../shared/analysis/evaluation.ts';

const delay = Number(process.env['FAKE_ENGINE_DELAY'] ?? 2);
const out = (s: string) => process.stdout.write(s + '\n');
let position: Position = parseFen(START_FEN);
let multipv = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
let finish: (() => void) | null = null;

function material(p: Position, side: 'w' | 'b'): number {
  return p.board.reduce((a, x) => {
    if (!x || typeOf(x) === 'k') return a;
    return a + PIECE_VALUE[typeOf(x)] * ((x < 'a') === (side === 'w') ? 100 : -100);
  }, 0);
}

function ranked() {
  return legalMoves(position)
    .map((m) => {
      const next = applyMove(position, m);
      const mate = gameStatus(next) === 'checkmate';
      return { uci: moveToUci(m), mate, score: material(next, position.turn) };
    })
    .sort((a, b) => Number(b.mate) - Number(a.mate) || b.score - a.score || a.uci.localeCompare(b.uci));
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const [cmd, ...args] = line.trim().split(/\s+/);
  if (cmd === 'uci') { out('id name NEXUS TEST ENGINE (not Stockfish)'); out('uciok'); }
  else if (cmd === 'isready') out('readyok');
  else if (cmd === 'setoption' && args[1] === 'MultiPV') multipv = Number(args[3]);
  else if (cmd === 'position') {
    const fen = args.slice(1).join(' ');
    // A magic halfmove clock makes the process crash, to test recovery.
    if (fen.split(' ')[4] === '99') process.exit(3);
    position = parseFen(fen);
  } else if (cmd === 'go') {
    const target = Number(args[args.indexOf('depth') + 1] ?? 5);
    const moves = ranked().slice(0, multipv);
    let depth = 0;
    finish = () => {
      clearTimeout(timer);
      finish = null;
      out(`bestmove ${moves[0]?.uci ?? '(none)'}`);
    };
    const step = () => {
      depth++;
      moves.forEach((m, i) => {
        const score = m.mate ? 'mate 1' : `cp ${m.score}`;
        out(`info depth ${depth} seldepth ${depth} multipv ${i + 1} score ${score} nodes ${depth * 1000} nps 500000 time ${depth * delay} pv ${m.uci}`);
      });
      if (depth >= target) finish?.();
      else timer = setTimeout(step, delay);
    };
    timer = setTimeout(step, delay);
  } else if (cmd === 'stop') finish?.();
  else if (cmd === 'quit') process.exit(0);
});
