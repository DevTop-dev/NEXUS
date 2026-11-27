/** Deterministic positional facts. These ground both the AI prompt and the rule-based text. */
import {
  type Color, type Piece, type Position, applyMove, attackersOf, attacksFrom, colorOf, fileOf,
  inCheck, kingSquare, legalMoves, offset, other, rankOf, squareName, toSan, typeOf,
} from '../chess/index.ts';
import { PIECE_VALUE, exchangeGain } from './evaluation.ts';

export interface SideFeatures {
  material: number;
  bishopPair: boolean;
  isolatedPawns: string[];
  doubledPawns: string[];
  passedPawns: string[];
  /** Central / advanced squares in the own half that no own pawn can ever defend. */
  weakSquares: string[];
  king: { square: string; shieldPawns: number; openFilesNearby: string[]; attackedZoneSquares: number; canCastle: boolean };
  mobility: number;
  undevelopedMinors: string[];
  centerControl: number;
  hangingPieces: string[];
  pinnedPieces: string[];
}

export interface PositionFeatures {
  phase: 'opening' | 'middlegame' | 'endgame';
  sideToMove: Color;
  inCheck: boolean;
  materialBalance: number;
  white: SideFeatures;
  black: SideFeatures;
  /** Moves of the side to move that attack two or more valuable targets safely. */
  forks: string[];
}

const NAMES = { p: 'gyalog', n: 'huszár', b: 'futó', r: 'bástya', q: 'vezér', k: 'király' } as const;
export const pieceAt = (p: Piece, s: number): string => `${NAMES[typeOf(p)]} ${squareName(s)}`;

function sideFeatures(pos: Position, c: Color): SideFeatures {
  const b = pos.board;
  const enemy = other(c);
  const mine: { s: number; p: Piece }[] = [];
  const pawns: number[] = [];
  const enemyPawns: number[] = [];
  b.forEach((p, s) => {
    if (!p) return;
    if (colorOf(p) === c) {
      mine.push({ s, p });
      if (typeOf(p) === 'p') pawns.push(s);
    } else if (typeOf(p) === 'p') enemyPawns.push(s);
  });
  const dir = c === 'w' ? 1 : -1;
  const files = pawns.map(fileOf);
  const isolated = pawns.filter((s) => !files.includes(fileOf(s) - 1) && !files.includes(fileOf(s) + 1));
  const doubled = pawns.filter((s) => files.filter((f) => f === fileOf(s)).length > 1);
  const passed = pawns.filter(
    (s) => !enemyPawns.some((e) => Math.abs(fileOf(e) - fileOf(s)) <= 1 && (rankOf(e) - rankOf(s)) * dir > 0),
  );

  const weak: string[] = [];
  const ranks = c === 'w' ? [2, 3] : [5, 4];
  for (const r of ranks) {
    for (let f = 1; f <= 6; f++) {
      const defendable = pawns.some((s) => Math.abs(fileOf(s) - f) === 1 && (r - rankOf(s)) * dir > 0);
      const s = r * 8 + f;
      if (!defendable && !(b[s] && colorOf(b[s]!) === c && typeOf(b[s]!) === 'p')) weak.push(squareName(s));
    }
  }

  const k = kingSquare(b, c);
  let shield = 0;
  const openFiles: string[] = [];
  for (let df = -1; df <= 1; df++) {
    const f = fileOf(k) + df;
    if (f < 0 || f > 7) continue;
    if (!files.includes(f)) openFiles.push('abcdefgh'[f]!);
    for (const dr of [1, 2]) {
      const s = offset(k, df, dr * dir);
      if (s >= 0 && b[s] && colorOf(b[s]!) === c && typeOf(b[s]!) === 'p') { shield++; break; }
    }
  }
  const zone = [k, ...attacksFrom(b, k)];
  const attackedZone = zone.filter((s) => attackersOf(b, s, enemy).length > 0).length;

  let mobility = 0;
  for (const { s, p } of mine) {
    const t = typeOf(p);
    if (t === 'p' || t === 'k') continue;
    mobility += attacksFrom(b, s).filter((to) => !b[to] || colorOf(b[to]!) !== c).length;
  }
  const homes = c === 'w' ? [1, 2, 5, 6] : [57, 58, 61, 62];
  const undeveloped = homes
    .filter((s, i) => b[s] && colorOf(b[s]!) === c && typeOf(b[s]!) === (i === 0 || i === 3 ? 'n' : 'b'))
    .map((s) => pieceAt(b[s]!, s));
  const center = [27, 28, 35, 36].reduce((a, s) => a + attackersOf(b, s, c).length, 0);

  // Hanging: the opponent could win material on that square.
  const asEnemy: Position = { ...pos, turn: enemy, ep: -1 };
  const hanging = inCheck(pos, c) && pos.turn === c ? [] : mine
    .filter(({ s, p }) => typeOf(p) !== 'k' && attackersOf(b, s, enemy).length > 0 && exchangeGain(asEnemy, s) > 0)
    .map(({ s, p }) => pieceAt(p, s));

  // Pinned: removing the piece would expose its king to a new attacker.
  const checking = attackersOf(b, k, enemy).length;
  const pinned = mine
    .filter(({ s, p }) => {
      if (typeOf(p) === 'k') return false;
      const without = b.slice();
      without[s] = null;
      return attackersOf(without, k, enemy).length > checking;
    })
    .map(({ s, p }) => pieceAt(p, s));

  return {
    material: mine.reduce((a, { p }) => a + (typeOf(p) === 'k' ? 0 : PIECE_VALUE[typeOf(p)]), 0),
    bishopPair: mine.filter(({ p }) => typeOf(p) === 'b').length >= 2,
    isolatedPawns: isolated.map(squareName),
    doubledPawns: doubled.map(squareName),
    passedPawns: passed.map(squareName),
    weakSquares: weak.slice(0, 8),
    king: {
      square: squareName(k),
      shieldPawns: shield,
      openFilesNearby: openFiles,
      attackedZoneSquares: attackedZone,
      canCastle: pos.castling.includes(c === 'w' ? 'K' : 'k') || pos.castling.includes(c === 'w' ? 'Q' : 'q'),
    },
    mobility,
    undevelopedMinors: undeveloped,
    centerControl: center,
    hangingPieces: hanging,
    pinnedPieces: pinned,
  };
}

function findForks(pos: Position): string[] {
  const legal = legalMoves(pos);
  const out: string[] = [];
  for (const m of legal) {
    if (out.length >= 5) break;
    const next = applyMove(pos, m);
    const attackerValue = PIECE_VALUE[typeOf(next.board[m.to]!)];
    const targets = attacksFrom(next.board, m.to).filter((s) => {
      const t = next.board[s];
      if (!t || colorOf(t) === pos.turn) return false;
      return typeOf(t) === 'k' || PIECE_VALUE[typeOf(t)] > attackerValue ||
        (typeOf(t) !== 'p' && attackersOf(next.board, s, next.turn).length === 0);
    });
    if (targets.length >= 2 && exchangeGain(next, m.to) === 0) {
      out.push(`${toSan(pos, m, legal)} (${targets.map((s) => pieceAt(next.board[s]!, s)).join(', ')})`);
    }
  }
  return out;
}

export function positionFeatures(pos: Position): PositionFeatures {
  const white = sideFeatures(pos, 'w');
  const black = sideFeatures(pos, 'b');
  const nonPawn = pos.board.reduce(
    (a, p) => a + (p && typeOf(p) !== 'p' && typeOf(p) !== 'k' ? PIECE_VALUE[typeOf(p)] : 0), 0,
  );
  const developing = white.undevelopedMinors.length + black.undevelopedMinors.length;
  const phase = nonPawn <= 26 ? 'endgame' : pos.fullmove <= 12 && developing >= 2 ? 'opening' : 'middlegame';
  return {
    phase,
    sideToMove: pos.turn,
    inCheck: inCheck(pos),
    materialBalance: white.material - black.material,
    white,
    black,
    forks: findForks(pos),
  };
}
