import type { AnalysisRecord, DeviceInfo, GameRecord, GameSummary, Settings } from '../shared/types.ts';

export interface Store {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;

  saveAnalysis(record: AnalysisRecord, keep: number): Promise<void>;
  listAnalyses(limit: number, offset: number): Promise<{ items: AnalysisRecord[]; total: number }>;
  getAnalysis(id: string): Promise<AnalysisRecord | null>;
  deleteAnalysis(id: string): Promise<boolean>;

  saveGame(game: GameRecord): Promise<void>;
  listGames(limit: number, offset: number): Promise<{ items: GameSummary[]; total: number }>;
  getGame(id: string): Promise<GameRecord | null>;
  deleteGame(id: string): Promise<boolean>;

  getSettings(): Promise<Settings | null>;
  saveSettings(settings: Settings): Promise<void>;

  addDevice(device: DeviceInfo, tokenHash: string): Promise<void>;
  listDevices(): Promise<DeviceInfo[]>;
  findDevice(tokenHash: string): Promise<DeviceInfo | null>;
  touchDevice(id: string, at: string): Promise<void>;
  removeDevice(id: string): Promise<boolean>;
}

export function toGameSummary({ moves, ...rest }: GameRecord): GameSummary {
  return { ...rest, plyCount: moves.length };
}
