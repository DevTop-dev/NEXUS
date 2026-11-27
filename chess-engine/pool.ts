/** Priority queue over a small pool of engine processes with crash recovery. */
import { availableParallelism } from 'node:os';
import {
  AbortedError, type EngineCommand, EngineError, type SearchOutcome, type SearchRequest, UciEngine,
} from './engine.ts';

export interface PoolSettings {
  poolSize: number;
  threads: number;
  hashMb: number;
  cpuLimitPercent: number;
}

/** Keeps total engine threads within the configured share of the machine's cores. */
export function resourcePlan(s: PoolSettings, cores = availableParallelism()): { workers: number; threads: number } {
  const budget = Math.max(1, Math.floor((cores * s.cpuLimitPercent) / 100));
  const workers = Math.max(1, Math.min(s.poolSize, budget));
  return { workers, threads: Math.max(1, Math.min(s.threads, Math.floor(budget / workers))) };
}

interface Job {
  request: SearchRequest;
  priority: number;
  attempts: number;
  resolve: (v: SearchOutcome & { engine: string }) => void;
  reject: (e: Error) => void;
}

interface Worker {
  engine: UciEngine | null;
  busy: boolean;
  generation: number;
}

export class QueueFullError extends Error {
  constructor() {
    super('The analysis queue is full');
    this.name = 'QueueFullError';
  }
}

const MAX_QUEUE = 200;
const FAILURE_COOLDOWN = 5000;

export class EnginePool {
  private workers: Worker[] = [];
  private queue: Job[] = [];
  private settings: PoolSettings;
  private generation = 0;
  private engineName: string | null = null;
  private lastError: string | null = null;
  private failedAt = 0;
  private starting = 0;
  private closed = false;
  private command: EngineCommand | null;
  private unavailableReason: string;

  constructor(command: EngineCommand | null, settings: PoolSettings, unavailableReason = 'No chess engine is installed') {
    this.command = command;
    this.settings = settings;
    this.unavailableReason = unavailableReason;
    this.resize();
  }

  status() {
    const plan = resourcePlan(this.settings);
    const live = this.workers.some((w) => w.engine?.alive);
    const state = !this.command || (this.lastError && !live)
      ? ('unavailable' as const)
      : this.starting ? ('starting' as const) : live ? ('ready' as const) : ('idle' as const);
    return {
      state,
      name: this.engineName,
      error: !this.command ? this.unavailableReason : this.lastError,
      busy: this.workers.filter((w) => w.busy).length,
      queued: this.queue.length,
      workers: plan.workers,
      threads: plan.threads,
    };
  }

  /** Starts the first worker so the status reflects reality before the first request. */
  async warmUp(): Promise<boolean> {
    const worker = this.workers[0];
    if (!this.command || !worker || worker.busy) return false;
    worker.busy = true;
    try {
      await this.ensureEngine(worker);
      return true;
    } catch {
      return false;
    } finally {
      worker.busy = false;
      this.pump();
    }
  }

  search(request: SearchRequest, priority = 0): Promise<SearchOutcome & { engine: string }> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new EngineError('Server is shutting down'));
      if (!this.command) return reject(new EngineError(this.unavailableReason));
      if (request.signal?.aborted) return reject(new AbortedError());
      if (this.queue.length >= MAX_QUEUE) return reject(new QueueFullError());
      const job: Job = { request, priority, attempts: 0, resolve, reject };
      request.signal?.addEventListener(
        'abort',
        () => {
          const i = this.queue.indexOf(job);
          if (i >= 0) {
            this.queue.splice(i, 1);
            reject(new AbortedError());
          }
        },
        { once: true },
      );
      this.enqueue(job);
      this.pump();
    });
  }

  reconfigure(settings: PoolSettings): void {
    this.settings = settings;
    this.generation++;
    this.lastError = null;
    this.failedAt = 0;
    this.resize();
    for (const w of this.workers) {
      if (!w.busy) this.recycle(w);
    }
    this.pump();
  }

  close(): void {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new EngineError('Server is shutting down'));
    for (const w of this.workers) this.recycle(w);
  }

  private enqueue(job: Job): void {
    const i = this.queue.findIndex((q) => q.priority < job.priority);
    if (i < 0) this.queue.push(job);
    else this.queue.splice(i, 0, job);
  }

  private resize(): void {
    const { workers } = resourcePlan(this.settings);
    while (this.workers.length < workers) this.workers.push({ engine: null, busy: false, generation: this.generation });
    for (let i = this.workers.length - 1; i >= 0 && this.workers.length > workers; i--) {
      if (!this.workers[i]!.busy) {
        this.recycle(this.workers[i]!);
        this.workers.splice(i, 1);
      }
    }
  }

  private recycle(w: Worker): void {
    w.engine?.dispose();
    w.engine = null;
  }

  private async ensureEngine(w: Worker): Promise<UciEngine> {
    if (w.engine?.alive && w.generation === this.generation) return w.engine;
    this.recycle(w);
    if (this.lastError && Date.now() - this.failedAt < FAILURE_COOLDOWN) throw new EngineError(this.lastError);
    const plan = resourcePlan(this.settings);
    const engine = new UciEngine(this.command!);
    this.starting++;
    try {
      await engine.start({ threads: plan.threads, hashMb: this.settings.hashMb });
    } catch (e) {
      engine.dispose();
      this.lastError = (e as Error).message;
      this.failedAt = Date.now();
      throw e;
    } finally {
      this.starting--;
    }
    w.engine = engine;
    w.generation = this.generation;
    this.engineName = engine.name;
    this.lastError = null;
    return engine;
  }

  private pump(): void {
    for (const w of this.workers) {
      if (!this.queue.length || this.closed) return;
      if (!w.busy) void this.run(w, this.queue.shift()!);
    }
  }

  private async run(w: Worker, job: Job): Promise<void> {
    w.busy = true;
    try {
      const engine = await this.ensureEngine(w);
      const outcome = await engine.search(job.request);
      job.resolve({ ...outcome, engine: engine.name });
    } catch (e) {
      const error = e as Error;
      const crashed = error instanceof EngineError && w.engine !== null && !w.engine.alive;
      if (crashed) this.recycle(w);
      // One transparent retry after a crash; a second failure is reported.
      if (crashed && job.attempts++ === 0 && !job.request.signal?.aborted) this.enqueue(job);
      else {
        if (error instanceof EngineError) this.lastError = w.engine?.alive ? null : error.message;
        job.reject(error);
      }
    } finally {
      w.busy = false;
      if (w.generation !== this.generation) this.recycle(w);
      this.resize();
      this.pump();
    }
  }
}
