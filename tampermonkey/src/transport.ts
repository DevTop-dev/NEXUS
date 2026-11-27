/**
 * WebSocket first. If the browser or the page's security policy blocks it, the same
 * requests go over HTTP through GM_xmlhttpRequest and are reported identically.
 */
import { NexusSocket, newRequestId, type ServerMessage } from '../../shared/client.ts';
import type { ClientMessage } from '../../shared/protocol.ts';
import type { ScriptSettings } from './settings.ts';

export type Connection = 'unconfigured' | 'connecting' | 'online' | 'online-http' | 'offline' | 'auth-failed';

const WS_ATTEMPTS = 2;

export class Link {
  state: Connection = 'unconfigured';
  latencyMs: number | null = null;
  private socket: NexusSocket;
  private http = false;
  private failures = 0;
  private poll: ReturnType<typeof setInterval> | undefined;
  private liveAbort: (() => void) | null = null;
  private settings: () => ScriptSettings;
  private emit: (m: ServerMessage) => void;
  private changed: () => void;

  constructor(settings: () => ScriptSettings, emit: (m: ServerMessage) => void, changed: () => void) {
    this.settings = settings;
    this.emit = emit;
    this.changed = changed;
    this.socket = new NexusSocket({
      url: () => settings().serverUrl.replace(/^http/, 'ws') + '/ws',
      token: () => settings().token || null,
      autoReconnect: () => settings().autoReconnect,
    });
    this.socket.onMessage((m) => {
      this.latencyMs = this.socket.latencyMs;
      this.emit(m);
    });
    this.socket.onState((s) => {
      if (this.http) return;
      if (s === 'online') this.failures = 0;
      if (s === 'offline' && this.state === 'connecting' && ++this.failures >= WS_ATTEMPTS) return this.useHttp();
      this.set(s);
    });
  }

  start(): void {
    this.stop();
    if (!this.settings().token) return this.set('unconfigured');
    this.socket.connect();
  }

  stop(): void {
    clearInterval(this.poll);
    this.liveAbort?.();
    this.http = false;
    this.failures = 0;
    this.socket.close();
    this.set('offline');
  }

  get ready(): boolean {
    return this.state === 'online' || this.state === 'online-http';
  }

  send(m: ClientMessage): boolean {
    if (!this.http) return this.socket.send(m);
    if (m.type === 'analyze') {
      this.liveAbort?.();
      const { type: _t, ...body } = m;
      this.liveAbort = this.call('POST', '/api/analyze', body, (result) => this.emit({ type: 'analysis_result', requestId: m.requestId, result }), m.requestId);
    } else if (m.type === 'explain') {
      const { type: _t, ...body } = m;
      this.call('POST', '/api/explain', body, (explanation) => this.emit({ type: 'explanation', requestId: m.requestId, explanation }), m.requestId);
    } else if (m.type === 'history') {
      this.call('GET', `/api/history?limit=${m.limit ?? 20}`, undefined, (r) => this.emit({ type: 'history', requestId: m.requestId, ...(r as object) }), m.requestId);
    } else if (m.type === 'status') {
      this.call('GET', '/api/status', undefined, (status) => this.emit({ type: 'status', requestId: m.requestId, status }), m.requestId);
    } else if (m.type === 'fairplay') {
      this.call('POST', '/api/fairplay', { holder: m.holder, active: m.active }, () => {});
    }
    return true;
  }

  /** Fair-play reports go over HTTP too, so they arrive even while the socket reconnects. */
  reportFairplay(holder: string, active: boolean): void {
    if (this.settings().token) this.call('POST', '/api/fairplay', { holder, active }, () => {});
  }

  getGame(id: string, done: (game: unknown) => void): void {
    this.call('GET', `/api/games/${encodeURIComponent(id)}`, undefined, done);
  }

  private useHttp(): void {
    this.socket.close();
    this.http = true;
    this.set('connecting');
    const probe = () => {
      const started = Date.now();
      this.call('GET', '/api/status', undefined, (status) => {
        this.latencyMs = Date.now() - started;
        this.set('online-http');
        this.emit({ type: 'status', status });
        this.emit({ type: 'fairplay_state', locked: (status as { fairplay: { locked: boolean } }).fairplay.locked });
      });
    };
    probe();
    this.poll = setInterval(() => { if (!document.hidden) probe(); }, 6000);
  }

  private call(method: string, path: string, body: unknown, done: (data: unknown) => void, requestId: string = newRequestId()): () => void {
    const { serverUrl, token } = this.settings();
    const offline = () => {
      if (this.http) this.set('offline');
      this.emit({ type: 'error', code: 'OFFLINE', message: 'A szerver nem érhető el.', requestId });
    };
    const request = GM_xmlhttpRequest({
      method,
      url: serverUrl + path,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { data: JSON.stringify(body) } : {}),
      timeout: 90_000,
      onload: (r) => {
        let data: any = null;
        try { data = JSON.parse(r.responseText); } catch { /* handled below */ }
        if (r.status === 200 && data !== null) return done(data);
        if (r.status === 401) {
          clearInterval(this.poll);
          this.set('auth-failed');
        }
        this.emit({ type: 'error', code: data?.error?.code ?? 'INTERNAL', message: data?.error?.message ?? `HTTP ${r.status}`, requestId });
      },
      onerror: offline,
      ontimeout: offline,
    });
    return () => request.abort();
  }

  private set(s: Connection): void {
    if (s === this.state) return;
    this.state = s;
    this.changed();
  }
}
