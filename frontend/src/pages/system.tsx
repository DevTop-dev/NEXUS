import { useState } from 'react';
import type { DeviceInfo } from '../../../shared/types.ts';
import { useNexus } from '../context.tsx';
import { aiView, dbView, engineView, linkView } from '../status.ts';
import { Card, Dot, Empty, Notice, PageHeader, Row, Sparkline, Toggle, dateTime, useLoad } from '../ui.tsx';

export function ConnectionPage() {
  const { api, socket, link, latency, autoReconnect, setAutoReconnect, status, server } = useNexus();
  const devices = useLoad<DeviceInfo[]>('/api/devices', [status?.connections.userscript]);
  const [name, setName] = useState('Saját böngésző');
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = linkView(link);
  const create = async () => {
    try {
      const r = await api<{ token: string }>('POST', '/api/devices', { name });
      setToken(r.token);
      setCopied(false);
      setError(null);
      devices.reload();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <PageHeader title="Connection Settings" subtitle="Webalkalmazás-kapcsolat és a Tampermonkey userscript párosítása." />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="WebSocket">
          <Row label="Állapot"><span className="inline-flex items-center gap-2"><Dot tone={view.tone} />{view.label}</span></Row>
          <Row label="Késleltetés">{link === 'online' && latency !== null ? `${latency} ms` : '–'}</Row>
          <Row label="Szerver"><span className="break-all">{server}</span></Row>
          <Toggle label="Automatikus újracsatlakozás" checked={autoReconnect} onChange={setAutoReconnect} />
          <button type="button" className="btn mt-2" onClick={() => socket.connect()}>Újracsatlakozás most</button>
        </Card>
        <Card title="Userscript telepítése">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>Telepítsd a Tampermonkey bővítményt.</li>
            <li><a className="underline underline-offset-4" href="/nexus-chess.user.js" target="_blank" rel="noopener">Nyisd meg a NEXUS userscriptet</a>, és telepítsd.</li>
            <li>Hozz létre itt egy párosítási tokent.</li>
            <li>A Chess.com elemzőtábláján a panel Settings fülén add meg a szerver címét és a tokent.</li>
          </ol>
          <div className="mt-4"><Notice>A script csak a Chess.com elemzőtábláján elemez. Ha bármelyik lapon folyamatban lévő játszmát érzékel, a teljes rendszert zárolja.</Notice></div>
        </Card>
        <Card title="Párosított eszközök" className="lg:col-span-2">
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <input className="field max-w-xs" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required aria-label="Eszköz neve" />
            <button type="submit" className="btn btn-primary">Token létrehozása</button>
          </form>
          {error && <div className="mt-3"><Notice strong>{error}</Notice></div>}
          {token && (
            <div className="mt-3 rounded-xl border border-white p-4">
              <p className="text-sm">Másold ki most: ez a token <b>többé nem jelenik meg</b>.</p>
              <code className="mt-2 block break-all rounded-lg bg-black p-3 text-sm" data-testid="device-token">{token}</code>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(token).then(() => setCopied(true), () => setError('A másolás nem sikerült; jelöld ki kézzel.'))}>{copied ? 'Kimásolva' : 'Másolás'}</button>
                <button type="button" className="btn" onClick={() => setToken(null)}>Elrejtés</button>
              </div>
            </div>
          )}
          <div className="mt-4">
            {!devices.data?.length ? <Empty>Nincs párosított eszköz.</Empty> : devices.data.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center gap-3 border-b border-line py-2.5 text-sm">
                <span className="min-w-40 flex-1 font-medium">{d.name}</span>
                <span className="text-xs text-muted">létrehozva {dateTime(d.createdAt)} · {d.lastSeenAt ? `utoljára ${dateTime(d.lastSeenAt)}` : 'még nem csatlakozott'}</span>
                <button type="button" className="btn" onClick={() => { if (confirm(`Visszavonod: ${d.name}?`)) api('DELETE', `/api/devices/${d.id}`).then(devices.reload); }}>Visszavonás</button>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

export function StatusPage() {
  const { status, link, latency } = useNexus();
  const rows = [
    ['Szerver / WebSocket', linkView(link)], ['Sakkmotor', engineView(status)], ['AI réteg', aiView(status)], ['Adatbázis', dbView(status)],
  ] as const;
  return (
    <>
      <PageHeader title="System Status" subtitle="Valós idejű állapot, 3 másodpercenként frissítve." />
      {status?.fairplay.locked && <div className="mb-4"><Notice strong>Fair-play zár aktív.</Notice></div>}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Komponensek">
          {rows.map(([name, v]) => (
            <div key={name} className="flex items-start gap-3 border-b border-line py-3 last:border-0">
              <span className="mt-1.5"><Dot tone={v.tone} /></span>
              <div className="min-w-0 flex-1"><div className="flex justify-between gap-3 text-sm"><span>{name}</span><span className="font-semibold">{v.label}</span></div>
                {v.detail && <p className="mt-0.5 break-words text-xs text-muted">{v.detail}</p>}</div>
            </div>
          ))}
        </Card>
        <Card title="Folyamat">
          <Row label="Verzió">{status?.version ?? '–'}</Row>
          <Row label="Üzemidő">{status ? `${status.uptimeSec} s` : '–'}</Row>
          <Row label="Memória (RSS / heap)">{status ? `${status.process.rssMb} / ${status.process.heapMb} MB` : '–'}</Row>
          <Row label="CPU (szerverfolyamat)">{status ? `${status.process.cpuPercent}%` : '–'}</Row>
          <Row label="Processzormagok">{status?.process.cores ?? '–'}</Row>
          <Row label="Késleltetés">{link === 'online' && latency !== null ? `${latency} ms` : '–'}</Row>
          <p className="mt-2 text-xs text-muted">A motor külön folyamatban fut; memóriája és CPU-ja nincs benne a fenti értékekben.</p>
        </Card>
        <Card title="Keresési idők" className="lg:col-span-2"><Sparkline values={status?.stats.recentTimesMs ?? []} label="Utolsó 40 motorkeresés" /></Card>
      </div>
    </>
  );
}
