/** Content of the four tabs. Pure functions from state to DOM. */
import { CLASS_LABEL, formatScore, winPercent } from '../../shared/analysis/evaluation.ts';
import type { AnalysisRecord, AnalysisResult, Classification, Explanation, GameRecord, GameSummary, SystemStatus } from '../../shared/types.ts';
import { h } from './dom.ts';
import { type ScriptSettings, normalizeServerUrl } from './settings.ts';
import type { Tracked } from './tracker.ts';
import type { Connection } from './transport.ts';

export interface State {
  connection: Connection;
  latency: number | null;
  status: SystemStatus | null;
  position: Tracked | null;
  boardFound: boolean;
  analysis: AnalysisResult | null;
  running: boolean;
  error: string | null;
  explanation: Explanation | null;
  explaining: boolean;
  history: { analyses: AnalysisRecord[]; games: GameSummary[] } | null;
  game: GameRecord | null;
}

export interface Actions {
  analyze(): void;
  explain(): void;
  setTurn(turn: 'w' | 'b'): void;
  refreshHistory(): void;
  openGame(id: string | null): void;
  save(patch: Partial<ScriptSettings>, reconnect: boolean): void;
  resetPanel(): void;
  openApp(fen?: string): void;
}

const CONFIDENCE = { exact: 'pontos', inferred: 'következtetett', assumed: 'feltételezett – ellenőrizd a lépő felet', manual: 'kézzel beállított' };
export const CONNECTION_LABEL: Record<Connection, string> = {
  unconfigured: 'Nincs token', connecting: 'Csatlakozás', online: 'Online', 'online-http': 'Online (HTTP)', offline: 'Offline', 'auth-failed': 'Hibás token',
};

const card = (title: string, ...children: (Node | string | null)[]) => h('div', { class: 'card' }, h('h3', {}, title), ...children);
const row = (label: string, value: string) => h('div', { class: 'row' }, h('span', { class: 'muted' }, label), h('span', { class: 'mono' }, value));
const muted = (text: string) => h('p', { class: 'muted small' }, text);
const stat = (label: string, value: string, tone: 'ok' | 'idle' | 'bad') =>
  h('div', { class: 'stat' }, h('small', {}, h('i', { class: `dot ${tone}` }), label), h('strong', { title: value }, value));
const grade = (c: Classification) =>
  h('span', { class: `grade ${c === 'blunder' || c === 'brilliant' ? 'strong' : c === 'mistake' || c === 'inaccuracy' ? 'weak' : ''}` }, CLASS_LABEL[c]);

function engineText(s: State): [string, 'ok' | 'idle' | 'bad'] {
  const e = s.status?.engine;
  if (!e) return ['Ismeretlen', 'idle'];
  if (e.state === 'unavailable') return ['Nem elérhető', 'bad'];
  if (e.state === 'ready') return [e.busy ? 'Elemez' : 'Kész', 'ok'];
  return [e.state === 'starting' ? 'Indul' : 'Készenlét', 'idle'];
}

function aiText(s: State): [string, 'ok' | 'idle' | 'bad'] {
  const a = s.status?.ai.state;
  if (!a) return ['Ismeretlen', 'idle'];
  const map = { ready: ['Működik', 'ok'], untested: ['Nem tesztelt', 'idle'], error: ['Hiba', 'bad'], disabled: ['Kikapcsolva', 'idle'], unconfigured: ['Nincs beállítva', 'idle'] } as const;
  return [...map[a]];
}

export function dashboard(s: State, a: Actions): Node[] {
  const [engine, engineTone] = engineText(s);
  const [ai, aiTone] = aiText(s);
  const online = s.connection === 'online' || s.connection === 'online-http';
  const nodes: Node[] = [];
  if (s.connection === 'unconfigured') nodes.push(h('div', { class: 'notice' }, 'Párosítsd a scriptet: a Settings fülön add meg a szerver címét és a webalkalmazásban létrehozott tokent.'));
  nodes.push(
    h('div', { class: 'grid' },
      stat('AI státusz', ai, aiTone), stat('Stockfish', engine, engineTone),
      stat('WebSocket', CONNECTION_LABEL[s.connection], s.connection === 'online' ? 'ok' : s.connection === 'online-http' ? 'idle' : 'bad'),
      stat('Elemzés', s.running ? 'Folyamatban' : s.analysis ? 'Kész' : 'Várakozik', s.running || s.analysis ? 'ok' : 'idle')),
    card('Aktuális állás',
      s.position ? h('p', { class: 'mono small break', 'data-testid': 'fen' }, s.position.fen) : muted(s.boardFound ? 'Az állás még nem olvasható.' : 'Nem találok sakktáblát az oldalon.'),
      s.position ? muted(`Megbízhatóság: ${CONFIDENCE[s.position.confidence]}`) : null),
    card('Teljesítmény',
      row('Motor mélység', s.analysis ? `${s.analysis.depth}/${s.analysis.targetDepth}` : '–'),
      row('Elemzési idő', s.analysis ? `${s.analysis.timeMs} ms` : '–'),
      row('Sebesség', s.analysis?.nps ? `${Math.round(s.analysis.nps / 1000)} kN/s` : '–'),
      row('Késleltetés', online && s.latency !== null ? `${s.latency} ms` : '–'),
      row('Szerver memória / CPU', s.status ? `${s.status.process.rssMb} MB / ${s.status.process.cpuPercent}%` : '–')),
  );
  if (s.status?.engine.error) nodes.push(h('div', { class: 'notice small' }, s.status.engine.error));
  return nodes;
}

export function analysis(s: State, a: Actions, settings: ScriptSettings): Node[] {
  const r = s.analysis;
  const best = r?.lines[0];
  const nodes: Node[] = [];
  if (s.error) nodes.push(h('div', { class: 'notice', role: 'alert' }, s.error));
  if (s.position) {
    const turn = s.position.fen.split(' ')[1] as 'w' | 'b';
    nodes.push(card('Aktuális pozíció',
      settings.showFen ? h('p', { class: 'mono small break' }, s.position.fen) : null,
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Lépésen'),
        h('button', { type: 'button', title: 'Lépő fél váltása', onclick: () => a.setTurn(turn === 'w' ? 'b' : 'w') }, `${turn === 'w' ? 'Világos' : 'Sötét'} ⇄`)),
      s.position.confidence === 'assumed' ? muted('A lépő fél nem állapítható meg az oldalból – ellenőrizd.') : null));
  }
  nodes.push(card('Motorértékelés',
    h('div', { class: 'row' },
      h('span', { class: 'score', 'data-testid': 'score' }, best ? formatScore(best.score) : r?.terminal === 'checkmate' ? 'Matt' : r?.terminal ? '½' : '–'),
      h('button', { class: 'primary', type: 'button', disabled: s.running || !s.position, onclick: () => a.analyze() }, s.running ? 'Elemzés…' : 'Elemzés')),
    h('div', { class: 'bar', title: 'Világos nyerési esélye' }, h('i', { style: `width:${best ? winPercent(best.score) : 50}%` })),
    r ? muted(`Mélység ${r.depth}/${r.targetDepth} · ${r.timeMs} ms${r.cached ? ' · gyorsítótár' : ''} · ${r.engine}`) : null,
    r?.lastMove ? h('div', { class: 'line' }, h('b', { class: 'mono' }, r.lastMove.san), grade(r.lastMove.classification), h('span', { class: 'muted small' }, r.lastMove.reason)) : null));
  if (r?.lines.length) {
    nodes.push(card('Legjobb lépések és variációk', ...r.lines.map((l) =>
      h('div', { class: 'line' }, h('span', { class: `pill mono ${l.rank === 1 ? 'top' : ''}` }, formatScore(l.score)),
        h('span', { class: 'mono' }, h('b', {}, l.san[0] ?? ''), ' ', h('span', { class: 'muted' }, l.san.slice(1, 9).join(' ')))))));
  }
  const e = s.explanation;
  const bullets = (title: string, items: string[]) =>
    items.length ? h('div', {}, h('h3', { style: 'margin-top:9px' }, title), h('ul', {}, ...items.map((x) => h('li', { class: 'bullet' }, x)))) : null;
  nodes.push(card('Stratégiai magyarázat',
    e ? h('div', {},
      h('p', { class: 'small' }, h('span', { class: `grade ${e.source === 'cloudflare-ai' ? 'strong' : ''}` }, e.source === 'cloudflare-ai' ? 'Cloudflare AI' : 'Szabályalapú (nem AI)')),
      e.notice ? muted(e.notice) : null, h('p', {}, e.summary),
      bullets('Stratégia', e.strategy), bullets('Taktika', e.tactics), bullets('Királybiztonság', e.kingSafety ? [e.kingSafety] : []),
      bullets('Gyengeségek', e.weaknesses), bullets('Tervek', e.plans), bullets('Hiba', e.mistake ? [e.mistake] : []))
      : h('button', { type: 'button', disabled: !r?.complete || s.explaining, onclick: () => a.explain() }, s.explaining ? 'Készül…' : 'Magyarázd el')));
  return nodes;
}

export function history(s: State, a: Actions): Node[] {
  if (s.game) {
    const g = s.game;
    const bad = g.moves.filter((m) => ['inaccuracy', 'mistake', 'blunder'].includes(m.classification)).length;
    return [
      h('button', { type: 'button', onclick: () => a.openGame(null) }, '← Vissza'),
      card('Játszma összesítése', row('Eredmény', g.result), row('Világos pontosság', `${g.white.accuracy}%`), row('Sötét pontosság', `${g.black.accuracy}%`), row('Hibák és pontatlanságok', String(bad))),
      card('Lépésenkénti értékelés', ...g.moves.map((m) =>
        h('div', { class: 'row' }, h('span', { class: 'mono' }, `${m.moveNumber}${m.color === 'w' ? '.' : '…'} ${m.san}`), grade(m.classification), h('span', { class: 'mono muted' }, formatScore(m.score))))),
    ];
  }
  const list = s.history;
  return [
    h('button', { type: 'button', onclick: () => a.refreshHistory() }, 'Frissítés'),
    ...(s.error ? [h('div', { class: 'notice' }, s.error)] : []),
    card('Korábbi játszmák', ...(list?.games.length
      ? list.games.map((g) => h('div', { class: 'row' }, h('span', {}, `${g.headers['White'] ?? 'Világos'} – ${g.headers['Black'] ?? 'Sötét'} (${g.result})`),
        h('button', { type: 'button', onclick: () => a.openGame(g.id) }, 'Részletek')))
      : [muted(list ? 'Nincs elemzett játszma.' : 'Betöltés…')])),
    card('Korábbi elemzések', ...(list?.analyses.length
      ? list.analyses.map((x) => h('div', { class: 'line' },
        h('span', { class: 'pill mono' }, x.result.lines[0] ? formatScore(x.result.lines[0].score) : '–'),
        h('span', { class: 'mono' }, x.result.lines[0]?.san[0] ?? ''),
        x.result.lastMove ? grade(x.result.lastMove.classification) : null,
        h('button', { type: 'button', style: 'margin-left:auto', onclick: () => a.openApp(x.result.fen) }, '↗')))
      : [muted(list ? 'Nincs mentett elemzés.' : 'Betöltés…')])),
  ];
}

export function settingsView(s: State, a: Actions, settings: ScriptSettings): Node[] {
  const url = h('input', { type: 'url', value: settings.serverUrl, spellcheck: false });
  const token = h('input', { type: 'password', value: settings.token, autocomplete: 'off', placeholder: 'nxd_…' });
  const problem = h('div', { class: 'notice small', hidden: true });
  const check = (label: string, key: 'autoAnalyze' | 'autoExplain' | 'autoReconnect' | 'showFen') =>
    h('label', { class: 'check' }, label, h('input', { type: 'checkbox', checked: settings[key], onchange: (e: Event) => a.save({ [key]: (e.target as HTMLInputElement).checked }, key === 'autoReconnect') }));
  const select = (label: string, key: 'depth' | 'multipv', options: number[]) =>
    h('label', { class: 'field' }, label,
      h('select', { onchange: (e: Event) => a.save({ [key]: Number((e.target as HTMLSelectElement).value) }, false) },
        ...options.map((v) => h('option', { value: String(v), selected: settings[key] === v }, v ? String(v) : 'Szerver alapértéke'))));
  const engine = s.status?.engine;
  return [
    card('WebSocket konfiguráció',
      h('label', { class: 'field' }, 'Szerver címe (https, vagy http://localhost)', url),
      h('label', { class: 'field' }, 'Párosítási token', token),
      problem,
      h('button', {
        class: 'primary', type: 'button',
        onclick: () => {
          const serverUrl = normalizeServerUrl(url.value);
          problem.hidden = !!serverUrl;
          problem.textContent = 'Érvénytelen cím: távoli szerverhez https szükséges.';
          if (serverUrl) a.save({ serverUrl, token: token.value.trim() }, true);
        },
      }, 'Mentés és csatlakozás'),
      check('Automatikus újracsatlakozás', 'autoReconnect')),
    card('Elemzés',
      check('Automatikus elemzés', 'autoAnalyze'), check('Automatikus magyarázat', 'autoExplain'),
      select('Elemzési mélység', 'depth', [0, 8, 12, 16, 18, 20, 22, 25]),
      select('Változatok száma', 'multipv', [0, 1, 2, 3, 4, 5])),
    card('Motor, CPU és memória',
      row('Folyamatok × szálak', engine ? `${engine.workers} × ${engine.threads}` : '–'),
      muted('A CPU- és memóriakorlát szerverbeállítás: biztonsági okból csak a webalkalmazásban módosítható.'),
      h('button', { type: 'button', onclick: () => a.openApp() }, 'Megnyitás a webalkalmazásban')),
    card('Dashboard',
      check('FEN megjelenítése az elemzésnél', 'showFen'),
      h('button', { type: 'button', onclick: () => a.resetPanel() }, 'Panel helyzetének visszaállítása')),
  ];
}
