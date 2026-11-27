/** Move classification derived only from engine data. */
import {
  type Position, applyMove, attackersOf, findUciMove, gameStatus, legalMoves, toSan, typeOf,
} from '../chess/index.ts';
import type { Classification, EngineLine, MoveVerdict, Score, SideSummary } from '../types.ts';

export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 } as const;

/** Winning chance (0..100) for the side the score refers to. Logistic model on centipawns. */
export function winPercent(s: Score): number {
  if (s.type === 'mate') return s.value > 0 ? 100 : 0;
  const cp = Math.max(-2000, Math.min(2000, s.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const flipScore = (s: Score): Score => ({ type: s.type, value: s.value === 0 ? 0 : -s.value });

/** Converts between side-to-move and White point of view (the operation is symmetric). */
export const povScore = (s: Score, turn: 'w' | 'b'): Score => (turn === 'w' ? s : flipScore(s));

export function formatScore(s: Score): string {
  if (s.type === 'mate') return `${s.value < 0 ? '-' : ''}M${Math.abs(s.value)}`;
  const v = s.value / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

export function moveAccuracy(winLoss: number): number {
  const a = 103.1668 * Math.exp(-0.04354 * Math.max(0, winLoss)) - 3.1669;
  return Math.max(0, Math.min(100, a));
}

/**
 * Static exchange evaluation on `square`: material (in pawns) the side to move can
 * win by capturing there, always recapturing with the cheapest piece.
 */
export function exchangeGain(pos: Position, square: number, depth = 0): number {
  if (depth > 12) return 0;
  const captures = legalMoves(pos).filter((m) => m.to === square && m.captured);
  if (!captures.length) return 0;
  captures.sort((a, b) => PIECE_VALUE[typeOf(a.piece)] - PIECE_VALUE[typeOf(b.piece)]);
  const m = captures[0]!;
  const gain = PIECE_VALUE[typeOf(m.captured!)] + (m.promotion ? PIECE_VALUE[m.promotion] - 1 : 0);
  return Math.max(0, gain - exchangeGain(applyMove(pos, m), square, depth + 1));
}

/** Net material offered by a move (piece can be taken with profit on its new square). */
export function sacrificeValue(pos: Position, uci: string): number {
  const m = findUciMove(pos, uci);
  if (!m || typeOf(m.piece) === 'k' || typeOf(m.piece) === 'p') return 0;
  const next = applyMove(pos, m);
  if (!attackersOf(next.board, m.to, next.turn).length) return 0;
  const taken = m.captured ? PIECE_VALUE[typeOf(m.captured)] : 0;
  return exchangeGain(next, m.to) - taken;
}

export const CLASS_LABEL: Record<Classification, string> = {
  brilliant: 'Brilliant', best: 'Best', excellent: 'Excellent', good: 'Good',
  inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder',
};

/** Thresholds in win-percentage points lost. */
export const THRESHOLDS = { excellent: 2, good: 5, inaccuracy: 10, mistake: 20 } as const;

export interface ClassifyInput {
  /** Position before the move. */
  position: Position;
  playedUci: string;
  /** MultiPV lines of the position before the move (White point of view). */
  before: EngineLine[];
  /** Best score of the position after the move (White POV); ignored if the move ends the game. */
  after: Score | null;
}

export function classifyMove({ position, playedUci, before, after }: ClassifyInput): MoveVerdict {
  const move = findUciMove(position, playedUci);
  if (!move) throw new Error(`Illegal move: ${playedUci}`);
  const best = before.find((l) => l.rank === 1);
  if (!best?.pv.length) throw new Error('Missing engine line for the previous position');
  const mover = position.turn;
  const next = applyMove(position, move);
  const end = gameStatus(next);
  let afterMover: Score;
  if (end === 'checkmate') afterMover = { type: 'mate', value: 1 };
  else if (end !== 'ongoing') afterMover = { type: 'cp', value: 0 };
  else {
    if (!after) throw new Error('Missing engine score for the resulting position');
    afterMover = povScore(after, mover);
  }
  const bestMover = povScore(best.score, mover);
  const isTop = best.pv[0] === playedUci;
  const forced = legalMoves(position).length === 1;
  let winLoss = Math.max(0, winPercent(bestMover) - winPercent(afterMover));
  if (forced || end === 'checkmate') winLoss = 0;
  const cpLoss =
    bestMover.type === 'cp' && afterMover.type === 'cp' ? Math.max(0, bestMover.value - afterMover.value) : null;
  const bestSan = toSan(position, findUciMove(position, best.pv[0]!) ?? move);

  let classification: Classification;
  let reason: string;
  const nearBest = isTop || winLoss < 1;
  const second = before.find((l) => l.rank === 2);
  const sacrifice = nearBest && !forced ? sacrificeValue(position, playedUci) : 0;
  if (
    nearBest && sacrifice >= 2 && winPercent(afterMover) >= 45 &&
    // A sacrifice in an already decided position, or one of several winning moves, is not brilliant.
    (!second || winPercent(povScore(second.score, mover)) < 90)
  ) {
    classification = 'brilliant';
    reason = `Anyagáldozat (kb. ${sacrifice} gyalogegység), amely a motor szerint a legjobb szinten tartja az állást.`;
  } else if (forced) {
    classification = 'best';
    reason = 'Ez volt az egyetlen szabályos lépés.';
  } else if (isTop || end === 'checkmate' || winLoss < 0.5) {
    classification = 'best';
    reason = end === 'checkmate' ? 'Mattot adó lépés.' : 'Egyenértékű a motor első választásával.';
  } else {
    classification =
      winLoss < THRESHOLDS.excellent ? 'excellent'
      : winLoss < THRESHOLDS.good ? 'good'
      : winLoss < THRESHOLDS.inaccuracy ? 'inaccuracy'
      : winLoss < THRESHOLDS.mistake ? 'mistake'
      : 'blunder';
    reason = `A nyerési esély ${winLoss.toFixed(1)} százalékpontot csökkent a legjobb lépéshez (${bestSan}) képest.`;
    if (afterMover.type === 'mate' && afterMover.value < 0) reason += ` Az ellenfél ${Math.abs(afterMover.value)} lépésben mattot adhat.`;
    else if (bestMover.type === 'mate' && bestMover.value > 0) reason += ` Elszalasztott matt ${bestMover.value} lépésben.`;
  }
  return {
    san: toSan(position, move), uci: playedUci, classification,
    winLoss: round1(winLoss), cpLoss, accuracy: round1(moveAccuracy(winLoss)), bestSan, reason,
  };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

export function summarize(moves: { color: 'w' | 'b'; classification: Classification; accuracy: number }[], color: 'w' | 'b'): SideSummary {
  const counts = { brilliant: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  const mine = moves.filter((m) => m.color === color);
  for (const m of mine) counts[m.classification]++;
  const accuracy = mine.length ? round1(mine.reduce((a, m) => a + m.accuracy, 0) / mine.length) : 0;
  return { accuracy, counts };
}
