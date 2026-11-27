import type { Score } from '../shared/types.ts';

export interface UciInfo {
  depth: number;
  multipv: number;
  /** Side-to-move point of view, as reported by the engine. */
  score: Score;
  nodes: number;
  nps: number;
  timeMs: number;
  pv: string[];
}

const UCI_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Returns null for lines without an exact score and principal variation. */
export function parseInfo(line: string): UciInfo | null {
  if (!line.startsWith('info ')) return null;
  const t = line.split(/\s+/);
  const info: UciInfo = { depth: 0, multipv: 1, score: { type: 'cp', value: 0 }, nodes: 0, nps: 0, timeMs: 0, pv: [] };
  let scored = false;
  for (let i = 1; i < t.length; i++) {
    const num = () => Number(t[++i]) || 0;
    switch (t[i]) {
      case 'string': return null;
      case 'depth': info.depth = num(); break;
      case 'multipv': info.multipv = num(); break;
      case 'nodes': info.nodes = num(); break;
      case 'nps': info.nps = num(); break;
      case 'time': info.timeMs = num(); break;
      case 'score': {
        const type = t[++i];
        if (type !== 'cp' && type !== 'mate') return null;
        info.score = { type, value: num() };
        scored = true;
        break;
      }
      case 'lowerbound':
      case 'upperbound':
        return null; // search window bounds are not final evaluations
      case 'pv':
        for (i++; i < t.length && UCI_MOVE.test(t[i]!); i++) info.pv.push(t[i]!);
        break;
    }
  }
  return scored && info.depth > 0 && info.pv.length ? info : null;
}
