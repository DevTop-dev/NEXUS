import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Classification } from '../../shared/types.ts';
import { CLASS_LABEL } from '../../shared/analysis/evaluation.ts';
import { useNexus } from './context.tsx';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card p-3.5 sm:p-5 rise min-w-0', className)}>
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-[.18em] text-muted">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{subtitle}</p>
      </div>
      {action}
    </header>
  );
}

/** filled = healthy, ring = idle / unknown, blinking = needs attention. */
export type Tone = 'ok' | 'idle' | 'bad';
export function Dot({ tone }: { tone: Tone }) {
  return (
    <span aria-hidden className={cx(
      'inline-block size-2 shrink-0 rounded-full',
      tone === 'ok' && 'bg-white shadow-[0_0_10px_2px_rgba(255,255,255,.55)]',
      tone === 'idle' && 'border border-muted',
      tone === 'bad' && 'pulse border border-white bg-transparent',
    )} />
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="card p-4 rise min-w-0">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-[.16em] text-muted">{tone && <Dot tone={tone} />}{label}</div>
      <div className="mt-2 truncate text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-1 truncate text-xs text-muted" title={typeof hint === 'string' ? hint : undefined}>{hint}</div>}
    </div>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
      <span className="text-muted">{label}</span>
      <span className="min-w-0 text-right break-words tabular-nums">{children}</span>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">{children}</p>;
}

export function Notice({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return (
    <div role={strong ? 'alert' : 'status'} className={cx('rounded-xl border px-4 py-3 text-sm', strong ? 'border-white bg-hover' : 'border-line bg-panel text-muted')}>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-4 py-2 text-sm">
      <span>{label}</span>
      <span className={cx('relative h-6 w-11 shrink-0 rounded-full border transition-colors', checked ? 'border-white bg-white' : 'border-line bg-panel')}>
        <span className={cx('absolute top-[3px] size-4 rounded-full transition-all', checked ? 'left-[22px] bg-black' : 'left-[3px] bg-muted')} />
      </span>
    </button>
  );
}

export function Range({ label, value, min, max, step = 1, unit = '', help, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; help?: string; onChange: (v: number) => void }) {
  return (
    <label className="block py-2">
      <span className="flex justify-between text-sm"><span>{label}</span><span className="font-mono tabular-nums">{value}{unit}</span></span>
      <input type="range" className="mt-2 w-full accent-white" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {help && <span className="block text-xs text-muted">{help}</span>}
    </label>
  );
}

const MARK: Record<Classification, string> = { brilliant: '!!', best: '★', excellent: '!', good: '✓', inaccuracy: '?!', mistake: '?', blunder: '??' };
export function Grade({ value, compact }: { value: Classification; compact?: boolean }) {
  const strong = value === 'brilliant' || value === 'blunder';
  const weak = value === 'inaccuracy' || value === 'mistake';
  return (
    <span title={CLASS_LABEL[value]} className={cx(
      'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold',
      strong ? 'border-white bg-white text-black' : weak ? 'border-dashed border-white' : 'border-line text-muted',
    )}>
      <span className="font-mono">{MARK[value]}</span>{!compact && CLASS_LABEL[value]}
    </span>
  );
}

export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <Empty>Még nincs elég mérési adat.</Empty>;
  const max = Math.max(...values, 1);
  const points = values.map((v, i) => `${(i / (values.length - 1)) * 300},${76 - (v / max) * 70}`).join(' ');
  return (
    <figure>
      <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="h-24 w-full" role="img" aria-label={label}>
        <polygon points={`0,80 ${points} 300,80`} fill="rgba(255,255,255,.06)" />
        <polyline points={points} fill="none" stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-muted"><span>{label}</span><span>max {max} ms</span></figcaption>
    </figure>
  );
}

/** Loads data from the API and reloads on demand. */
export function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const { api, locked } = useNexus();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>('GET', path).then(
      (d) => { if (live) { setData(d); setError(null); } },
      (e: Error) => { if (live) { setData(null); setError(e.message); } },
    );
    return () => { live = false; };
  }, [path, tick, locked, api, ...deps]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload };
}

export const dateTime = (iso: string) => new Date(iso).toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' });
