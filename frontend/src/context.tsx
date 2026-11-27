import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type LinkState, NexusSocket, newRequestId } from '../../shared/client.ts';
import type { AnalysisResult, SystemStatus } from '../../shared/types.ts';
import { ApiError, type Session, loadSession, rememberServer, request, saveSession } from './api.ts';

interface Nexus {
  session: Session | null;
  login: (server: string, accessKey: string, remember: boolean) => Promise<void>;
  /** Origin of the NEXUS server this app talks to. */
  server: string;
  logout: () => void;
  api: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  socket: NexusSocket;
  link: LinkState;
  latency: number | null;
  status: SystemStatus | null;
  locked: boolean;
  mirrored: AnalysisResult | null;
  autoReconnect: boolean;
  setAutoReconnect: (v: boolean) => void;
}

const Ctx = createContext<Nexus | null>(null);
export const useNexus = (): Nexus => useContext(Ctx)!;

const readFlag = () => {
  try { return localStorage.getItem('nexus.autoReconnect') !== '0'; } catch { return true; }
};

export function NexusProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(loadSession);
  const [link, setLink] = useState<LinkState>('offline');
  const [latency, setLatency] = useState<number | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [locked, setLocked] = useState(false);
  const [mirrored, setMirrored] = useState<AnalysisResult | null>(null);
  const [autoReconnect, setAuto] = useState(readFlag);
  const tokenRef = useRef(session?.token ?? null);
  tokenRef.current = session?.token ?? null;
  const serverRef = useRef(session?.server ?? '');
  serverRef.current = session?.server ?? '';
  const autoRef = useRef(autoReconnect);
  autoRef.current = autoReconnect;

  const socket = useMemo(() => new NexusSocket({
    url: () => `${(serverRef.current || location.origin).replace(/^http/, 'ws')}/ws`,
    token: () => tokenRef.current,
    autoReconnect: () => autoRef.current,
    heartbeatMs: 10_000,
  }), []);

  const logout = useCallback(() => {
    saveSession(null);
    tokenRef.current = null;
    socket.close();
    setSession(null);
    setStatus(null);
  }, [socket]);

  const api = useCallback(async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    try {
      return await request<T>(serverRef.current, tokenRef.current, method, path, body);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) logout();
      throw e;
    }
  }, [logout]);

  const login = useCallback(async (server: string, accessKey: string, remember: boolean) => {
    const reply = await request<Omit<Session, 'server'>>(server, null, 'POST', '/api/auth/login', { accessKey });
    const s: Session = { ...reply, server };
    if (server) rememberServer(server);
    saveSession(s, remember);
    setSession(s);
  }, []);

  useEffect(() => {
    const offState = socket.onState((s) => {
      setLink(s);
      if (s === 'auth-failed') logout();
    });
    const offMessage = socket.onMessage((m) => {
      if (m.type === 'status') setStatus(m['status']);
      else if (m.type === 'pong') setLatency(socket.latencyMs);
      else if (m.type === 'fairplay_state') setLocked(m['locked']);
      else if (m.type === 'mirror') setMirrored(m['result']);
    });
    return () => { offState(); offMessage(); };
  }, [socket, logout]);

  useEffect(() => {
    if (!session) return;
    socket.connect();
    return () => socket.close();
  }, [session, socket]);

  useEffect(() => {
    if (link !== 'online') return;
    const poll = () => { if (!document.hidden) socket.send({ type: 'status', requestId: newRequestId() }); };
    poll();
    const timer = setInterval(poll, 3000);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [link, socket]);

  const setAutoReconnect = useCallback((v: boolean) => {
    setAuto(v);
    autoRef.current = v;
    try { localStorage.setItem('nexus.autoReconnect', v ? '1' : '0'); } catch { /* ignore */ }
    if (v && socket.state === 'offline') socket.connect();
  }, [socket]);

  const value: Nexus = {
    session, login, logout, api, socket, link, latency,
    server: session?.server || location.origin,
    status: link === 'online' ? status : null,
    locked, mirrored, autoReconnect, setAutoReconnect,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
