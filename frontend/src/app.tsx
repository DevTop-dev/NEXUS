import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { normalizeServerUrl } from '../../shared/server-url.ts';
import { VERSION } from '../../shared/types.ts';
import { HOSTED, savedServer } from './api.ts';
import { useNexus } from './context.tsx';
import { Analysis } from './pages/Analysis.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { History } from './pages/History.tsx';
import { AiSettingsPage, EngineSettingsPage } from './pages/settings.tsx';
import { ConnectionPage, StatusPage } from './pages/system.tsx';
import { linkView } from './status.ts';
import { Dot, Notice, Toggle, cx } from './ui.tsx';

const PAGES: [path: string, label: string, icon: string][] = [
  ['/', 'Dashboard', 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z'],
  ['/analysis', 'Chess Analysis', 'M4 20h16M6 20V10m6 10V4m6 16v-7'],
  ['/history', 'Game History', 'M12 7v5l3 2M4 12a8 8 0 1 0 3-6.2M4 4v4h4'],
  ['/engine', 'Engine Settings', 'M8 8h8v8H8zM10 4v4m4-4v4m-4 8v4m4-4v4M4 10h4m-4 4h4m8-4h4m-4 4h4'],
  ['/ai', 'AI Settings', 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
  ['/connection', 'Connection', 'M9 15l6-6M10 6l1-1a5 5 0 0 1 7 7l-1 1M14 18l-1 1a5 5 0 0 1-7-7l1-1'],
  ['/status', 'System Status', 'M3 12h4l3-8 4 16 3-8h4'],
];

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="drop-shadow-[0_0_10px_rgba(255,255,255,.35)]">
      <path d="M16 2 28.100 9v14L16 30 3.900 23V9Z" fill="none" stroke="#fff" strokeWidth="1.4" />
      <path d="M11 22V10l10 12V10" fill="none" stroke="#fff" strokeWidth="2.200" strokeLinejoin="round" />
    </svg>
  );
}

function Login() {
  const { login } = useNexus();
  const [server, setServer] = useState(savedServer);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="grid min-h-dvh place-items-center bg-[radial-gradient(60%_50%_at_50%_30%,rgba(255,255,255,.07),transparent)] px-4 pb-20">
      <form className="card rise w-full max-w-sm p-8" onSubmit={(e) => {
        e.preventDefault();
        const target = HOSTED ? normalizeServerUrl(server) : '';
        if (target === null) return setError('A szerver címe https:// legyen; titkosítatlan http csak ezen a gépen (127.0.0.1 vagy localhost) megengedett.');
        setBusy(true);
        setError(null);
        login(target, key.trim(), remember).catch((x: Error) => { setError(x.message); setBusy(false); });
      }}>
        <div className="flex items-center gap-3"><Logo size={40} /><div><h1 className="text-lg font-semibold tracking-[.2em]">NEXUS</h1><p className="text-xs tracking-[.3em] text-muted">CHESS AI</p></div></div>
        {HOSTED && (
          <>
            <p className="mt-6 text-xs text-muted">Ez csak a kezelőfelület. A sakkmotor és az adatok a saját NEXUS szervereden futnak: indítsd el (<code>npm start</code>), majd add meg a címét.</p>
            <label className="mt-4 block text-sm text-muted">Szerver címe
              <input type="url" className="field mt-1.5" value={server} onChange={(e) => setServer(e.target.value)} placeholder="http://127.0.0.1:8787" required spellCheck={false} />
            </label>
          </>
        )}
        <label className={cx('block text-sm text-muted', HOSTED ? 'mt-4' : 'mt-8')}>Hozzáférési kulcs
          <input type="password" className="field mt-1.5" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="current-password" required autoFocus />
        </label>
        <div className="mt-2"><Toggle label="Emlékezzen ezen az eszközön" checked={remember} onChange={setRemember} /></div>
        {error && <div className="mt-3"><Notice strong>{error}</Notice></div>}
        <button type="submit" className="btn btn-primary mt-4 w-full" disabled={busy}>Belépés</button>
        <p className="mt-4 text-xs text-muted">A kulcs a szerver <code>.env</code> fájljában található (NEXUS_ACCESS_KEY). Csak a saját szerveredhez add meg.</p>
        {HOSTED && <p className="mt-2 text-xs text-muted">Ha a böngésző a helyi hálózati hozzáférésről kérdez, engedélyezd. A szerver <code>.env</code> fájljában: <code className="break-all">ALLOWED_ORIGINS={location.origin}</code></p>}
      </form>
    </main>
  );
}

export function App() {
  const { session, link, locked, logout } = useNexus();
  const [path, setPath] = useState(location.pathname);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const pop = () => { setPath(location.pathname); setNonce((n) => n + 1); };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const go = useCallback((to: string) => {
    history.pushState(null, '', to);
    setPath(location.pathname);
    window.scrollTo(0, 0);
  }, []);
  // On narrow screens the navigation scrolls sideways: keep the current page in view.
  useEffect(() => {
    const active = document.querySelector<HTMLElement>('nav [aria-current="page"]');
    const bar = active?.parentElement;
    if (active && bar) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
  }, [path, session]);
  if (!session) return <Login />;
  const pages: Record<string, ReactNode> = {
    '/': <Dashboard go={go} />, '/analysis': <Analysis key={nonce} />, '/history': <History go={go} />,
    '/engine': <EngineSettingsPage />, '/ai': <AiSettingsPage />, '/connection': <ConnectionPage />, '/status': <StatusPage />,
  };
  const current = path in pages ? path : '/';
  const view = linkView(link);
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="glass sticky top-0 z-40 border-b border-line lg:flex lg:h-dvh lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-3 px-4 py-3 lg:px-5 lg:py-6">
          <Logo />
          <div className="leading-tight"><div className="font-semibold tracking-[.22em]">NEXUS</div><div className="text-[10px] tracking-[.34em] text-muted">CHESS AI</div></div>
          <span className="ml-auto flex items-center gap-2 text-xs text-muted lg:hidden"><Dot tone={view.tone} />{view.label}</span>
        </div>
        <nav aria-label="Fő navigáció" className="relative flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible">
          {PAGES.map(([to, label, icon]) => (
            <a key={to} href={to} aria-current={current === to ? 'page' : undefined}
              onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(to); } }}
              className={cx('flex shrink-0 items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors lg:py-2.5',
                current === to ? 'bg-white font-semibold text-black shadow-[0_0_24px_-8px_rgba(255,255,255,.7)]' : 'text-muted hover:bg-hover hover:text-white')}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={icon} /></svg>
              {label}
            </a>
          ))}
        </nav>
        <div className="hidden border-t border-line p-4 text-xs text-muted lg:block">
          <div className="flex items-center gap-2"><Dot tone={view.tone} />{view.label}<span className="ml-auto">v{VERSION}</span></div>
          <button type="button" className="btn mt-3 w-full" onClick={logout}>Kijelentkezés</button>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-[1400px] min-w-0 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:py-8 lg:pb-24">
        {link === 'offline' && <div className="mb-4"><Notice strong>Megszakadt a kapcsolat a szerverrel. Újracsatlakozás…</Notice></div>}
        {locked && current !== '/analysis' && <div className="mb-4"><Notice strong>Fair-play zár aktív: folyamatban lévő játszma alatt az elemzés és az előzmények nem érhetők el.</Notice></div>}
        {pages[current]}
        <button type="button" className="btn mt-8 lg:hidden" onClick={logout}>Kijelentkezés</button>
      </main>
    </div>
  );
}
