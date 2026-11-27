import { formatScore } from '../../../shared/analysis/evaluation.ts';
import type { PositionFeatures } from '../../../shared/analysis/features.ts';
import type { AnalysisResult } from '../../../shared/types.ts';

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    strategy: { type: 'array', items: { type: 'string' } },
    tactics: { type: 'array', items: { type: 'string' } },
    kingSafety: { type: 'string' },
    weaknesses: { type: 'array', items: { type: 'string' } },
    plans: { type: 'array', items: { type: 'string' } },
    mistake: { type: 'string' },
  },
  required: ['summary', 'strategy', 'tactics', 'kingSafety', 'weaknesses', 'plans', 'mistake'],
} as const;

/** Only engine output and computed facts go to the model: no names, ids or PGN headers. */
export function buildMessages(result: AnalysisResult, features: PositionFeatures, language: 'hu' | 'en') {
  const system = [
    'You are a chess coach. You explain positions in plain, precise language.',
    'The engine analysis below is authoritative: never contradict its evaluation or recommend a different best move.',
    'Use only the facts provided. If something is not in the data, do not claim it.',
    'Mention moves only if they appear in the engine lines or in the last-move data, written in English algebraic notation (K, Q, R, B, N) exactly as given.',
    language === 'hu' ? 'Answer in Hungarian.' : 'Answer in English.',
    'Reply with a single JSON object with the keys summary, strategy, tactics, kingSafety, weaknesses, plans, mistake.',
    'summary: 2-3 sentences. Arrays: 0-4 short items each. mistake: explain the last move only if it was an inaccuracy, mistake or blunder, otherwise an empty string.',
  ].join('\n');
  const data = {
    fen: result.fen,
    sideToMove: features.sideToMove === 'w' ? 'white' : 'black',
    gameOver: result.terminal,
    engine: {
      depth: result.depth,
      scoresFrom: 'white point of view; positive favours white; M3 = mate in 3',
      lines: result.lines.map((l) => ({ rank: l.rank, score: formatScore(l.score), moves: l.san.slice(0, 8).join(' ') })),
    },
    lastMove: result.lastMove
      ? {
          move: result.lastMove.san, grade: result.lastMove.classification,
          winChanceLost: result.lastMove.winLoss, engineBest: result.lastMove.bestSan,
        }
      : null,
    facts: features,
  };
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(data) },
  ];
}
