import { formatScore, winPercent } from '../../../shared/analysis/evaluation.ts';
import type { AnalysisResult, Explanation, Score } from '../../../shared/types.ts';
import { Empty, Grade, Notice } from '../ui.tsx';

export function EvalBar({ score, flipped }: { score: Score | null; flipped?: boolean }) {
  const white = score ? winPercent(score) : 50;
  return (
    <div className="relative w-3.5 shrink-0 self-stretch overflow-hidden rounded-full border border-line bg-black" role="meter"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(white)} aria-label="Világos nyerési esélye">
      <div className="absolute inset-x-0 bg-white transition-[height] duration-500" style={{ height: `${white}%`, [flipped ? 'top' : 'bottom']: 0 }} />
    </div>
  );
}

const TERMINAL = { checkmate: 'Matt a táblán.', stalemate: 'Patt: döntetlen.', insufficient: 'Döntetlen: nincs mattadó anyag.', fifty: 'Döntetlen: 50 lépéses szabály.' };

export function EngineLines({ result, onPlay }: { result: AnalysisResult | null; onPlay?: (uci: string) => void }) {
  if (!result) return <Empty>Még nincs elemzés ehhez az álláshoz.</Empty>;
  if (result.terminal && !result.lines.length) return <Notice strong>{TERMINAL[result.terminal]}</Notice>;
  return (
    <ol className="space-y-2">
      {result.lines.map((l) => (
        <li key={l.rank}>
          <button type="button" disabled={!onPlay} onClick={() => onPlay?.(l.pv[0]!)}
            className="flex w-full items-baseline gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 text-left transition-colors hover:bg-hover">
            <span className={`w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center font-mono text-sm font-semibold ${l.rank === 1 ? 'bg-white text-black' : 'border border-line'}`}>{formatScore(l.score)}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-sm" title={l.san.join(' ')}><b>{l.san[0]}</b> <span className="text-muted">{l.san.slice(1).join(' ')}</span></span>
            <span className="shrink-0 text-xs text-muted">d{l.depth}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

export function Verdict({ result }: { result: AnalysisResult | null }) {
  const v = result?.lastMove;
  if (!v) return null;
  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2"><span className="font-mono font-semibold">{v.san}</span><Grade value={v.classification} />
        {v.cpLoss !== null && <span className="text-xs text-muted">{v.cpLoss} cp veszteség</span>}</div>
      <p className="mt-1.5 text-sm text-muted">{v.reason}</p>
    </div>
  );
}

export function ExplanationView({ value }: { value: Explanation }) {
  const sections: [string, string[]][] = [
    ['Stratégia', value.strategy], ['Taktika', value.tactics], ['Királybiztonság', value.kingSafety ? [value.kingSafety] : []],
    ['Gyengeségek', value.weaknesses], ['Tervek', value.plans], ['A lépés hibája', value.mistake ? [value.mistake] : []],
  ];
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-md border px-2 py-0.5 font-semibold ${value.source === 'cloudflare-ai' ? 'border-white bg-white text-black' : 'border-line text-muted'}`}>
          {value.source === 'cloudflare-ai' ? 'Cloudflare AI' : 'Szabályalapú (nem AI)'}
        </span>
        {value.model && <span className="truncate text-muted">{value.model}</span>}
      </div>
      {value.notice && <Notice>{value.notice}</Notice>}
      <p className="leading-relaxed">{value.summary}</p>
      {sections.filter(([, items]) => items.length).map(([title, items]) => (
        <div key={title}>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-[.16em] text-muted">{title}</h3>
          <ul className="space-y-1">{items.map((x, i) => <li key={i} className="flex gap-2"><span className="text-muted">—</span><span>{x}</span></li>)}</ul>
        </div>
      ))}
    </div>
  );
}
