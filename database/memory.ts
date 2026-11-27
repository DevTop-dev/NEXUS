/** Volatile store for trying the platform without PostgreSQL. Data is lost on restart. */
import type { AnalysisRecord, DeviceInfo, GameRecord, Settings } from '../shared/types.ts';
import { type Store, toGameSummary } from './store.ts';

const MAX_GAMES = 100;

export class MemoryStore implements Store {
  readonly kind = 'memory' as const;
  private analyses: AnalysisRecord[] = [];
  private games: GameRecord[] = [];
  private settings: Settings | null = null;
  private devices = new Map<string, { info: DeviceInfo; hash: string }>();

  async init() {}
  async ping() {}
  async close() {}

  async saveAnalysis(record: AnalysisRecord, keep: number) {
    this.analyses = [record, ...this.analyses.filter((a) => a.id !== record.id)].slice(0, keep);
  }
  async listAnalyses(limit: number, offset: number) {
    return { items: this.analyses.slice(offset, offset + limit), total: this.analyses.length };
  }
  async getAnalysis(id: string) {
    return this.analyses.find((a) => a.id === id) ?? null;
  }
  async deleteAnalysis(id: string) {
    const before = this.analyses.length;
    this.analyses = this.analyses.filter((a) => a.id !== id);
    return this.analyses.length < before;
  }

  async saveGame(game: GameRecord) {
    this.games = [game, ...this.games].slice(0, MAX_GAMES);
  }
  async listGames(limit: number, offset: number) {
    return { items: this.games.slice(offset, offset + limit).map(toGameSummary), total: this.games.length };
  }
  async getGame(id: string) {
    return this.games.find((g) => g.id === id) ?? null;
  }
  async deleteGame(id: string) {
    const before = this.games.length;
    this.games = this.games.filter((g) => g.id !== id);
    return this.games.length < before;
  }

  async getSettings() {
    return this.settings;
  }
  async saveSettings(settings: Settings) {
    this.settings = structuredClone(settings);
  }

  async addDevice(info: DeviceInfo, hash: string) {
    this.devices.set(info.id, { info: { ...info }, hash });
  }
  async listDevices() {
    return [...this.devices.values()].map((d) => ({ ...d.info }));
  }
  async findDevice(hash: string) {
    const d = [...this.devices.values()].find((x) => x.hash === hash);
    return d ? { ...d.info } : null;
  }
  async touchDevice(id: string, at: string) {
    const d = this.devices.get(id);
    if (d) d.info.lastSeenAt = at;
  }
  async removeDevice(id: string) {
    return this.devices.delete(id);
  }
}
