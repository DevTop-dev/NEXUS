/**
 * Fair-play lock: while any userscript tab reports an ongoing game, the whole
 * server refuses to analyse. Locks expire only if their heartbeat stops.
 */
import { FAIRPLAY_TTL_MS } from '../../shared/constants.ts';
import { AppError } from './errors.ts';

export class FairPlayGuard {
  private holders = new Map<string, number>();
  private listeners = new Set<(locked: boolean) => void>();
  private last = false;
  private timer: ReturnType<typeof setInterval>;
  private ttl: number;

  constructor(ttl = FAIRPLAY_TTL_MS, sweepMs = 5000) {
    this.ttl = ttl;
    this.timer = setInterval(() => this.notify(), sweepMs);
    this.timer.unref();
  }

  report(holder: string, active: boolean): void {
    if (active) {
      if (this.holders.size >= 100 && !this.holders.has(holder)) return; // already locked
      this.holders.set(holder, Date.now() + this.ttl);
    } else this.holders.delete(holder);
    this.notify();
  }

  get locked(): boolean {
    const now = Date.now();
    for (const [k, expiry] of this.holders) if (expiry <= now) this.holders.delete(k);
    return this.holders.size > 0;
  }

  assertUnlocked(): void {
    if (this.locked) {
      throw new AppError('FAIRPLAY_LOCK', 'Fair-play zár: folyamatban lévő játszma érzékelve. Az elemzés a játszma végéig le van tiltva.', 423);
    }
  }

  onChange(fn: (locked: boolean) => void): void {
    this.listeners.add(fn);
  }

  close(): void {
    clearInterval(this.timer);
  }

  private notify(): void {
    const now = this.locked;
    if (now === this.last) return;
    this.last = now;
    for (const fn of this.listeners) fn(now);
  }
}
