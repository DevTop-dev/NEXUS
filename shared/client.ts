/** Reconnecting WebSocket client shared by the web app and the userscript. */
import { PROTOCOL_VERSION } from './constants.ts';
import type { ClientMessage } from './protocol.ts';

export type LinkState = 'offline' | 'connecting' | 'online' | 'auth-failed';

// Server messages are produced by our own trusted backend; consumers switch on `type`.
export type ServerMessage = { type: string; requestId?: string; [key: string]: any };

export interface SocketOptions {
  url: () => string;
  token: () => string | null;
  autoReconnect?: () => boolean;
  heartbeatMs?: number;
  createSocket?: (url: string) => WebSocket;
}

export class NexusSocket {
  state: LinkState = 'offline';
  latencyMs: number | null = null;
  private ws: WebSocket | null = null;
  private attempts = 0;
  private wanted = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private lastPong = 0;
  private listeners = new Set<(m: ServerMessage) => void>();
  private stateListeners = new Set<(s: LinkState) => void>();
  private options: SocketOptions;

  constructor(options: SocketOptions) {
    this.options = options;
  }

  onMessage(fn: (m: ServerMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onState(fn: (s: LinkState) => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  connect(): void {
    this.wanted = true;
    this.attempts = 0;
    this.open();
  }

  close(): void {
    this.wanted = false;
    this.teardown();
    this.setState('offline');
  }

  /** Returns false when not connected; callers decide whether to queue or fall back. */
  send(message: ClientMessage): boolean {
    if (this.state !== 'online' || !this.ws) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  private setState(s: LinkState): void {
    if (this.state === s) return;
    this.state = s;
    for (const fn of this.stateListeners) fn(s);
  }

  private teardown(): void {
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeatTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      try { ws.close(); } catch { /* already closed */ }
    }
  }

  private open(): void {
    this.teardown();
    const token = this.options.token();
    if (!token) return this.setState('offline');
    this.setState('connecting');
    let ws: WebSocket;
    try {
      ws = this.options.createSocket ? this.options.createSocket(this.options.url()) : new WebSocket(this.options.url());
    } catch {
      return this.lost();
    }
    this.ws = ws;
    // Guards against sockets that never open or never answer the auth message.
    this.reconnectTimer = setTimeout(() => this.lost(), 8000);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token, protocol: PROTOCOL_VERSION }));
    ws.onmessage = (event) => {
      let msg: ServerMessage;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'auth_ok') {
        clearTimeout(this.reconnectTimer);
        this.attempts = 0;
        this.lastPong = Date.now();
        this.setState('online');
        this.startHeartbeat(this.options.heartbeatMs ?? 15_000);
      } else if (msg.type === 'pong') {
        this.lastPong = Date.now();
        this.latencyMs = Math.max(0, Date.now() - msg['t']);
      } else if (msg.type === 'error' && msg['code'] === 'AUTH_FAILED') {
        this.wanted = false;
        this.teardown();
        this.setState('auth-failed');
      }
      for (const fn of this.listeners) fn(msg);
    };
    ws.onclose = () => this.lost();
    ws.onerror = () => { /* onclose follows */ };
  }

  private startHeartbeat(interval: number): void {
    clearInterval(this.heartbeatTimer);
    const ping = () => this.ws?.send(JSON.stringify({ type: 'ping', t: Date.now() }));
    ping();
    this.heartbeatTimer = setInterval(() => {
      // Throttled background tabs fire late, so the dead-link limit is generous.
      if (Date.now() - this.lastPong > Math.max(interval * 3, 90_000)) return this.lost();
      ping();
    }, interval);
  }

  private lost(): void {
    this.teardown();
    this.setState('offline');
    if (!this.wanted || this.options.autoReconnect?.() === false) return;
    const base = Math.min(30_000, 500 * 2 ** this.attempts++);
    this.reconnectTimer = setTimeout(() => this.open(), base * (0.75 + Math.random() * 0.5));
  }
}

export function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}
