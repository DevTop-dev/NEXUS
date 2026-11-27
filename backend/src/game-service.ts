/** Analyses every position of a PGN and grades each move from engine data. */
import { randomUUID } from 'node:crypto';
import { classifyMove, summarize } from '../../shared/analysis/evaluation.ts';
import { applyMove, findUciMove, gameStatus, parseFen, parsePgn, toFen } from '../../shared/chess/index.ts';
import type { GameMoveRecord, GameRecord, Score } from '../../shared/types.ts';
import type { AnalysisService } from './analysis-service.ts';

export class GameService {
  private analysis: AnalysisService;

  constructor(analysis: AnalysisService) {
    this.analysis = analysis;
  }

  async analyzeGame(
    pgn: string, depth: number, signal: AbortSignal, onProgress: (done: number, total: number) => void,
  ): Promise<GameRecord> {
    const game = parsePgn(pgn);
    const positions = [parseFen(game.startFen)];
    for (const ply of game.plies) {
      const p = positions.at(-1)!;
      positions.push(applyMove(p, findUciMove(p, ply.uci)!));
    }
    const evaluations: { lines: Awaited<ReturnType<AnalysisService['evaluate']>>['core']['lines']; score: Score }[] = [];
    let engine = 'rules';
    for (let i = 0; i < positions.length; i++) {
      const position = positions[i]!;
      // Interactive requests outrank batch work in the engine queue.
      const { core } = await this.analysis.evaluate(position, depth, 2, { signal, priority: -1 });
      if (core.engine !== 'rules') engine = core.engine;
      const end = gameStatus(position);
      const score: Score = core.lines[0]?.score ??
        (end === 'checkmate' ? { type: 'mate', value: position.turn === 'w' ? -1 : 1 } : { type: 'cp', value: 0 });
      evaluations.push({ lines: core.lines, score });
      onProgress(i + 1, positions.length);
    }
    const moves: GameMoveRecord[] = game.plies.map((ply, i) => {
      const verdict = classifyMove({
        position: positions[i]!, playedUci: ply.uci,
        before: evaluations[i]!.lines, after: evaluations[i + 1]!.score,
      });
      return {
        ...verdict, ply: ply.ply, color: ply.color, moveNumber: ply.moveNumber,
        fenAfter: toFen(positions[i + 1]!), score: evaluations[i + 1]!.score,
      };
    });
    return {
      id: randomUUID(), createdAt: new Date().toISOString(), headers: { ...game.headers }, result: game.result,
      depth, engine, startFen: game.startFen, startScore: evaluations[0]!.score, moves,
      white: summarize(moves, 'w'), black: summarize(moves, 'b'),
    };
  }
}
