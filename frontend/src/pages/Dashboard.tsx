import { formatScore } from '../../../shared/analysis/evaluation.ts';
import type { AnalysisRecord, GameSummary } from '../../../shared/types.ts';
import { useNexus } from '../context.tsx';
import { aiView, dbView, engineView, linkView } from '../status.ts';
import { Card, Empty, Notice, PageHeader, Row, Sparkline, Stat, dateTime, useLoad } from '../ui.tsx';

export function Dashboard({ go }: { go: (path: string) => void }) {
  const { status, link, latency } = useNexus();
  const analyses = useLoad<{ items: AnalysisRecord[]; total: number }>('/api/analyses?limit=6', [status?.stats.analyses]);
  const games = useLoad<{ items: GameSummary[]; total: number }>('/api/games?limit=5');
  const engine = engineView(status);
  const ai = aiView(status);
  const ws = linkView(link);
  const db = dbView(status);
  return (
    <>
      <PageHeader title="Dashboard" subtitle="A rendszer élő állapota. Minden érték a szerver tényleges méréseiből származik."
        action={<button type="button" className="btn btn-primary" onClick={() => go('/analysis')}>Új elemzés</button>} />
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat label="Stockfish / motor" tone={engine.tone} value={engine.label} hint={engine.detail} />
        <Stat label="AI réteg" tone={ai.tone} value={ai.label} hint={ai.detail} />
        <Stat label="WebSocket" tone={ws.tone} value={ws.label} hint={link === 'online' && latency !== null ? `${latency} ms késleltetés` : undefined} />
        <Stat label="Adatbázis" tone={db.tone} value={db.label} hint={db.detail} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Motorstatisztika">
          <Row label="Elemzések">{status?.stats.analyses ?? '–'}</Row>
          <Row label="Gyorsítótár-találat">{status?.stats.cacheHits ?? '–'}</Row>
          <Row label="Sikertelen">{status?.stats.failures ?? '–'}</Row>
          <Row label="Átlagos keresési idő">{status?.stats.avgTimeMs ? `${status.stats.avgTimeMs} ms` : '–'}</Row>
          <Row label="Átlagos sebesség">{status?.stats.avgNps ? `${(status.stats.avgNps / 1000).toFixed(0)} kN/s` : '–'}</Row>
        </Card>
        <Card title="Teljesítmény">
          <Sparkline values={status?.stats.recentTimesMs ?? []} label="Utolsó keresések ideje" />
          <div className="mt-3">
            <Row label="Szerver memória">{status ? `${status.process.rssMb} MB` : '–'}</Row>
            <Row label="Szerver CPU">{status ? `${status.process.cpuPercent}%` : '–'}</Row>
          </div>
        </Card>
        <Card title="Aktív kapcsolatok">
          <Row label="Összes">{status?.connections.total ?? '–'}</Row>
          <Row label="Webalkalmazás">{status?.connections.webapp ?? '–'}</Row>
          <Row label="Userscript">{status?.connections.userscript ?? '–'}</Row>
          <Row label="Motorsor">{status ? `${status.engine.busy} fut · ${status.engine.queued} vár` : '–'}</Row>
          <Row label="Üzemidő">{status ? `${Math.floor(status.uptimeSec / 3600)} ó ${Math.floor(status.uptimeSec / 60) % 60} p` : '–'}</Row>
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Legutóbbi elemzések" action={<button type="button" className="btn" onClick={() => go('/history')}>Előzmények</button>}>
          {analyses.error ? <Notice>{analyses.error}</Notice> : !analyses.data?.items.length ? <Empty>Még nincs mentett elemzés.</Empty> : (
            <ul>{analyses.data.items.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => go(`/analysis#fen=${encodeURIComponent(a.result.fen)}`)} className="flex w-full items-center gap-3 border-b border-line py-2.5 text-left text-sm hover:bg-hover">
                  <span className="w-16 shrink-0 font-mono font-semibold">{a.result.lines[0] ? formatScore(a.result.lines[0].score) : '–'}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-muted">{a.result.fen}</span>
                  <span className="hidden shrink-0 text-xs text-muted sm:block">{dateTime(a.createdAt)}</span>
                </button>
              </li>
            ))}</ul>
          )}
        </Card>
        <Card title="Legutóbbi játszmák">
          {games.error ? <Notice>{games.error}</Notice> : !games.data?.items.length ? <Empty>Még nincs elemzett játszma. Illessz be egy PGN-t a Game History oldalon.</Empty> : (
            <ul>{games.data.items.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => go(`/history#game=${g.id}`)} className="flex w-full items-center justify-between gap-3 border-b border-line py-2.5 text-left text-sm hover:bg-hover">
                  <span className="min-w-0 truncate">{g.headers['White'] ?? 'Világos'} – {g.headers['Black'] ?? 'Sötét'}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{g.result} · {g.white.accuracy}% / {g.black.accuracy}%</span>
                </button>
              </li>
            ))}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
