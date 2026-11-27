import { useCallback, useEffect, useRef, useState } from 'react';
import { newRequestId } from '../../../shared/client.ts';
import { START_FEN, applyMove, findUciMove, parseFen, parsePgn, toFen, toSan } from '../../../shared/chess/index.ts';
import type { AnalysisResult, Explanation } from '../../../shared/types.ts';
import { Board } from '../components/Board.tsx';
import { EngineLines, EvalBar, ExplanationView, Verdict } from '../components/analysis.tsx';
import { useNexus } from '../context.tsx';
import { Card, Empty, Notice, PageHeader, Toggle, cx } from '../ui.tsx';

interface Node { fen: string; move?: string; san?: string }

function initialNodes(): Node[] {
  const fen = new URLSearchParams(location.hash.slice(1)).get('fen');
  if (fen) {
    try { return [{ fen: toFen(parseFen(fen)) }]; } catch { /* fall through */ }
  }
  return [{ fen: START_FEN }];
}

export function Analysis() {
  const { socket, link, locked, mirrored, status } = useNexus();
  const [nodes, setNodes] = useState<Node[]>(initialNodes);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [follow, setFollow] = useState(false);
  const [auto, setAuto] = useState(true);
  const [depth, setDepth] = useState<number | ''>('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [fenText, setFenText] = useState('');
  const [pgnText, setPgnText] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const current = useRef<{ analyze: string; explain: string }>({ analyze: '', explain: '' });

  const node = nodes[Math.min(index, nodes.length - 1)]!;
  const previous = index > 0 ? nodes[index - 1] : undefined;
  const position = parseFen(node.fen);
  const shown = result?.fen === node.fen ? result : null;

  useEffect(() => socket.onMessage((m) => {
    // Anything that does not answer the latest request is stale and ignored.
    if (m.requestId === current.current.analyze) {
      if (m.type === 'analysis_info') setResult(m['result']);
      else if (m.type === 'analysis_result') { setResult(m['result']); setRunning(false); }
      else if (m.type === 'cancelled') setRunning(false);
      else if (m.type === 'error') { setError(m['message']); setRunning(false); }
    } else if (m.requestId === current.current.explain) {
      if (m.type === 'explanation') { setExplanation(m['explanation']); setExplaining(false); }
      else if (m.type === 'error') { setError(m['message']); setExplaining(false); }
    }
  }), [socket]);

  const analyze = useCallback(() => {
    const requestId = newRequestId();
    current.current = { analyze: requestId, explain: '' };
    setError(null);
    setExplanation(null);
    setExplaining(false);
    const sent = socket.send({
      type: 'analyze', requestId, fen: node.fen, context: { source: 'webapp' },
      ...(depth ? { depth } : {}),
      ...(previous && node.move ? { previous: { fen: previous.fen, move: node.move } } : {}),
    });
    setRunning(sent);
    if (!sent) setError('Nincs kapcsolat a szerverrel.');
  }, [socket, node.fen, node.move, previous, depth]);

  useEffect(() => {
    current.current = { analyze: '', explain: '' };
    setError(null);
    setExplanation(null);
    setExplaining(false);
    setRunning(false);
    if (!auto || follow || locked || link !== 'online') return;
    const timer = setTimeout(analyze, 120);
    return () => clearTimeout(timer);
  }, [node.fen, auto, follow, locked, link]);

  useEffect(() => {
    if (!follow || !mirrored) return;
    setNodes([{ fen: mirrored.fen }]);
    setIndex(0);
    setResult(mirrored);
    setExplanation(null);
  }, [follow, mirrored]);

  useEffect(() => { if (locked) { setResult(null); setExplanation(null); } }, [locked]);

  const play = useCallback((uci: string) => {
    const p = parseFen(node.fen);
    const move = findUciMove(p, uci);
    if (!move) return;
    setFollow(false);
    setNodes([...nodes.slice(0, index + 1), { fen: toFen(applyMove(p, move)), move: uci, san: toSan(p, move) }]);
    setIndex(index + 1);
  }, [node.fen, nodes, index]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(nodes.length - 1, i + 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [nodes.length]);

  const load = (kind: 'fen' | 'pgn') => {
    try {
      if (kind === 'fen') {
        setNodes([{ fen: toFen(parseFen(fenText)) }]);
        setIndex(0);
      } else {
        const game = parsePgn(pgnText);
        setNodes([{ fen: game.startFen }, ...game.plies.map((p) => ({ fen: p.fenAfter, move: p.uci, san: p.san }))]);
        setIndex(game.plies.length);
      }
      setFollow(false);
      setInputError(null);
    } catch (e) { setInputError((e as Error).message); }
  };

  const explain = () => {
    if (!shown) return;
    const requestId = newRequestId();
    current.current.explain = requestId;
    setExplaining(socket.send({ type: 'explain', requestId, analysisId: shown.analysisId }));
  };

  return (
    <>
      <PageHeader title="Chess Analysis" subtitle="Elemzőtábla: lépj a figurákkal, vagy tölts be FEN-t / PGN-t. Folyamatban lévő játszmához nem használható." />
      {locked && <div className="mb-4"><Notice strong>Fair-play zár aktív: a userscript folyamatban lévő játszmát érzékelt. Az elemzés a játszma végéig le van tiltva.</Notice></div>}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <div className="mx-auto flex max-w-[640px] gap-3">
              <EvalBar score={shown?.lines[0]?.score ?? null} flipped={flipped} />
              <Board position={position} placement={node.fen.split(' ')[0]!} flipped={flipped} lastMove={node.move ?? null}
                arrow={shown?.lines[0]?.pv[0] ?? null} onMove={play} />
            </div>
            <div className="mx-auto mt-4 flex max-w-[640px] flex-wrap justify-center gap-2">
              <button type="button" className="btn" onClick={() => setIndex(0)} disabled={index === 0} aria-label="Elejére">⏮︎</button>
              <button type="button" className="btn" onClick={() => setIndex(index - 1)} disabled={index === 0} aria-label="Vissza">◀︎</button>
              <button type="button" className="btn" onClick={() => setIndex(index + 1)} disabled={index >= nodes.length - 1} aria-label="Előre">▶︎</button>
              <button type="button" className="btn" onClick={() => setFlipped(!flipped)}>Fordítás</button>
              <button type="button" className="btn" onClick={() => { setNodes([{ fen: START_FEN }]); setIndex(0); }}>Alapállás</button>
            </div>
            {nodes.length > 1 && (
              <div className="mt-4 flex max-h-28 flex-wrap gap-1 overflow-auto border-t border-line pt-3 font-mono text-sm">
                {nodes.slice(1).map((n, i) => (
                  <button key={i} type="button" onClick={() => setIndex(i + 1)} className={cx('rounded px-1.5 py-0.5', index === i + 1 ? 'bg-white text-black' : 'text-muted hover:bg-hover')}>{n.san}</button>
                ))}
              </div>
            )}
          </Card>
          <Card title="Állás betöltése">
            <p className="mb-3 break-all font-mono text-xs text-muted" data-testid="current-fen">{node.fen}</p>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); load('fen'); }}>
              <input className="field font-mono" value={fenText} onChange={(e) => setFenText(e.target.value)} placeholder="FEN beillesztése" aria-label="FEN" maxLength={100} />
              <button className="btn" type="submit">Betöltés</button>
            </form>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-muted">PGN importálása lépésenkénti visszanézéshez</summary>
              <textarea className="field mt-2 h-28 font-mono" value={pgnText} onChange={(e) => setPgnText(e.target.value)} aria-label="PGN" maxLength={100_000} />
              <button className="btn mt-2" type="button" onClick={() => load('pgn')}>PGN betöltése</button>
            </details>
            {inputError && <div className="mt-3"><Notice strong>{inputError}</Notice></div>}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card title="Motorelemzés" action={
            <span className="text-xs text-muted" data-testid="engine-progress">
              {shown ? `mélység ${shown.depth}/${shown.targetDepth} · ${shown.timeMs} ms · ${(shown.nps / 1000).toFixed(0)} kN/s${shown.cached ? ' · gyorsítótár' : ''}` : running ? 'Elemzés…' : ''}
            </span>}>
            <div className="mb-3 h-0.5 overflow-hidden rounded bg-line">
              <div className={cx('h-full bg-white transition-[width] duration-200', running && 'pulse')} style={{ width: `${shown?.targetDepth ? (shown.depth / shown.targetDepth) * 100 : 0}%` }} />
            </div>
            {error && <div className="mb-3"><Notice strong>{error}</Notice></div>}
            <EngineLines result={shown} onPlay={play} />
            <div className="mt-3"><Verdict result={shown} /></div>
            {shown && <p className="mt-3 truncate text-xs text-muted" title={shown.engine}>Motor: {shown.engine}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button type="button" className="btn btn-primary" onClick={analyze} disabled={locked || link !== 'online' || running}>{running ? 'Elemzés…' : 'Elemzés'}</button>
              <button type="button" className="btn" disabled={!running} onClick={() => socket.send({ type: 'cancel', requestId: current.current.analyze })}>Leállítás</button>
              <label className="ml-auto flex items-center gap-2 text-sm text-muted">Mélység
                <select className="field w-24" value={depth} onChange={(e) => setDepth(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">alap</option>
                  {[8, 12, 16, 18, 20, 22, 25, 30].map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
            </div>
            <div className="mt-2">
              <Toggle label="Automatikus elemzés" checked={auto} onChange={setAuto} />
              <Toggle label={`Userscript követése (${status?.connections.userscript ?? 0} kapcsolódva)`} checked={follow} onChange={setFollow} />
            </div>
          </Card>
          <Card title="Magyarázat" action={<button type="button" className="btn" onClick={explain} disabled={!shown?.complete || explaining || locked}>{explaining ? 'Készül…' : 'Magyarázd el'}</button>}>
            {explanation ? <ExplanationView value={explanation} /> : <Empty>A magyarázat a befejezett motorelemzésre épül.</Empty>}
          </Card>
        </div>
      </div>
    </>
  );
}
