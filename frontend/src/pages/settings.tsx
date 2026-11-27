import { useEffect, useState } from 'react';
import type { Explanation, Settings } from '../../../shared/types.ts';
import { ExplanationView } from '../components/analysis.tsx';
import { useNexus } from '../context.tsx';
import { aiView, engineView } from '../status.ts';
import { Card, Dot, Empty, Notice, PageHeader, Range, Row, Toggle, useLoad } from '../ui.tsx';

function useSettings() {
  const { api } = useNexus();
  const loaded = useLoad<Settings>('/api/settings');
  const [draft, setDraft] = useState<Settings | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (loaded.data) setDraft(loaded.data); }, [loaded.data]);
  const dirty = !!draft && !!loaded.data && JSON.stringify(draft) !== JSON.stringify(loaded.data);
  const save = async () => {
    setSaving(true);
    try {
      await api('PUT', '/api/settings', draft);
      setMessage({ text: 'Beállítások mentve és alkalmazva.', bad: false });
      loaded.reload();
    } catch (e) { setMessage({ text: (e as Error).message, bad: true }); }
    setSaving(false);
  };
  const patch = <K extends keyof Settings>(section: K, value: Partial<Settings[K]>) => {
    setMessage(null);
    setDraft((d) => d && { ...d, [section]: { ...d[section], ...value } });
  };
  const bar = (
    <div className="mt-4 space-y-3">
      {message && <Notice strong={message.bad}>{message.text}</Notice>}
      {loaded.error && <Notice strong>{loaded.error}</Notice>}
      <button type="button" className="btn btn-primary" disabled={!dirty || saving} onClick={save}>{saving ? 'Mentés…' : 'Mentés'}</button>
    </div>
  );
  return { draft, patch, bar, dirty };
}

export function EngineSettingsPage() {
  const { draft, patch, bar } = useSettings();
  const { status, api } = useNexus();
  const [restart, setRestart] = useState('');
  const view = engineView(status);
  const e = draft?.engine;
  return (
    <>
      <PageHeader title="Engine Settings" subtitle="Keresési és erőforrás-korlátok. A változtatás újraindítja a motorfolyamatokat." />
      {!e ? <Empty>Betöltés…</Empty> : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title="Elemzés">
            <Range label="Alapértelmezett mélység" value={e.depth} min={1} max={30} onChange={(depth) => patch('engine', { depth })} />
            <Range label="Változatok száma (MultiPV)" value={e.multipv} min={1} max={5} onChange={(multipv) => patch('engine', { multipv })} />
            <Range label="Időkorlát állásonként" value={e.movetimeMs} min={500} max={60000} step={500} unit=" ms" help="A keresés a mélység vagy az időkorlát elérésekor áll le." onChange={(movetimeMs) => patch('engine', { movetimeMs })} />
            <Range label="Játszmaelemzés mélysége" value={e.gameDepth} min={4} max={24} onChange={(gameDepth) => patch('engine', { gameDepth })} />
          </Card>
          <Card title="Erőforrások">
            <Range label="CPU-használati limit" value={e.cpuLimitPercent} min={10} max={100} step={5} unit="%" help={`A motorszálak ezen belül maradnak${status ? ` (${status.process.cores} mag)` : ''}.`} onChange={(cpuLimitPercent) => patch('engine', { cpuLimitPercent })} />
            <Range label="Szál / motor" value={e.threads} min={1} max={Math.max(e.threads, status?.process.cores ?? 8)} help="Az egyszálú WebAssembly változat ezt figyelmen kívül hagyja." onChange={(threads) => patch('engine', { threads })} />
            <Range label="Motorfolyamatok" value={e.poolSize} min={1} max={4} onChange={(poolSize) => patch('engine', { poolSize })} />
            <Range label="Hash memória / motor" value={e.hashMb} min={16} max={1024} step={16} unit=" MB" onChange={(hashMb) => patch('engine', { hashMb })} />
          </Card>
          <Card title="Motor állapota" className="lg:col-span-2">
            <Row label="Állapot"><span className="inline-flex items-center gap-2"><Dot tone={view.tone} />{view.label}</span></Row>
            <Row label="Motor">{status?.engine.name ?? '–'}</Row>
            <Row label="Ténylegesen használt">{status ? `${status.engine.workers} folyamat × ${status.engine.threads} szál` : '–'}</Row>
            {status?.engine.error && <div className="mt-3"><Notice strong>{status.engine.error}</Notice></div>}
            <button type="button" className="btn mt-3" onClick={() => { setRestart('Újraindítás…'); api<{ ok: boolean }>('POST', '/api/engine/restart').then((r) => setRestart(r.ok ? 'A motor elindult.' : 'A motor nem indult el.'), (x: Error) => setRestart(x.message)); }}>Motor újraindítása</button>
            {restart && <span className="ml-3 text-sm text-muted">{restart}</span>}
          </Card>
        </div>
      )}
      {bar}
    </>
  );
}

const MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-4-26b-a4b-it', '@cf/qwen/qwen3.8-27b', '@cf/zai-org/glm-5.3'];

export function AiSettingsPage() {
  const { draft, patch, bar, dirty } = useSettings();
  const { status, api } = useNexus();
  const [test, setTest] = useState<{ busy: boolean; result?: Explanation; error?: string }>({ busy: false });
  const view = aiView(status);
  const run = () => {
    setTest({ busy: true });
    api<{ explanation: Explanation }>('POST', '/api/ai/test').then(
      (r) => setTest({ busy: false, result: r.explanation }), (e: Error) => setTest({ busy: false, error: e.message }));
  };
  return (
    <>
      <PageHeader title="AI Settings" subtitle="Magyarázó réteg Cloudflare Workers AI-val. A pontos értékelést mindig a sakkmotor adja; a modell csak elmagyarázza." />
      {!draft ? <Empty>Betöltés…</Empty> : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title="Modell">
            <Toggle label="AI-magyarázatok engedélyezése" checked={draft.ai.enabled} onChange={(enabled) => patch('ai', { enabled })} />
            <label className="mt-3 block text-sm">Workers AI modell
              <input className="field mt-1 font-mono" list="models" value={draft.ai.model} onChange={(e) => patch('ai', { model: e.target.value })} />
              <datalist id="models">{MODELS.map((m) => <option key={m} value={m} />)}</datalist>
            </label>
            <p className="mt-1 text-xs text-muted">Más modellt is beírhatsz a Cloudflare katalógusból. A kivezetett modellek hibát adnak.</p>
            <label className="mt-3 block text-sm">Magyarázat nyelve
              <select className="field mt-1" value={draft.ai.language} onChange={(e) => patch('ai', { language: e.target.value as 'hu' | 'en' })}>
                <option value="hu">Magyar</option><option value="en">English</option>
              </select>
            </label>
            <div className="mt-4 border-t border-line pt-3">
              <Toggle label="Előzmények mentése" checked={draft.history.enabled} onChange={(enabled) => patch('history', { enabled })} />
              <Range label="Megőrzött elemzések" value={draft.history.maxAnalyses} min={10} max={5000} step={10} onChange={(maxAnalyses) => patch('history', { maxAnalyses })} />
            </div>
          </Card>
          <Card title="Kapcsolat" action={<button type="button" className="btn" onClick={run} disabled={test.busy || dirty}>{test.busy ? 'Teszt fut…' : 'Teszt futtatása'}</button>}>
            <Row label="Állapot"><span className="inline-flex items-center gap-2"><Dot tone={view.tone} />{view.label}</span></Row>
            <Row label="Utolsó sikeres hívás">{status?.ai.lastSuccessAt ? new Date(status.ai.lastSuccessAt).toLocaleString('hu-HU') : '–'}</Row>
            <Row label="Hívások az indulás óta">{status?.ai.requests ?? '–'}</Row>
            {status?.ai.lastError && <div className="mt-3"><Notice strong>{status.ai.lastError}</Notice></div>}
            {status?.ai.state === 'unconfigured' && (
              <div className="mt-3"><Notice>Add meg a szerver <code>.env</code> fájljában a <code>CLOUDFLARE_ACCOUNT_ID</code> és <code>CLOUDFLARE_API_TOKEN</code> értékét (jogosultság: Workers AI), majd indítsd újra a szervert. A token soha nem kerül a böngészőbe.</Notice></div>
            )}
            {dirty && <p className="mt-2 text-xs text-muted">A teszt előtt mentsd a módosításokat.</p>}
            {test.error && <div className="mt-3"><Notice strong>{test.error}</Notice></div>}
            {test.result && <div className="mt-4 border-t border-line pt-4"><ExplanationView value={test.result} /></div>}
          </Card>
        </div>
      )}
      {bar}
    </>
  );
}
