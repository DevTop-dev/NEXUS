/** Dependency-free chess core: position model, FEN, legal move generation. */

export type Color = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
/** Upper case = white, lower case = black (FEN letters). */
export type Piece = 'P' | 'N' | 'B' | 'R' | 'Q' | 'K' | 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type Square = number; // 0 = a1 ... 63 = h8

export interface Position {
  board: (Piece | null)[];
  turn: Color;
  castling: string; // subset of "KQkq"
  ep: Square; // -1 when none
  halfmove: number;
  fullmove: number;
}

export interface Move {
  from: Square;
  to: Square;
  piece: Piece;
  captured?: Piece;
  promotion?: PieceType;
  flag?: 'ep' | 'castle-k' | 'castle-q' | 'double';
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const fileOf = (s: Square): number => s & 7;
export const rankOf = (s: Square): number => s >> 3;
export const squareName = (s: Square): string => 'abcdefgh'[fileOf(s)]! + String(rankOf(s) + 1);
export function parseSquare(name: string): Square {
  if (!/^[a-h][1-8]$/.test(name)) return -1;
  return (name.charCodeAt(1) - 49) * 8 + (name.charCodeAt(0) - 97);
}
export const colorOf = (p: Piece): Color => (p < 'a' ? 'w' : 'b');
export const typeOf = (p: Piece): PieceType => p.toLowerCase() as PieceType;
export const makePiece = (t: PieceType, c: Color): Piece =>
  (c === 'w' ? t.toUpperCase() : t) as Piece;
export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

export class FenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FenError';
  }
}

type Delta = readonly [number, number];
const KNIGHT: readonly Delta[] = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const DIAG: readonly Delta[] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const ORTHO: readonly Delta[] = [[1, 0], [0, -1], [-1, 0], [0, 1]];
const ALL: readonly Delta[] = [...DIAG, ...ORTHO];

export function offset(s: Square, df: number, dr: number): Square {
  const f = fileOf(s) + df;
  const r = rankOf(s) + dr;
  return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 8 + f;
}

/** All squares holding a piece of colour `by` that attack `target`. */
export function attackersOf(board: (Piece | null)[], target: Square, by: Color): Square[] {
  const out: Square[] = [];
  const pawnDr = by === 'w' ? -1 : 1;
  for (const df of [-1, 1]) {
    const s = offset(target, df, pawnDr);
    if (s >= 0 && board[s] === makePiece('p', by)) out.push(s);
  }
  for (const [df, dr] of KNIGHT) {
    const s = offset(target, df, dr);
    if (s >= 0 && board[s] === makePiece('n', by)) out.push(s);
  }
  for (const [df, dr] of ALL) {
    const diagonal = df !== 0 && dr !== 0;
    let s = offset(target, df, dr);
    let dist = 1;
    while (s >= 0) {
      const p = board[s];
      if (p) {
        if (colorOf(p) === by) {
          const t = typeOf(p);
          if (t === 'q' || (t === 'b' && diagonal) || (t === 'r' && !diagonal) || (t === 'k' && dist === 1)) {
            out.push(s);
          }
        }
        break;
      }
      s = offset(s, df, dr);
      dist++;
    }
  }
  return out;
}

export const isAttacked = (board: (Piece | null)[], target: Square, by: Color): boolean =>
  attackersOf(board, target, by).length > 0;

export function kingSquare(board: (Piece | null)[], c: Color): Square {
  return board.indexOf(makePiece('k', c));
}

export function inCheck(pos: Position, c: Color = pos.turn): boolean {
  const k = kingSquare(pos.board, c);
  return k >= 0 && isAttacked(pos.board, k, other(c));
}

/** Squares a piece on `from` attacks (used for mobility and fork detection). */
export function attacksFrom(board: (Piece | null)[], from: Square): Square[] {
  const p = board[from];
  if (!p) return [];
  const t = typeOf(p);
  const out: Square[] = [];
  if (t === 'p') {
    const dr = colorOf(p) === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const s = offset(from, df, dr);
      if (s >= 0) out.push(s);
    }
    return out;
  }
  if (t === 'n' || t === 'k') {
    for (const [df, dr] of t === 'n' ? KNIGHT : ALL) {
      const s = offset(from, df, dr);
      if (s >= 0) out.push(s);
    }
    return out;
  }
  for (const [df, dr] of t === 'b' ? DIAG : t === 'r' ? ORTHO : ALL) {
    let s = offset(from, df, dr);
    while (s >= 0) {
      out.push(s);
      if (board[s]) break;
      s = offset(s, df, dr);
    }
  }
  return out;
}

function pseudoMoves(pos: Position): Move[] {
  const moves: Move[] = [];
  const us = pos.turn;
  const b = pos.board;
  const push = (from: Square, to: Square, piece: Piece, flag?: Move['flag']) => {
    const captured = flag === 'ep' ? makePiece('p', other(us)) : (b[to] ?? undefined);
    const base: Move = { from, to, piece };
    if (captured) base.captured = captured;
    if (flag) base.flag = flag;
    if (typeOf(piece) === 'p' && (rankOf(to) === 0 || rankOf(to) === 7)) {
      for (const promotion of ['q', 'r', 'b', 'n'] as const) moves.push({ ...base, promotion });
    } else moves.push(base);
  };

  for (let from = 0; from < 64; from++) {
    const p = b[from];
    if (!p || colorOf(p) !== us) continue;
    const t = typeOf(p);
    if (t === 'p') {
      const dr = us === 'w' ? 1 : -1;
      const one = offset(from, 0, dr);
      if (one >= 0 && !b[one]) {
        push(from, one, p);
        if (rankOf(from) === (us === 'w' ? 1 : 6)) {
          const two = offset(from, 0, 2 * dr);
          if (!b[two]) push(from, two, p, 'double');
        }
      }
      for (const df of [-1, 1]) {
        const to = offset(from, df, dr);
        if (to < 0) continue;
        const target = b[to];
        if (target && colorOf(target) !== us) push(from, to, p);
        else if (!target && to === pos.ep) push(from, to, p, 'ep');
      }
      continue;
    }
    for (const to of attacksFrom(b, from)) {
      const target = b[to];
      if (!target || colorOf(target) !== us) push(from, to, p);
    }
    if (t === 'k') {
      const home = us === 'w' ? 4 : 60;
      if (from !== home || isAttacked(b, home, other(us))) continue;
      const rook = makePiece('r', us);
      if (
        pos.castling.includes(us === 'w' ? 'K' : 'k') && b[home + 3] === rook &&
        !b[home + 1] && !b[home + 2] &&
        !isAttacked(b, home + 1, other(us)) && !isAttacked(b, home + 2, other(us))
      ) push(home, home + 2, p, 'castle-k');
      if (
        pos.castling.includes(us === 'w' ? 'Q' : 'q') && b[home - 4] === rook &&
        !b[home - 1] && !b[home - 2] && !b[home - 3] &&
        !isAttacked(b, home - 1, other(us)) && !isAttacked(b, home - 2, other(us))
      ) push(home, home - 2, p, 'castle-q');
    }
  }
  return moves;
}

const CORNER_RIGHTS: Record<number, string> = { 0: 'Q', 7: 'K', 56: 'q', 63: 'k' };

/** Applies a (pseudo-)legal move and returns a new position. */
export function applyMove(pos: Position, m: Move): Position {
  const board = pos.board.slice();
  const us = pos.turn;
  board[m.from] = null;
  board[m.to] = m.promotion ? makePiece(m.promotion, us) : m.piece;
  if (m.flag === 'ep') board[m.to + (us === 'w' ? -8 : 8)] = null;
  if (m.flag === 'castle-k') {
    board[m.from + 1] = board[m.from + 3]!;
    board[m.from + 3] = null;
  }
  if (m.flag === 'castle-q') {
    board[m.from - 1] = board[m.from - 4]!;
    board[m.from - 4] = null;
  }
  let castling = pos.castling;
  const drop = (chars: string) => {
    for (const c of chars) castling = castling.replace(c, '');
  };
  if (typeOf(m.piece) === 'k') drop(us === 'w' ? 'KQ' : 'kq');
  for (const s of [m.from, m.to]) if (CORNER_RIGHTS[s]) drop(CORNER_RIGHTS[s]!);

  // Record the en-passant square only when an enemy pawn could actually capture there.
  let ep = -1;
  if (m.flag === 'double') {
    const enemy = makePiece('p', other(us));
    for (const df of [-1, 1]) {
      const s = offset(m.to, df, 0);
      if (s >= 0 && board[s] === enemy) ep = (m.from + m.to) / 2;
    }
  }
  return {
    board,
    turn: other(us),
    castling,
    ep,
    halfmove: typeOf(m.piece) === 'p' || m.captured ? 0 : pos.halfmove + 1,
    fullmove: pos.fullmove + (us === 'b' ? 1 : 0),
  };
}

export function legalMoves(pos: Position): Move[] {
  const us = pos.turn;
  return pseudoMoves(pos).filter((m) => {
    const next = applyMove(pos, m);
    const k = kingSquare(next.board, us);
    return k >= 0 && !isAttacked(next.board, k, next.turn);
  });
}

export const moveToUci = (m: Move): string => squareName(m.from) + squareName(m.to) + (m.promotion ?? '');

export function findUciMove(pos: Position, uci: string): Move | undefined {
  return legalMoves(pos).find((m) => moveToUci(m) === uci);
}

export type GameStatus = 'ongoing' | 'checkmate' | 'stalemate' | 'insufficient' | 'fifty';

export function gameStatus(pos: Position): GameStatus {
  if (legalMoves(pos).length === 0) return inCheck(pos) ? 'checkmate' : 'stalemate';
  const rest = pos.board
    .map((p, s) => ({ p, s }))
    .filter((x): x is { p: Piece; s: number } => !!x.p && typeOf(x.p) !== 'k');
  if (rest.length === 0) return 'insufficient';
  if (rest.length === 1 && (typeOf(rest[0]!.p) === 'n' || typeOf(rest[0]!.p) === 'b')) return 'insufficient';
  if (rest.every((x) => typeOf(x.p) === 'b')) {
    const shades = new Set(rest.map((x) => (fileOf(x.s) + rankOf(x.s)) % 2));
    if (shades.size === 1) return 'insufficient';
  }
  if (pos.halfmove >= 100) return 'fifty';
  return 'ongoing';
}

export function boardToPlacement(board: (Piece | null)[]): string {
  const rows: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = board[r * 8 + f];
      if (!p) empty++;
      else {
        if (empty) row += empty;
        empty = 0;
        row += p;
      }
    }
    rows.push(row + (empty || ''));
  }
  return rows.join('/');
}

export function toFen(pos: Position): string {
  return [
    boardToPlacement(pos.board),
    pos.turn,
    pos.castling || '-',
    pos.ep >= 0 ? squareName(pos.ep) : '-',
    pos.halfmove,
    pos.fullmove,
  ].join(' ');
}

export function placementToBoard(placement: string): (Piece | null)[] {
  const rows = placement.split('/');
  if (rows.length !== 8) throw new FenError('A FEN állásmezőnek pontosan 8 sora kell legyen.');
  const board: (Piece | null)[] = new Array(64).fill(null);
  rows.forEach((row, i) => {
    const rank = 7 - i;
    let file = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) file += Number(ch);
      else if (/[pnbrqkPNBRQK]/.test(ch)) {
        if (file > 7) throw new FenError(`Túl hosszú sor a FEN-ben (${rank + 1}. sor).`);
        board[rank * 8 + file] = ch as Piece;
        file++;
      } else throw new FenError(`Érvénytelen karakter a FEN-ben: "${ch}".`);
    }
    if (file !== 8) throw new FenError(`A(z) ${rank + 1}. sor nem pontosan 8 mezős.`);
  });
  return board;
}

/**
 * Parses and validates a FEN. Illegal positions are rejected because chess engines
 * may crash on them; impossible castling / en-passant flags are silently removed.
 */
export function parseFen(fen: string): Position {
  if (typeof fen !== 'string' || fen.length > 100) throw new FenError('Hiányzó vagy túl hosszú FEN.');
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 6) throw new FenError('A FEN mezőinek száma hibás.');
  const [placement, turn, castlingRaw = '-', epRaw = '-', half = '0', full = '1'] = parts as string[];
  const board = placementToBoard(placement!);
  if (turn !== 'w' && turn !== 'b') throw new FenError('A lépésen lévő fél "w" vagy "b" lehet.');
  for (const c of ['w', 'b'] as const) {
    const mine = board.filter((p) => p && colorOf(p) === c) as Piece[];
    if (mine.filter((p) => typeOf(p) === 'k').length !== 1) throw new FenError('Mindkét félnek pontosan egy királya kell legyen.');
    if (mine.length > 16) throw new FenError('Egy félnek legfeljebb 16 figurája lehet.');
    const count = (t: PieceType) => mine.filter((p) => typeOf(p) === t).length;
    const extra =
      Math.max(0, count('n') - 2) + Math.max(0, count('b') - 2) + Math.max(0, count('r') - 2) + Math.max(0, count('q') - 1);
    if (count('p') + extra > 8) throw new FenError('Lehetetlen figuraszám (túl sok gyalog vagy átváltozott tiszt).');
  }
  for (let f = 0; f < 8; f++) {
    for (const s of [f, 56 + f]) {
      if (board[s] && typeOf(board[s]!) === 'p') throw new FenError('Gyalog nem állhat az 1. vagy a 8. soron.');
    }
  }
  if (!/^(-|[KQkq]{1,4})$/.test(castlingRaw!)) throw new FenError('Érvénytelen sáncjog mező.');
  const castling = [...'KQkq']
    .filter((c) => {
      if (!castlingRaw!.includes(c)) return false;
      const white = c === c.toUpperCase();
      const king = white ? 4 : 60;
      const rook = king + (c.toLowerCase() === 'k' ? 3 : -4);
      return board[king] === (white ? 'K' : 'k') && board[rook] === (white ? 'R' : 'r');
    })
    .join('');
  let ep = -1;
  if (epRaw !== '-') {
    const s = parseSquare(epRaw!);
    if (s < 0 || rankOf(s) !== (turn === 'w' ? 5 : 2)) throw new FenError('Érvénytelen en passant mező.');
    const pawn = s + (turn === 'w' ? -8 : 8);
    if (board[pawn] === (turn === 'w' ? 'p' : 'P') && !board[s]) ep = s;
  }
  if (!/^\d{1,4}$/.test(half!) || !/^\d{1,4}$/.test(full!)) throw new FenError('Érvénytelen lépésszámláló.');
  const pos: Position = { board, turn, castling, ep, halfmove: Number(half), fullmove: Math.max(1, Number(full)) };
  if (inCheck(pos, other(turn))) throw new FenError('Illegális állás: a nem lépésen lévő király sakkban áll.');
  if (attackersOf(board, kingSquare(board, turn), other(turn)).length > 2) {
    throw new FenError('Illegális állás: kettőnél több figura ad sakkot.');
  }
  return pos;
}

export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(pos);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const m of moves) nodes += perft(applyMove(pos, m), depth - 1);
  return nodes;
}
