/** Application core shared by the REST and WebSocket transports. */
import { availableParallelism } from 'node:os';
import type { EngineCommand } from '../../chess-engine/engine.ts';
import { EnginePool } from '../../chess-engine/pool.ts';
import type { Store } from '../../database/store.ts';
import { type AnalyzeRequest, type GameRequest, settingsSchema } from '../../shared/protocol.ts';
import {
  type AnalysisRecord, type AnalysisResult, type ClientSource, DEFAULT_SETTINGS, type Explanation,
  type GameRecord, type Settings, type SystemStatus, VERSION,
} from '../../shared/types.ts';
import { Explainer } from './ai/explainer.ts';
import { WorkersAi } from './ai/cloudflare.ts';
import { AnalysisService } from './analysis-service.ts';
import type { Config } from './config.ts';
import { AppError } from './errors.ts';
import { FairPlayGuard } from './fairplay.ts';
import { GameService } from './game-service.ts';
import { Auth, type Principal, RateLimiter } from './security.ts';

export interface PlatformOptions {
  config: Config;
  store: Store;
  engine: { command: EngineCommand | null; description: string };
  fairplayTtlMs?: number;
}

const RECENT = 200;

function mergeSettings(saved: Settings | null): Settings {
  const merged = {
    engine: { ...DEFAULT_SETTINGS.engine, ...saved?.engine },
    ai: { ...DEFAULT_SETTINGS.ai, ...saved?.ai },
    history: { ...DEFAULT_SETTINGS.history, ...saved?.history },
  };
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : structuredClone(DEFAULT_SETTINGS);
}

export class Platform {
  readonly config: Config;
  readonly store: Store;
  readonly auth: Auth;
  readonly fairplay: FairPlayGuard;
  readonly aiLimiter = new RateLimiter(20, 60_000);
  // Generous enough for stepping quickly through a game; superseded searches are aborted anyway.
  readonly analyzeLimiter = new RateLimiter(600, 60_000);
  readonly pool: EnginePool;
  readonly analysis: AnalysisService;
  readonly explainer: Explainer;
  settings: Settings;
  connectionCounts: () => SystemStatus['connections'] = () => ({ total: 0, webapp: 0, userscript: 0 });
  /** Set by the WebSocket hub so web app clients can follow userscript analyses. */
  mirror: (result: AnalysisResult) => void = () => {};

  private games: GameService;
  private active = new Set<AbortController>();
  private gameJobs = new Set<string>();
  private recent = new Map<string, AnalysisResult>();
  private started = Date.now();
  private dbError: string | null = null;
  private cpu = { usage: process.cpuUsage(), at: Date.now(), percent: 0 };
  private timer: ReturnType<typeof setInterval>;

  private constructor(options: PlatformOptions, settings: Settings) {
    this.config = options.config;
    this.store = options.store;
    this.settings = settings;
    this.auth = new Auth(options.config.accessKey, options.config.sessionSecret, options.store);
    this.fairplay = new FairPlayGuard(options.fairplayTtlMs);
    this.pool = new EnginePool(options.engine.command, settings.engine, options.engine.description);
    this.analysis = new AnalysisService(this.pool, () => this.settings.engine);
    this.games = new GameService(this.analysis);
    this.explainer = new Explainer(new WorkersAi(options.config.cloudflare), () => this.settings.ai);
    this.fairplay.onChange((locked) => {
      if (locked) for (const c of this.active) c.abort();
    });
    this.timer = setInterval(() => void this.sample(), 5000);
    this.timer.unref();
  }

  static async create(options: PlatformOptions): Promise<Platform> {
    await options.store.init();
    return new Platform(options, mergeSettings(await options.store.getSettings()));
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.fairplay.close();
    for (const c of this.active) c.abort();
    this.pool.close();
    await this.store.close();
  }

  private authorizeSource(principal: Principal, context: { source: ClientSource; page?: 'analysis' | undefined }): ClientSource {
    if (principal.scope === 'userscript') {
      if (context.source !== 'userscript' || context.page !== 'analysis') {
        throw new AppError('FORBIDDEN', 'A userscript csak elemzőtábláról kérhet elemzést.', 403);
      }
      return 'userscript';
    }
    return context.source;
  }

  /** Runs work that must stop immediately if a fair-play lock appears. */
  private async guarded<T>(signal: AbortSignal, work: (s: AbortSignal) => Promise<T>): Promise<T> {
    this.fairplay.assertUnlocked();
    const controller = new AbortController();
    const forward = () => controller.abort();
    if (signal.aborted) controller.abort();
    signal.addEventListener('abort', forward, { once: true });
    this.active.add(controller);
    try {
      const value = await work(controller.signal);
      this.fairplay.assertUnlocked();
      return value;
    } catch (e) {
      this.fairplay.assertUnlocked();
      throw e;
    } finally {
      this.active.delete(controller);
      signal.removeEventListener('abort', forward);
    }
  }

  async analyze(
    principal: Principal, request: AnalyzeRequest, signal: AbortSignal,
    onProgress?: (partial: AnalysisResult) => void,
  ): Promise<AnalysisResult> {
    const source = this.authorizeSource(principal, request.context);
    if (!this.analyzeLimiter.allow(principal.id)) throw new AppError('RATE_LIMITED', 'Túl sok elemzési kérés. Várj egy kicsit.', 429);
    return this.guarded(signal, async (s) => {
      const result = await this.analysis.analyze(request, {
        signal: s,
        priority: 1,
        ...(onProgress ? { onProgress: (p: AnalysisResult) => { if (!this.fairplay.locked) onProgress(p); } } : {}),
      });
      this.remember(result);
      // Cache hits are repeats of a position that is already in the history.
      if (this.settings.history.enabled && !result.terminal && !result.cached) {
        await this.persist({ id: result.analysisId, createdAt: result.createdAt, source, result });
      }
      if (source === 'userscript') this.mirror(result);
      return result;
    });
  }

  async analyzeGame(
    principal: Principal, request: GameRequest, signal: AbortSignal, onProgress: (done: number, total: number) => void,
  ): Promise<GameRecord> {
    this.authorizeSource(principal, request.context);
    if (this.gameJobs.has(principal.id)) throw new AppError('BUSY', 'Már fut egy játszmaelemzés.', 409);
    this.gameJobs.add(principal.id);
    try {
      return await this.guarded(signal, async (s) => {
        const game = await this.games.analyzeGame(request.pgn, request.depth ?? this.settings.engine.gameDepth, s, onProgress);
        if (this.settings.history.enabled) await this.store.saveGame(game);
        return game;
      });
    } finally {
      this.gameJobs.delete(principal.id);
    }
  }

  async explain(principal: Principal, analysisId: string, language?: 'hu' | 'en'): Promise<Explanation> {
    this.fairplay.assertUnlocked();
    if (!this.aiLimiter.allow(principal.id)) throw new AppError('RATE_LIMITED', 'Túl sok magyarázatkérés. Várj egy percet.', 429);
    const result = this.recent.get(analysisId) ?? (await this.store.getAnalysis(analysisId))?.result;
    if (!result) throw new AppError('NOT_FOUND', 'Az elemzés nem található. Futtasd újra.', 404);
    const explanation = await this.explainer.explain(result, language);
    this.fairplay.assertUnlocked();
    return explanation;
  }

  async history(limit: number) {
    this.fairplay.assertUnlocked();
    const [analyses, games] = await Promise.all([this.store.listAnalyses(limit, 0), this.store.listGames(limit, 0)]);
    return { analyses: analyses.items, games: games.items };
  }

  async updateSettings(input: unknown): Promise<Settings> {
    const parsed = settingsSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new AppError('BAD_MESSAGE', `Érvénytelen beállítás: ${issue?.path.join('.')} – ${issue?.message}`);
    }
    const previous = this.settings;
    await this.store.saveSettings(parsed.data);
    this.settings = parsed.data;
    if (JSON.stringify(previous.engine) !== JSON.stringify(parsed.data.engine)) {
      this.analysis.clearCache();
      this.pool.reconfigure(parsed.data.engine);
      void this.pool.warmUp();
    }
    if (JSON.stringify(previous.ai) !== JSON.stringify(parsed.data.ai)) this.explainer.resetStatus();
    return parsed.data;
  }

  status(): SystemStatus {
    const a = this.analysis.stats;
    const memory = process.memoryUsage();
    return {
      version: VERSION,
      uptimeSec: Math.round((Date.now() - this.started) / 1000),
      engine: this.pool.status(),
      ai: this.explainer.status(),
      database: { kind: this.store.kind, ok: !this.dbError, persistent: this.store.kind === 'postgres', error: this.dbError },
      connections: this.connectionCounts(),
      fairplay: { locked: this.fairplay.locked },
      stats: {
        analyses: a.analyses, cacheHits: a.cacheHits, failures: a.failures,
        avgTimeMs: a.searches ? Math.round(a.totalTime / a.searches) : 0,
        avgNps: a.searches ? Math.round(a.totalNps / a.searches) : 0,
        recentTimesMs: [...a.recent],
      },
      process: {
        rssMb: Math.round(memory.rss / 1048576), heapMb: Math.round(memory.heapUsed / 1048576),
        cpuPercent: this.cpu.percent, cores: availableParallelism(),
      },
    };
  }

  private remember(result: AnalysisResult): void {
    this.recent.set(result.analysisId, result);
    if (this.recent.size > RECENT) this.recent.delete(this.recent.keys().next().value!);
  }

  private async persist(record: AnalysisRecord): Promise<void> {
    try {
      await this.store.saveAnalysis(record, this.settings.history.maxAnalyses);
      this.dbError = null;
    } catch (e) {
      // A database outage must not block live analysis; it is surfaced in the status.
      console.error('History write failed:', (e as Error).message);
      this.dbError = 'Az előzmények mentése sikertelen.';
    }
  }

  private async sample(): Promise<void> {
    const now = Date.now();
    const diff = process.cpuUsage(this.cpu.usage);
    this.cpu = {
      usage: process.cpuUsage(), at: now,
      percent: Math.round(((diff.user + diff.system) / 1000 / Math.max(1, now - this.cpu.at)) * 100),
    };
    try {
      await this.store.ping();
      this.dbError = null;
    } catch {
      this.dbError = 'Az adatbázis nem érhető el.';
    }
  }
}
