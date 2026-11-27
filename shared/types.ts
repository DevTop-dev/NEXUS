export const VERSION = '1.0.0';

/** Engine score. `mate` is the number of moves; positive = the reference side mates. */
export interface Score {
  type: 'cp' | 'mate';
  value: number;
}

export interface EngineLine {
  rank: number;
  depth: number;
  /** Always from White's point of view. */
  score: Score;
  pv: string[];
  san: string[];
}

export type Classification =
  | 'brilliant' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface MoveVerdict {
  san: string;
  uci: string;
  classification: Classification;
  /** Win-probability lost by the mover, in percentage points. */
  winLoss: number;
  /** Centipawn loss; null when a mate score is involved. */
  cpLoss: number | null;
  accuracy: number;
  bestSan: string;
  reason: string;
}

export type TerminalStatus = 'checkmate' | 'stalemate' | 'insufficient' | 'fifty';

export interface AnalysisResult {
  analysisId: string;
  fen: string;
  depth: number;
  targetDepth: number;
  multipv: number;
  lines: EngineLine[];
  nodes: number;
  nps: number;
  timeMs: number;
  engine: string;
  cached: boolean;
  complete: boolean;
  terminal: TerminalStatus | null;
  lastMove?: MoveVerdict;
  createdAt: string;
}

export interface Explanation {
  /** `cloudflare-ai` = language model; `rules` = deterministic text, no AI involved. */
  source: 'cloudflare-ai' | 'rules';
  model: string | null;
  language: 'hu' | 'en';
  summary: string;
  strategy: string[];
  tactics: string[];
  kingSafety: string;
  weaknesses: string[];
  plans: string[];
  mistake: string;
  /** Why the AI was not used, or what was filtered from its answer. */
  notice: string | null;
}

export interface GameMoveRecord extends MoveVerdict {
  ply: number;
  color: 'w' | 'b';
  moveNumber: number;
  fenAfter: string;
  /** White point of view, after the move. */
  score: Score;
}

export interface SideSummary {
  accuracy: number;
  counts: Record<Classification, number>;
}

export interface GameRecord {
  id: string;
  createdAt: string;
  headers: Record<string, string>;
  result: string;
  depth: number;
  engine: string;
  startFen: string;
  startScore: Score;
  moves: GameMoveRecord[];
  white: SideSummary;
  black: SideSummary;
}

export type GameSummary = Omit<GameRecord, 'moves'> & { plyCount: number };

export type ClientSource = 'webapp' | 'userscript';

export interface AnalysisRecord {
  id: string;
  createdAt: string;
  source: ClientSource;
  result: AnalysisResult;
}

export interface EngineSettings {
  depth: number;
  multipv: number;
  movetimeMs: number;
  gameDepth: number;
  threads: number;
  hashMb: number;
  poolSize: number;
  cpuLimitPercent: number;
}

export interface AiSettings {
  enabled: boolean;
  model: string;
  language: 'hu' | 'en';
}

export interface HistorySettings {
  enabled: boolean;
  maxAnalyses: number;
}

export interface Settings {
  engine: EngineSettings;
  ai: AiSettings;
  history: HistorySettings;
}

export const DEFAULT_SETTINGS: Settings = {
  engine: { depth: 18, multipv: 3, movetimeMs: 5000, gameDepth: 12, threads: 1, hashMb: 64, poolSize: 1, cpuLimitPercent: 75 },
  ai: { enabled: true, model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', language: 'hu' },
  history: { enabled: true, maxAnalyses: 500 },
};

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
}

export interface SystemStatus {
  version: string;
  uptimeSec: number;
  engine: {
    state: 'ready' | 'starting' | 'unavailable' | 'idle';
    name: string | null;
    error: string | null;
    busy: number;
    queued: number;
    workers: number;
    threads: number;
  };
  ai: {
    state: 'ready' | 'untested' | 'error' | 'disabled' | 'unconfigured';
    model: string;
    lastError: string | null;
    lastSuccessAt: string | null;
    requests: number;
  };
  database: { kind: 'postgres' | 'memory'; ok: boolean; persistent: boolean; error: string | null };
  connections: { total: number; webapp: number; userscript: number };
  fairplay: { locked: boolean };
  stats: { analyses: number; cacheHits: number; failures: number; avgTimeMs: number; avgNps: number; recentTimesMs: number[] };
  process: { rssMb: number; heapMb: number; cpuPercent: number; cores: number };
}
