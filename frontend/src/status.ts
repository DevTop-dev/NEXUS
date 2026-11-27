/** One place that turns server status into labels, so pages never disagree. */
import type { LinkState } from '../../shared/client.ts';
import type { SystemStatus } from '../../shared/types.ts';
import type { Tone } from './ui.tsx';

interface View { label: string; tone: Tone; detail?: string }
const unknown: View = { label: 'Ismeretlen', tone: 'idle', detail: 'Nincs kapcsolat a szerverrel' };

export function engineView(s: SystemStatus | null): View {
  if (!s) return unknown;
  const e = s.engine;
  if (e.state === 'unavailable') return { label: 'Nem elérhető', tone: 'bad', detail: e.error ?? undefined };
  if (e.state === 'starting') return { label: 'Indul', tone: 'idle' };
  if (e.state === 'idle') return { label: 'Készenlét', tone: 'idle', detail: e.name ?? 'Első kérésnél indul' };
  return { label: e.busy ? 'Elemez' : 'Kész', tone: 'ok', detail: e.name ?? undefined };
}

export function aiView(s: SystemStatus | null): View {
  if (!s) return unknown;
  const map: Record<SystemStatus['ai']['state'], View> = {
    ready: { label: 'Működik', tone: 'ok', detail: s.ai.model },
    untested: { label: 'Nem tesztelt', tone: 'idle', detail: 'Beállítva, még nem volt hívás' },
    error: { label: 'Hiba', tone: 'bad', detail: s.ai.lastError ?? undefined },
    disabled: { label: 'Kikapcsolva', tone: 'idle' },
    unconfigured: { label: 'Nincs beállítva', tone: 'idle', detail: 'Szabályalapú magyarázat aktív' },
  };
  return map[s.ai.state];
}

export function linkView(l: LinkState): View {
  const map: Record<LinkState, View> = {
    online: { label: 'Online', tone: 'ok' }, connecting: { label: 'Csatlakozás', tone: 'idle' },
    offline: { label: 'Offline', tone: 'bad' }, 'auth-failed': { label: 'Hitelesítési hiba', tone: 'bad' },
  };
  return map[l];
}

export function dbView(s: SystemStatus | null): View {
  if (!s) return unknown;
  if (!s.database.ok) return { label: 'Hiba', tone: 'bad', detail: s.database.error ?? undefined };
  return s.database.persistent
    ? { label: 'PostgreSQL', tone: 'ok', detail: 'Tartós tárolás' }
    : { label: 'Memória', tone: 'idle', detail: 'Újraindításkor törlődik' };
}
