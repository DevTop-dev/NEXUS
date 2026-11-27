import { useEffect, useRef, useState } from 'react';
import { CLASS_LABEL, formatScore, winPercent } from '../../../shared/analysis/evaluation.ts';
import { newRequestId } from '../../../shared/client.ts';
import { writePgn } from '../../../shared/chess/index.ts';
import type { AnalysisRecord, Classification, GameRecord, GameSummary } from '../../../shared/types.ts';
import { Board } from '../components/Board.tsx';
import { EvalBar } from '../components/analysis.tsx';
import { useNexus } from '../context.tsx';
import { Card, Empty, Grade, Notice, PageHeader, cx, dateTime, useLoad } from '../ui.tsx';

const ERRORS: Classification[] = ['inaccuracy', 'mistake', 'blunder'];
const names = (g: Pick<GameRecord, 'headers'>) => `${g.headers['White'] ?? 'Világos'} – ${g.headers['Black'] ?? 'Sötét'}`;

function Graph({ game, ply, onPick }: { game: GameRecord; ply: number; onPick: (p: number) => void }) {
  const scores = [game.startScore, ...game.moves.map((m) => m.score)];
  const x = (i: number) => (i / Math.max(1, scores.length - 1)) * 600;
  const points = scores.map((s, i) => `${x(i)},${120 - winPercent(s) * 1.2}`).join(' ');
  return (
    <svg viewBox="0 0 600 120" preserveAspectRatio="none" className="h-32 w-full cursor-crosshair rounded-lg border border-line bg-black" role="img" aria-label="Világos nyerési esélye lépésenként"
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(Math.round(((e.clientX - r.left) / r.width) * (scores.length - 1))); }}>
      <polygon points={`0,120 ${points} 600,120`} fill="rgba(255,255,255,.85)" />
      <line x1="0" x2="600" y1="60" y2="60" stroke="#777" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      <line x1={x(ply)} x2={x(ply)} y1="0" y2="120" stroke="#999" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function GameDetail({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const { api } = useNexus();
  const { data: game, error } = useLoad<GameRecord>(`/api/games/${id}`);
  const [ply, setPly] = useState(0);
  const [errorsOnly, setErrorsOnly] = useState(false);
  useEffect(() => setPly(0), [id]);
  if (error) return <Notice strong>{error}</Notice>;
  if (!game || game.id !== id) return <Empty>Betöltés…</Empty>;
  const at = Math.min(ply, game.moves.length);
  const move = game.moves[at - 1];
  const download = () => {
    const url = URL.createObjectURL(new Blob([writePgn(game.headers, game.moves, game.result)], { type: 'application/x-chess-pgn' }));
    Object.assign(document.createElement('a'), { href: url, download: 'nexus-game.pgn' }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <Card title={`${names(game)} · ${game.result}`} action={
      <span className="flex gap-2">
        <button type="button" className="btn" onClick={download}>PGN</button>
        <button type="button" className="btn" onClick={() => { if (confirm('Törlöd ezt a játszmát?')) api('DELETE', `/api/games/${id}`).then(onDeleted); }}>Törlés</button>
      </span>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['white', 'black'] as const).map((side) => (
          <div key={side} className="rounded-xl border border-line bg-panel p-4">
            <div className="flex items-baseline justify-between"><span className="text-sm text-muted">{side === 'white' ? 'Világos' : 'Sötét'} pontosság</span><span className="text-2xl font-semibold tabular-nums">{game[side].accuracy}%</span></div>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {(Object.keys(CLASS_LABEL) as Classification[]).map((c) => (
                <div key={c} className="flex justify-between"><dt className="text-muted">{CLASS_LABEL[c]}</dt><dd className="tabular-nums">{game[side].counts[c]}</dd></div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <div className="mt-4"><Graph game={game} ply={at} onPick={setPly} /></div>
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <div>
          <div className="flex gap-3">
            <EvalBar score={move?.score ?? game.startScore} />
            <Board placement={(move?.fenAfter ?? game.startFen).split(' ')[0]!} lastMove={move?.uci ?? null} />
          </div>
          <div className="mt-3 flex justify-center gap-2">
            <button type="button" className="btn" disabled={at === 0} onClick={() => setPly(at - 1)}>◀︎ Előző</button>
            <button type="button" className="btn" disabled={at >= game.moves.length} onClick={() => setPly(at + 1)}>Következő ▶︎</button>
          </div>
          {move && <p className="mt-3 text-sm"><Grade value={move.classification} /> <span className="ml-1 text-muted">{move.reason}</span></p>}
        </div>
        <div>
          <label className="mb-2 flex items-center gap-2 text-sm text-muted"><input type="checkbox" className="accent-white" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />Csak hibák és pontatlanságok</label>
          <ol className="max-h-[460px] overflow-auto">
            {game.moves.filter((m) => !errorsOnly || ERRORS.includes(m.classification)).map((m) => (
              <li key={m.ply}>
                <button type="button" onClick={() => setPly(m.ply)} className={cx('flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm', at === m.ply ? 'bg-hover shadow-[inset_2px_0_0_#fff]' : 'hover:bg-hover')}>
                  <span className="w-10 text-right text-xs text-muted">{m.moveNumber}{m.color === 'w' ? '.' : '…'}</span>
                  <span className="w-20 font-mono font-semibold">{m.san}</span>
                  <Grade value={m.classification} compact />
                  <span className="ml-auto font-mono text-xs text-muted">{formatScore(m.score)}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted">Motor: {game.engine} · mélység {game.depth} · {dateTime(game.createdAt)}</p>
    </Card>
  );
}

export function History({ go }: { go: (path: string) => void }) {
  const { socket, link, locked, api } = useNexus();
  const [tab, setTab] = useState<'games' | 'analyses'>('games');
  const [selected, setSelected] = useState(() => new URLSearchParams(location.hash.slice(1)).get('game'));
  const [pgn, setPgn] = useState('');
  const [depth, setDepth] = useState(12);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useRef('');
  const games = useLoad<{ items: GameSummary[]; total: number }>('/api/games?limit=50');
  const analyses = useLoad<{ items: AnalysisRecord[]; total: number }>('/api/analyses?limit=50');

  useEffect(() => socket.onMessage((m) => {
    if (m.requestId !== job.current) return;
    if (m.type === 'game_progress') setProgress({ done: m['done'], total: m['total'] });
    else if (m.type === 'game_result') { setProgress(null); setSelected(m['game'].id); setPgn(''); games.reload(); }
    else if (m.type === 'error') { setProgress(null); setError(m['message']); }
    else if (m.type === 'cancelled') setProgress(null);
  }), [socket, games.reload]);
  useEffect(() => { if (link !== 'online') setProgress(null); }, [link]);

  const start = () => {
    job.current = newRequestId();
    setError(null);
    if (socket.send({ type: 'analyze_game', requestId: job.current, pgn, depth, context: { source: 'webapp' } })) setProgress({ done: 0, total: 1 });
    else setError('Nincs kapcsolat a szerverrel.');
  };

  return (
    <>
      <PageHeader title="Game History" subtitle="Elemzett játszmák lépésenkénti értékeléssel és a korábbi állás-elemzések." />
      <Card title="Játszma elemzése PGN-ből">
        <textarea className="field h-28 font-mono" placeholder={'[White "…"]\n1. e4 e5 2. Nf3 …'} value={pgn} onChange={(e) => setPgn(e.target.value)} aria-label="PGN" maxLength={100_000} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" onClick={start} disabled={!pgn.trim() || !!progress || locked || link !== 'online'}>Játszma elemzése</button>
          <label className="flex items-center gap-2 text-sm text-muted">Mélység
            <select className="field w-20" value={depth} onChange={(e) => setDepth(Number(e.target.value))}>{[8, 10, 12, 14, 16, 18, 20].map((d) => <option key={d}>{d}</option>)}</select>
          </label>
          {progress && (
            <div className="flex min-w-52 flex-1 items-center gap-3">
              <progress className="h-1.5 flex-1 accent-white" max={progress.total} value={progress.done} />
              <span className="text-xs tabular-nums text-muted">{progress.done}/{progress.total}</span>
              <button type="button" className="btn" onClick={() => socket.send({ type: 'cancel', requestId: job.current })}>Megszakítás</button>
            </div>
          )}
        </div>
        {error && <div className="mt-3"><Notice strong>{error}</Notice></div>}
      </Card>
      <div className="mt-4 flex gap-2" role="tablist">
        {(['games', 'analyses'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={cx('btn', tab === t && 'btn-primary')} onClick={() => setTab(t)}>
            {t === 'games' ? `Játszmák (${games.data?.total ?? 0})` : `Elemzések (${analyses.data?.total ?? 0})`}
          </button>
        ))}
      </div>
      <div className="mt-4">
        {tab === 'games' ? (
          <div className="grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
            <Card title="Játszmák">
              {games.error ? <Notice>{games.error}</Notice> : !games.data?.items.length ? <Empty>Nincs még elemzett játszma.</Empty> : (
                <ul className="max-h-[560px] space-y-1 overflow-auto">{games.data.items.map((g) => (
                  <li key={g.id}><button type="button" onClick={() => setSelected(g.id)} className={cx('w-full rounded-lg border px-3 py-2 text-left', selected === g.id ? 'border-white bg-hover' : 'border-line hover:bg-hover')}>
                    <span className="block truncate text-sm">{names(g)}</span>
                    <span className="text-xs text-muted">{g.result} · {g.plyCount} fél-lépés · {dateTime(g.createdAt)}</span>
                  </button></li>
                ))}</ul>
              )}
            </Card>
            {selected && !locked ? <GameDetail id={selected} onDeleted={() => { setSelected(null); games.reload(); }} /> : <Empty>Válassz egy játszmát a részletekhez.</Empty>}
          </div>
        ) : (
          <Card title="Állás-elemzések">
            {analyses.error ? <Notice>{analyses.error}</Notice> : !analyses.data?.items.length ? <Empty>Nincs mentett elemzés.</Empty> : (
              <ul>{analyses.data.items.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 border-b border-line py-2.5 text-sm">
                  <span className="w-16 font-mono font-semibold">{a.result.lines[0] ? formatScore(a.result.lines[0].score) : '–'}</span>
                  <span className="w-16 font-mono">{a.result.lines[0]?.san[0]}</span>
                  {a.result.lastMove && <Grade value={a.result.lastMove.classification} />}
                  <span className="min-w-40 flex-1 truncate font-mono text-xs text-muted">{a.result.fen}</span>
                  <span className="text-xs text-muted">{a.source} · d{a.result.depth} · {dateTime(a.createdAt)}</span>
                  <button type="button" className="btn" onClick={() => go(`/analysis#fen=${encodeURIComponent(a.result.fen)}`)}>Megnyitás</button>
                  <button type="button" className="btn" aria-label="Törlés" onClick={() => api('DELETE', `/api/analyses/${a.id}`).then(analyses.reload)}>✕</button>
                </li>
              ))}</ul>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
