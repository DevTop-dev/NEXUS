import './gm.ts';
import { type ServerMessage, newRequestId } from '../../shared/client.ts';
import type { GameRecord } from '../../shared/types.ts';
import { findBoard, readBoard } from './adapter.ts';
import { h } from './dom.ts';
import { TabLocks, assessPage } from './fairplay.ts';
import { Panel, type Tab } from './panel.ts';
import { loadSettings, saveSettings } from './settings.ts';
import { PositionTracker } from './tracker.ts';
import { Link } from './transport.ts';
import { type Actions, CONNECTION_LABEL, type State, analysis, dashboard, history, settingsView } from './views.ts';

const settings = loadSettings();
const tracker = new PositionTracker();
const locks = new TabLocks();
const state: State = {
  connection: 'unconfigured', latency: null, status: null, position: null, boardFound: false,
  analysis: null, running: false, error: null, explanation: null, explaining: false, history: null, game: null,
};

let enabled = false; // true only while analysis is permitted in this tab
let serverLocked = false;
let ownLock = false;
let board: Element | null = null;
let observer: MutationObserver | null = null;
let readTimer: ReturnType<typeof setTimeout> | undefined;
let lastBeat = 0;
let frame = 0;
const ids = { analyze: '', explain: '', history: '' };

const link = new Link(() => settings, onMessage, () => {
  state.connection = link.state;
  if (!link.ready) { state.status = null; state.running = false; state.explaining = false; }
  panel.connection(CONNECTION_LABEL[link.state], link.state === 'online' ? 'ok' : link.state === 'online-http' ? 'idle' : 'bad');
  if (link.ready) {
    if (ownLock) link.reportFairplay(locks.holder, true);
    link.send({ type: 'status', requestId: newRequestId() });
    if (panel.tab === 'history') actions.refreshHistory();
    if (!state.analysis && settings.autoAnalyze) queueMicrotask(() => actions.analyze());
  }
  refresh();
});

const actions: Actions = {
  analyze() {
    if (!enabled || !state.position || !link.ready) return;
    ids.analyze = newRequestId();
    ids.explain = '';
    state.error = null;
    state.explanation = null;
    state.explaining = false;
    state.running = link.send({
      type: 'analyze', requestId: ids.analyze, fen: state.position.fen,
      context: { source: 'userscript', page: 'analysis' },
      ...(settings.depth ? { depth: settings.depth } : {}),
      ...(settings.multipv ? { multipv: settings.multipv } : {}),
      ...(state.position.previous ? { previous: state.position.previous } : {}),
    });
    refresh();
  },
  explain() {
    if (!enabled || !state.analysis?.complete) return;
    ids.explain = newRequestId();
    state.explaining = link.send({ type: 'explain', requestId: ids.explain, analysisId: state.analysis.analysisId });
    refresh();
  },
  setTurn(turn) {
    const next = tracker.setTurn(turn);
    if (next) positionChanged(next);
    else { state.error = 'Ez a lépő fél ebben az állásban szabálytalan.'; refresh(); }
  },
  refreshHistory() {
    if (!enabled || !link.ready) return;
    ids.history = newRequestId();
    state.error = null;
    link.send({ type: 'history', requestId: ids.history, limit: 15 });
  },
  openGame(id) {
    state.game = null;
    if (id) link.getGame(id, (game) => { if (enabled) { state.game = game as GameRecord; refresh(true); } });
    refresh(true);
  },
  save(patch, reconnect) {
    Object.assign(settings, patch);
    saveSettings(settings);
    if (reconnect && enabled) link.start();
  },
  resetPanel: () => panel.resetPosition(),
  openApp(fen) {
    GM_openInTab(settings.serverUrl + (fen ? `/analysis#fen=${encodeURIComponent(fen)}` : '/'), { active: true });
  },
};

const panel = new Panel(settings, (tab: Tab) => {
  state.error = null;
  state.game = null;
  if (tab === 'history') actions.refreshHistory();
  refresh(true);
}, () => actions.openApp(state.position?.fen));

/** Renders at most once per frame. The settings form is rebuilt only when asked, so typing is never lost. */
function refresh(force = false): void {
  if (!enabled || (panel.tab === 'settings' && !force)) return;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!enabled) return;
    const view = panel.tab === 'dashboard' ? dashboard(state, actions)
      : panel.tab === 'analysis' ? analysis(state, actions, settings)
      : panel.tab === 'history' ? history(state, actions)
      : settingsView(state, actions, settings);
    panel.content.replaceChildren(...view);
  });
}

function onMessage(m: ServerMessage): void {
  if (m.type === 'fairplay_state') {
    serverLocked = m['locked'];
    return evaluatePage();
  }
  if (m.type === 'status') { state.status = m['status']; state.latency = link.latencyMs; return refresh(); }
  if (m.type === 'pong') { state.latency = link.latencyMs; return; }
  if (!enabled) return; // results arriving after a lock are discarded
  // Only answers to the newest request are shown.
  if (m.requestId === ids.analyze) {
    if (m.type === 'analysis_info') state.analysis = m['result'];
    else if (m.type === 'analysis_result') {
      state.analysis = m['result'];
      state.running = false;
      if (settings.autoExplain && !state.analysis!.terminal) queueMicrotask(() => actions.explain());
    } else if (m.type === 'cancelled') state.running = false;
    else if (m.type === 'error') { state.error = m['message']; state.running = false; }
  } else if (m.requestId === ids.explain) {
    if (m.type === 'explanation') state.explanation = m['explanation'];
    else if (m.type === 'error') state.error = m['message'];
    state.explaining = false;
  } else if (m.requestId === ids.history) {
    if (m.type === 'history') state.history = { analyses: m['analyses'], games: m['games'] };
    else if (m.type === 'error') state.error = m['message'];
  } else return;
  refresh();
}

function positionChanged(next: NonNullable<State['position']>): void {
  state.position = next;
  state.analysis = null;
  state.explanation = null;
  state.error = null;
  state.running = false;
  state.explaining = false;
  ids.analyze = ids.explain = '';
  if (settings.autoAnalyze) actions.analyze();
  refresh();
}

function readPosition(): void {
  if (!enabled || !board) return;
  const reading = readBoard(board);
  if (!reading) return;
  const next = tracker.update(reading.placement, reading.highlights);
  if (next) positionChanged(next);
}

/** Waits for the board to settle so animations do not trigger analyses. */
function scheduleRead(): void {
  clearTimeout(readTimer);
  readTimer = setTimeout(readPosition, 180);
}

function watchBoard(): void {
  const found = enabled ? findBoard(document) : null;
  if (found === board) return;
  observer?.disconnect();
  board = found;
  state.boardFound = !!found;
  if (found) {
    observer = new MutationObserver(scheduleRead);
    observer.observe(found, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    scheduleRead();
  }
  refresh();
}

function disable(): void {
  if (!enabled) return;
  enabled = false;
  clearTimeout(readTimer);
  Object.assign(state, { position: null, analysis: null, explanation: null, history: null, game: null, running: false, explaining: false, error: null });
  ids.analyze = ids.explain = ids.history = '';
  tracker.reset();
  watchBoard();
  cancelAnimationFrame(frame); // nothing queued may repaint analysis data
  panel.content.replaceChildren(h('div', { class: 'notice' }, 'Zárolva.'));
}

function evaluatePage(): void {
  const page = assessPage(location.pathname, document);
  const playing = page.mode === 'playing';
  if (playing !== ownLock) {
    ownLock = playing;
    locks.set(playing);
    link.reportFairplay(locks.holder, playing);
  }
  const elsewhere = locks.any();
  const allowed = page.mode === 'analysis' && !elsewhere && !serverLocked;
  if (allowed) {
    panel.show('analysis');
    if (!enabled) {
      enabled = true;
      if (link.state === 'offline' || link.state === 'unconfigured') link.start();
      refresh(true);
      if (settings.autoAnalyze) scheduleRead();
    }
    watchBoard();
  } else {
    disable();
    if (page.mode === 'inactive') panel.show('hidden');
    else panel.show('locked', playing || elsewhere ? 'NEXUS · fair-play zár: játszma folyamatban' : 'NEXUS · szerveroldali fair-play zár');
    // A tab blocked by the server must stay connected to learn when the lock lifts.
    if (page.mode !== 'analysis' && link.state !== 'offline' && link.state !== 'unconfigured') link.stop();
  }
}

function tick(): void {
  evaluatePage();
  if (settings.token) for (const holder of locks.takeReleased()) link.reportFairplay(holder, false);
  // Heartbeat while this tab holds a lock, and light status polling while in use.
  // Measured by the clock: hidden tabs may run timers only once a minute.
  if (Date.now() - lastBeat >= 5000) {
    lastBeat = Date.now();
    if (ownLock) { locks.set(true); link.reportFairplay(locks.holder, true); }
    if (enabled && link.ready && !document.hidden) link.send({ type: 'status', requestId: newRequestId() });
  }
}

panel.mount();
GM_registerMenuCommand('NEXUS panel megnyitása', () => panel.open());
window.addEventListener('pagehide', () => {
  if (ownLock) { locks.set(false); link.reportFairplay(locks.holder, false); ownLock = false; }
});
window.addEventListener('popstate', evaluatePage);
setInterval(tick, 1000);
evaluatePage();
