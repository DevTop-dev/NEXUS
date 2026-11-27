/** Window chrome: header, tabs, dragging, resizing, minimise and close. */
import { VERSION } from '../../shared/types.ts';
import { h, logo } from './dom.ts';
import { type ScriptSettings, saveSettings } from './settings.ts';
import { CSS } from './styles.ts';

export type Tab = 'dashboard' | 'analysis' | 'history' | 'settings';
const TABS: [Tab, string][] = [['dashboard', 'Dashboard'], ['analysis', 'Analysis'], ['history', 'History'], ['settings', 'Settings']];
const MIN_W = 300;
const MIN_H = 320;

export class Panel {
  tab: Tab = 'dashboard';
  readonly content = h('main');
  private host = h('div', { id: 'nexus-chess-ai' });
  private root = this.host.attachShadow({ mode: 'open' });
  private frame = h('section', { class: 'panel', role: 'dialog', 'aria-label': 'NEXUS CHESS AI' });
  private launcher = h('button', { class: 'launcher', type: 'button' });
  private dot = h('i', { class: 'dot' });
  private connText = h('span', {}, 'Offline');
  private nav = h('nav', { role: 'tablist' });
  private settings: ScriptSettings;
  private visible = false;
  private lockedBadge: string | null = null;

  constructor(settings: ScriptSettings, onTab: (t: Tab) => void, openApp: () => void) {
    this.settings = settings;
    const header = h('header', {},
      logo(),
      h('div', { class: 'brand' }, h('b', {}, 'NEXUS CHESS AI'), h('span', {}, `v${VERSION}`)),
      h('div', { class: 'conn', role: 'status' }, this.dot, this.connText),
      h('button', { class: 'icon', type: 'button', title: 'Minimalizálás', 'aria-label': 'Minimalizálás', onclick: () => this.update({ minimized: !this.settings.panel.minimized }) }, '–'),
      h('button', { class: 'icon', type: 'button', title: 'Bezárás', 'aria-label': 'Bezárás', onclick: () => this.update({ closed: true }) }, '✕'),
    );
    for (const [id, label] of TABS) {
      this.nav.append(h('button', {
        type: 'button', role: 'tab', 'data-tab': id,
        onclick: () => { this.select(id); onTab(id); },
      }, label));
    }
    this.nav.append(h('button', { type: 'button', 'data-tab': 'web', onclick: openApp }, 'Web App ↗'));
    const grip = h('div', { class: 'resize', title: 'Átméretezés' });
    this.frame.append(header, this.content, this.nav, grip);
    this.launcher.addEventListener('click', () => { if (!this.lockedBadge) this.update({ closed: false, minimized: false }); });
    this.root.append(h('style', {}, CSS), this.frame, this.launcher);
    this.drag(header, (dx, dy, start) => { this.settings.panel.x = start.x + dx; this.settings.panel.y = start.y + dy; });
    this.drag(grip, (dx, dy, start) => {
      this.settings.panel.width = Math.max(MIN_W, start.width + dx);
      this.settings.panel.height = Math.max(MIN_H, start.height + dy);
    });
    window.addEventListener('resize', () => this.place());
    this.select('dashboard');
    this.place();
  }

  mount(): void {
    if (!this.host.isConnected) document.body.append(this.host);
  }

  /** `analysis`: full panel. `locked`: badge only, nothing covers a live board. `hidden`: nothing. */
  show(mode: 'analysis' | 'locked' | 'hidden', badge = ''): void {
    this.visible = mode === 'analysis';
    this.lockedBadge = mode === 'locked' ? badge : null;
    this.render();
  }

  open(): void {
    this.update({ closed: false, minimized: false });
  }

  select(tab: Tab): void {
    this.tab = tab;
    for (const b of this.nav.querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset['tab'] === tab));
  }

  connection(label: string, tone: 'ok' | 'idle' | 'bad'): void {
    this.dot.className = `dot ${tone}`;
    this.connText.textContent = label;
  }

  resetPosition(): void {
    this.update({ x: -1, y: 72, width: 370, height: 580 });
  }

  private update(patch: Partial<ScriptSettings['panel']>): void {
    Object.assign(this.settings.panel, patch);
    saveSettings(this.settings);
    this.render();
  }

  private render(): void {
    const { closed, minimized } = this.settings.panel;
    this.frame.hidden = !this.visible || closed;
    this.frame.classList.toggle('min', minimized);
    this.launcher.hidden = !(this.lockedBadge || (this.visible && closed));
    this.launcher.replaceChildren(logo(16), this.lockedBadge ?? 'NEXUS megnyitása');
    this.place();
  }

  /** Keeps the window inside the viewport; by default it sits at the right edge, clear of the board. */
  private place(): void {
    const p = this.settings.panel;
    const width = Math.min(p.width, window.innerWidth - 8);
    const height = Math.min(p.height, window.innerHeight - 8);
    const x = p.x < 0 ? window.innerWidth - width - 16 : p.x;
    const left = Math.max(4, Math.min(x, window.innerWidth - width - 4));
    const top = Math.max(4, Math.min(p.y, window.innerHeight - (p.minimized ? 52 : height) - 4));
    Object.assign(this.frame.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }

  private drag(handle: HTMLElement, move: (dx: number, dy: number, start: ScriptSettings['panel']) => void): void {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as Element).closest('button')) return;
      e.preventDefault();
      const box = this.frame.getBoundingClientRect();
      const start = { ...this.settings.panel, x: box.left, y: box.top, width: box.width, height: box.height };
      handle.setPointerCapture(e.pointerId);
      const onMove = (m: PointerEvent) => { move(m.clientX - e.clientX, m.clientY - e.clientY, start); this.place(); };
      const onUp = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        const b = this.frame.getBoundingClientRect();
        this.update({ x: b.left, y: b.top });
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  }
}
