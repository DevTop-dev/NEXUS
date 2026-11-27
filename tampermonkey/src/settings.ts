export interface ScriptSettings {
  serverUrl: string;
  token: string;
  autoAnalyze: boolean;
  autoExplain: boolean;
  autoReconnect: boolean;
  depth: number; // 0 = server default
  multipv: number; // 0 = server default
  showFen: boolean;
  panel: { x: number; y: number; width: number; height: number; minimized: boolean; closed: boolean };
}

export const DEFAULTS: ScriptSettings = {
  serverUrl: 'http://127.0.0.1:8787', token: '', autoAnalyze: true, autoExplain: false, autoReconnect: true,
  depth: 0, multipv: 0, showFen: true,
  panel: { x: -1, y: 72, width: 370, height: 580, minimized: false, closed: false },
};

const KEY = 'nexus.settings';

export function loadSettings(): ScriptSettings {
  const saved = GM_getValue<Partial<ScriptSettings>>(KEY, {});
  return { ...DEFAULTS, ...saved, panel: { ...DEFAULTS.panel, ...saved.panel } };
}

export const saveSettings = (s: ScriptSettings): void => GM_setValue(KEY, s);

export { normalizeServerUrl } from '../../shared/server-url.ts';
