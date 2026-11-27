/** One UCI engine child process. Runs one search at a time. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { type UciInfo, parseInfo } from './uci.ts';

export interface EngineCommand {
  command: string;
  args: string[];
}

export interface EngineOptions {
  threads: number;
  hashMb: number;
}

export interface SearchRequest {
  fen: string;
  depth: number;
  multipv: number;
  movetimeMs: number;
  signal?: AbortSignal;
  onInfo?: (info: UciInfo) => void;
}

export interface SearchOutcome {
  /** Deepest exact info per MultiPV index. */
  infos: UciInfo[];
  bestMove: string | null;
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

export class AbortedError extends Error {
  constructor() {
    super('Search cancelled');
    this.name = 'AbortedError';
  }
}

const HANDSHAKE_TIMEOUT = 20_000;
const SEARCH_GRACE = 15_000;

export class UciEngine {
  name = 'unknown UCI engine';
  alive = false;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private listener: ((line: string) => void) | null = null;
  private exitListener: ((e: Error) => void) | null = null;
  private applied = new Map<string, string>();
  private spec: EngineCommand;

  constructor(spec: EngineCommand) {
    this.spec = spec;
  }

  async start(options: EngineOptions): Promise<void> {
    const proc = spawn(this.spec.command, this.spec.args, { stdio: 'pipe', windowsHide: true });
    this.proc = proc;
    this.alive = true;
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr = (stderr + String(d)).slice(-500); });
    const died = (why: string) => {
      if (!this.alive || this.proc !== proc) return;
      this.alive = false;
      this.exitListener?.(new EngineError(`${why}${stderr ? `: ${stderr.trim().split('\n').at(-1)}` : ''}`));
    };
    proc.on('error', (e) => died(`Engine could not start (${e.message})`));
    proc.on('exit', (code, signal) => died(`Engine exited (${signal ?? code})`));
    proc.stdin.on('error', () => { /* reported through exit */ });
    createInterface({ input: proc.stdout }).on('line', (line) => this.listener?.(line.trim()));

    await this.command('uci', (line) => {
      if (line.startsWith('id name ')) this.name = line.slice(8, 128);
      return line === 'uciok';
    });
    this.setOption('Threads', String(options.threads));
    this.setOption('Hash', String(options.hashMb));
    await this.ready();
  }

  setOption(name: string, value: string): void {
    if (this.applied.get(name) === value) return;
    this.applied.set(name, value);
    this.write(`setoption name ${name} value ${value}`);
  }

  async search(req: SearchRequest): Promise<SearchOutcome> {
    if (req.signal?.aborted) throw new AbortedError();
    this.setOption('MultiPV', String(req.multipv));
    this.write(`position fen ${req.fen}`);
    await this.ready();
    if (req.signal?.aborted) throw new AbortedError();

    const latest = new Map<number, UciInfo>();
    let bestMove: string | null = null;
    const stop = () => this.write('stop');
    req.signal?.addEventListener('abort', stop, { once: true });
    try {
      await this.command(
        `go depth ${req.depth} movetime ${req.movetimeMs}`,
        (line) => {
          if (line.startsWith('bestmove')) {
            const m = line.split(/\s+/)[1];
            bestMove = m && m !== '(none)' && m !== '0000' ? m : null;
            return true;
          }
          const info = parseInfo(line);
          if (info) {
            latest.set(info.multipv, info);
            if (!req.signal?.aborted) req.onInfo?.(info);
          }
          return false;
        },
        req.movetimeMs + SEARCH_GRACE,
      );
    } finally {
      req.signal?.removeEventListener('abort', stop);
    }
    if (req.signal?.aborted) throw new AbortedError();
    return { infos: [...latest.values()].sort((a, b) => a.multipv - b.multipv), bestMove };
  }

  newGame(): void {
    this.write('ucinewgame');
  }

  dispose(): void {
    const proc = this.proc;
    this.proc = null;
    this.alive = false;
    if (!proc) return;
    try { proc.stdin.write('quit\n'); } catch { /* ignore */ }
    const killer = setTimeout(() => proc.kill('SIGKILL'), 1000);
    killer.unref();
    proc.once('exit', () => clearTimeout(killer));
  }

  private write(line: string): void {
    if (this.alive) this.proc?.stdin.write(line + '\n');
  }

  private ready(): Promise<void> {
    return this.command('isready', (line) => line === 'readyok');
  }

  private command(cmd: string, done: (line: string) => boolean, timeoutMs = HANDSHAKE_TIMEOUT): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.alive) return reject(new EngineError('Engine is not running'));
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.listener = null;
        this.exitListener = null;
        error ? reject(error) : resolve();
      };
      const timer = setTimeout(() => {
        // An unresponsive engine cannot be trusted for the next search.
        const error = new EngineError(`Engine did not answer "${cmd.split(' ')[0]}" in time`);
        finish(error);
        this.dispose();
      }, timeoutMs);
      this.listener = (line) => { if (done(line)) finish(); };
      this.exitListener = finish;
      this.write(cmd);
    });
  }
}
