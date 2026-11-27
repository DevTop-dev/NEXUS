/** SAN and PGN support. */
import {
  type Move, type Position, START_FEN, applyMove, fileOf, inCheck, legalMoves, moveToUci,
  parseFen, rankOf, squareName, toFen, typeOf,
} from './board.ts';

export function toSan(pos: Position, m: Move, legal: Move[] = legalMoves(pos)): string {
  let san: string;
  if (m.flag === 'castle-k') san = 'O-O';
  else if (m.flag === 'castle-q') san = 'O-O-O';
  else {
    const t = typeOf(m.piece);
    const target = squareName(m.to);
    if (t === 'p') {
      san = (m.captured ? 'abcdefgh'[fileOf(m.from)] + 'x' : '') + target;
      if (m.promotion) san += '=' + m.promotion.toUpperCase();
    } else {
      const rivals = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      let dis = '';
      if (rivals.length) {
        if (!rivals.some((o) => fileOf(o.from) === fileOf(m.from))) dis = 'abcdefgh'[fileOf(m.from)]!;
        else if (!rivals.some((o) => rankOf(o.from) === rankOf(m.from))) dis = String(rankOf(m.from) + 1);
        else dis = squareName(m.from);
      }
      san = t.toUpperCase() + dis + (m.captured ? 'x' : '') + target;
    }
  }
  const next = applyMove(pos, m);
  if (inCheck(next)) san += legalMoves(next).length ? '+' : '#';
  return san;
}

const normalizeSan = (s: string): string =>
  s.replace(/0/g, 'O').replace(/[+#!?]+$/g, '').replace(/=/g, '');

export function parseSan(pos: Position, text: string): Move | undefined {
  const want = normalizeSan(text.trim());
  const legal = legalMoves(pos);
  return legal.find((m) => normalizeSan(toSan(pos, m, legal)) === want);
}

/** Converts an engine principal variation (UCI) to SAN, stopping at the first illegal move. */
export function pvToSan(start: Position, pv: string[], max = 16): string[] {
  const out: string[] = [];
  let pos = start;
  for (const uci of pv.slice(0, max)) {
    const legal = legalMoves(pos);
    const m = legal.find((x) => moveToUci(x) === uci);
    if (!m) break;
    out.push(toSan(pos, m, legal));
    pos = applyMove(pos, m);
  }
  return out;
}

export interface PgnPly {
  ply: number;
  san: string;
  uci: string;
  color: 'w' | 'b';
  moveNumber: number;
  fenBefore: string;
  fenAfter: string;
}

export interface PgnGame {
  headers: Record<string, string>;
  startFen: string;
  plies: PgnPly[];
  result: string;
}

export class PgnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PgnError';
  }
}

export const MAX_PGN_LENGTH = 100_000;
export const MAX_PLIES = 600;
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

/** Parses the first game of a PGN text. Comments, NAGs and side variations are skipped. */
export function parsePgn(text: string): PgnGame {
  if (text.length > MAX_PGN_LENGTH) throw new PgnError('A PGN túl hosszú.');
  const headers: Record<string, string> = Object.create(null);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const h = /^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]$/.exec(line);
    if (!h) break;
    headers[h[1]!] = h[2]!.replace(/\\(["\\])/g, '$1').slice(0, 200);
  }
  const body = lines.slice(i).filter((l) => !l.startsWith('%')).join('\n');

  const tokens: string[] = [];
  let depth = 0;
  let k = 0;
  while (k < body.length) {
    const c = body[k]!;
    if (c === '{') {
      const end = body.indexOf('}', k);
      if (end < 0) throw new PgnError('Lezáratlan megjegyzés a PGN-ben.');
      k = end + 1;
    } else if (c === ';') {
      const end = body.indexOf('\n', k);
      k = end < 0 ? body.length : end + 1;
    } else if (c === '(') { depth++; k++; }
    else if (c === ')') {
      if (--depth < 0) throw new PgnError('Hibás zárójelezés a PGN-ben.');
      k++;
    } else if (/\s/.test(c)) k++;
    else {
      let j = k;
      while (j < body.length && !/[\s{}();]/.test(body[j]!)) j++;
      const word = body.slice(k, j);
      k = j;
      if (depth > 0) continue;
      if (word.startsWith('[')) break; // next game starts
      tokens.push(word);
      if (RESULTS.has(word)) break;
    }
  }
  if (depth !== 0) throw new PgnError('Lezáratlan variáció a PGN-ben.');

  const startFen = headers['FEN'] ?? START_FEN;
  let pos = parseFen(startFen);
  const plies: PgnPly[] = [];
  let result = headers['Result'] ?? '*';
  for (let token of tokens) {
    if (RESULTS.has(token)) { result = token; break; }
    token = token.replace(/^\d+\.(\.\.)?/, '').replace(/^\.+/, '');
    if (!token || /^\$\d+$/.test(token) || /^[!?]+$/.test(token) || token === 'e.p.') continue;
    const m = parseSan(pos, token);
    if (!m) throw new PgnError(`Érvénytelen vagy illegális lépés: "${token.slice(0, 12)}" (${pos.fullmove}. lépés).`);
    if (plies.length >= MAX_PLIES) throw new PgnError('A játszma túl hosszú.');
    const fenBefore = toFen(pos);
    const san = toSan(pos, m);
    const next = applyMove(pos, m);
    plies.push({ ply: plies.length + 1, san, uci: moveToUci(m), color: pos.turn, moveNumber: pos.fullmove, fenBefore, fenAfter: toFen(next) });
    pos = next;
  }
  if (plies.length === 0) throw new PgnError('A PGN nem tartalmaz lépést.');
  return { headers, startFen: toFen(parseFen(startFen)), plies, result };
}

export function writePgn(headers: Record<string, string>, plies: Pick<PgnPly, 'san' | 'color' | 'moveNumber'>[], result = '*'): string {
  const head = Object.entries({ ...headers, Result: result })
    .map(([k, v]) => `[${k} "${v.replace(/(["\\])/g, '\\$1')}"]`)
    .join('\n');
  const body: string[] = [];
  plies.forEach((p, i) => {
    if (p.color === 'w') body.push(`${p.moveNumber}.`);
    else if (i === 0) body.push(`${p.moveNumber}...`);
    body.push(p.san);
  });
  body.push(result);
  return `${head}\n\n${body.join(' ')}\n`;
}
