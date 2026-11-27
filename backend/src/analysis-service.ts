/** Engine analysis with caching, in-flight de-duplication and move classification. */
import { randomUUID } from 'node:crypto';
import { AbortedError } from '../../chess-engine/engine.ts';
import type { EnginePool } from '../../chess-engine/pool.ts';
import type { UciInfo } from '../../chess-engine/uci.ts';
import { classifyMove, povScore } from '../../shared/analysis/evaluation.ts';
import { type Position, applyMove, findUciMove, gameStatus, parseFen, pvToSan, toFen } from '../../shared/chess/index.ts';
import type { AnalysisResult, EngineLine, EngineSettings, MoveVerdict, TerminalStatus } from '../../shared/types.ts';
import { AppError } from './errors.ts';

export interface SearchParams {
  fen: string;
  depth?: number | undefined;
  multipv?: number | undefined;
  previous?: { fen: string; move: string } | undefined;
}

export interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (partial: AnalysisResult) => void;
  priority?: number;
}

type Core = Omit<AnalysisResult, 'analysisId' | 'cached' | 'lastMove' | 'createdAt'>;

interface Flight {
  promise: Promise<Core>;
  controller: AbortController;
  listeners: Set<(c: Core) => void>;
  waiters: number;
}

const CACHE_SIZE = 600;
const PROGRESS_INTERVAL = 120;

export class AnalysisService {
  readonly stats = { analyses: 0, cacheHits: 0, failures: 0, totalTime: 0, totalNps: 0, searches: 0, recent: [] as number[] };
  private cache = new Map<string, Core>();
  private flights = new Map<string, Flight>();
  private pool: EnginePool;
  private settings: () => EngineSettings;

  constructor(pool: EnginePool, settings: () => EngineSettings) {
    this.pool = pool;
    this.settings = settings;
  }

  clearCache(): void {
    this.cache.clear();
  }

  async analyze(params: SearchParams, options: RunOptions = {}): Promise<AnalysisResult> {
    const position = parseFen(params.fen);
    const previous = params.previous ? this.checkPrevious(params.previous, position) : null;
    const s = this.settings();
    const depth = params.depth ?? s.depth;
    const multipv = params.multipv ?? s.multipv;
    const base = { analysisId: randomUUID(), createdAt: new Date().toISOString() };

    const main = await this.evaluate(position, depth, multipv, options, (core) =>
      options.onProgress?.({ ...base, ...core, cached: false }),
    );
    let lastMove: MoveVerdict | undefined;
    if (previous) {
      // The previous position needs two lines so that "only good move" can be judged.
      const before = await this.evaluate(previous.position, depth, Math.max(2, multipv), options);
      if (before.core.lines.length) {
        lastMove = classifyMove({
          position: previous.position, playedUci: previous.move,
          before: before.core.lines, after: main.core.lines[0]?.score ?? null,
        });
      }
    }
    this.stats.analyses++;
    return { ...base, ...main.core, cached: main.cached, ...(lastMove ? { lastMove } : {}) };
  }

  private checkPrevious(previous: { fen: string; move: string }, current: Position) {
    const position = parseFen(previous.fen);
    const move = findUciMove(position, previous.move);
    if (!move || toFen(applyMove(position, move)).split(' ').slice(0, 2).join(' ') !== toFen(current).split(' ').slice(0, 2).join(' ')) {
      throw new AppError('INVALID_MOVE', 'Az előző lépés nem vezet a megadott álláshoz.');
    }
    return { position, move: previous.move };
  }

  /** Evaluates one position. Identical concurrent requests share a single engine search. */
  async evaluate(
    position: Position, depth: number, multipv: number, options: RunOptions,
    onProgress?: (core: Core) => void,
  ): Promise<{ core: Core; cached: boolean }> {
    if (options.signal?.aborted) throw new AbortedError();
    const fen = toFen(position);
    const status = gameStatus(position);
    if (status === 'checkmate' || status === 'stalemate') return { core: this.terminal(fen, status), cached: false };

    const movetimeMs = this.settings().movetimeMs;
    // The move counters do not change the evaluation, except close to the fifty-move rule.
    const keyFen = fen.split(' ').slice(0, position.halfmove > 80 ? 5 : 4).join(' ');
    const key = `${keyFen}|${depth}|${multipv}|${movetimeMs}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      this.stats.cacheHits++;
      return { core: { ...hit, fen }, cached: true };
    }

    let flight = this.flights.get(key);
    if (!flight || flight.controller.signal.aborted) {
      flight = this.start(key, position, depth, multipv, movetimeMs, options.priority ?? 0);
    }
    const f = flight;
    f.waiters++;
    const listener = onProgress ? (c: Core) => onProgress({ ...c, fen }) : null;
    if (listener) f.listeners.add(listener);
    let onAbort: (() => void) | undefined;
    try {
      const core = await Promise.race([
        f.promise,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new AbortedError());
          options.signal?.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
      return { core: { ...core, fen }, cached: false };
    } finally {
      if (onAbort) options.signal?.removeEventListener('abort', onAbort);
      if (listener) f.listeners.delete(listener);
      // The engine search stops only when nobody is waiting for it any more.
      if (--f.waiters === 0 && options.signal?.aborted) f.controller.abort();
    }
  }

  private start(key: string, position: Position, depth: number, multipv: number, movetimeMs: number, priority: number): Flight {
    const fen = toFen(position);
    const controller = new AbortController();
    const listeners = new Set<(c: Core) => void>();
    const infos = new Map<number, UciInfo>();
    let lastSent = 0;
    const started = Date.now();

    const build = (engine: string, complete: boolean): Core => {
      const list = [...infos.values()].sort((a, b) => a.multipv - b.multipv);
      const lines: EngineLine[] = list.map((i) => ({
        rank: i.multipv, depth: i.depth, score: povScore(i.score, position.turn),
        pv: i.pv.slice(0, 16), san: pvToSan(position, i.pv),
      }));
      return {
        fen, targetDepth: depth, multipv, lines, engine, complete, terminal: null,
        depth: lines[0]?.depth ?? 0,
        nodes: Math.max(0, ...list.map((i) => i.nodes)),
        nps: list[0]?.nps ?? 0,
        timeMs: Date.now() - started,
      };
    };

    const promise = this.pool
      .search(
        {
          fen, depth, multipv, movetimeMs, signal: controller.signal,
          onInfo: (info) => {
            infos.set(info.multipv, info);
            const now = Date.now();
            if (listeners.size && now - lastSent >= PROGRESS_INTERVAL) {
              lastSent = now;
              const partial = build(this.pool.status().name ?? 'engine', false);
              for (const fn of listeners) fn(partial);
            }
          },
        },
        priority,
      )
      .then((outcome) => {
        for (const i of outcome.infos) infos.set(i.multipv, i);
        const core = build(outcome.engine, true);
        if (!core.lines.length || !core.lines[0]!.san.length) {
          throw new AppError('ENGINE_ERROR', 'A motor nem adott érvényes változatot.', 503);
        }
        core.lines = core.lines.filter((l) => l.san.length);
        this.cache.set(key, core);
        if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
        this.stats.searches++;
        this.stats.totalTime += core.timeMs;
        this.stats.totalNps += core.nps;
        this.stats.recent.push(core.timeMs);
        if (this.stats.recent.length > 40) this.stats.recent.shift();
        return core;
      })
      .catch((e) => {
        if (!(e instanceof AbortedError)) this.stats.failures++;
        throw e;
      })
      .finally(() => {
        if (this.flights.get(key)?.controller === controller) this.flights.delete(key);
      });
    promise.catch(() => { /* delivered to waiters */ });
    const flight: Flight = { promise, controller, listeners, waiters: 0 };
    this.flights.set(key, flight);
    return flight;
  }

  private terminal(fen: string, terminal: TerminalStatus): Core {
    return { fen, depth: 0, targetDepth: 0, multipv: 0, lines: [], nodes: 0, nps: 0, timeMs: 0, engine: 'rules', complete: true, terminal };
  }
}
