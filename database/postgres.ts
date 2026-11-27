import { readFile } from 'node:fs/promises';
import type { AnalysisRecord, DeviceInfo, GameRecord, GameSummary, Settings } from '../shared/types.ts';
import { type Store, toGameSummary } from './store.ts';

/** Minimal surface of `pg.Pool`, so the SQL can be exercised with any client. */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
  end?(): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: unknown): string => new Date(v as string).toISOString();
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

export class PostgresStore implements Store {
  readonly kind = 'postgres' as const;
  private db: Queryable;

  constructor(db: Queryable) {
    this.db = db;
  }

  static async connect(connectionString: string): Promise<PostgresStore> {
    const { default: pg } = await import('pg' as string);
    const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 10_000 });
    // Idle client errors must not crash the process; the next query reports them.
    pool.on('error', (e: Error) => console.error('PostgreSQL:', e.message));
    return new PostgresStore(pool);
  }

  async init() {
    const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
    const statements = sql.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
    for (const s of statements) await this.db.query(s);
  }
  async ping() {
    await this.db.query('SELECT 1 AS ok');
  }
  async close() {
    await this.db.end?.();
  }

  async saveAnalysis(r: AnalysisRecord, keep: number) {
    await this.db.query(
      `INSERT INTO analyses (id, created_at, source, fen, result) VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO UPDATE SET created_at = EXCLUDED.created_at, result = EXCLUDED.result`,
      [r.id, r.createdAt, r.source, r.result.fen, JSON.stringify(r.result)],
    );
    await this.db.query(
      'DELETE FROM analyses WHERE id IN (SELECT id FROM analyses ORDER BY created_at DESC, id OFFSET $1)',
      [keep],
    );
  }
  private analysis = (row: any): AnalysisRecord => ({
    id: row.id, createdAt: iso(row.created_at), source: row.source, result: json(row.result),
  });
  async listAnalyses(limit: number, offset: number) {
    const [list, count] = await Promise.all([
      this.db.query('SELECT id, created_at, source, result FROM analyses ORDER BY created_at DESC, id LIMIT $1 OFFSET $2', [limit, offset]),
      this.db.query('SELECT count(*) AS n FROM analyses'),
    ]);
    return { items: list.rows.map(this.analysis), total: Number(count.rows[0].n) };
  }
  async getAnalysis(id: string) {
    if (!UUID.test(id)) return null;
    const { rows } = await this.db.query('SELECT id, created_at, source, result FROM analyses WHERE id = $1', [id]);
    return rows[0] ? this.analysis(rows[0]) : null;
  }
  async deleteAnalysis(id: string) {
    if (!UUID.test(id)) return false;
    const { rows } = await this.db.query('DELETE FROM analyses WHERE id = $1 RETURNING id', [id]);
    return rows.length > 0;
  }

  async saveGame(game: GameRecord) {
    const { plyCount, ...summary } = toGameSummary(game);
    await this.db.query(
      'INSERT INTO games (id, created_at, summary, moves) VALUES ($1, $2, $3::jsonb, $4::jsonb)',
      [game.id, game.createdAt, JSON.stringify({ ...summary, plyCount }), JSON.stringify(game.moves)],
    );
  }
  async listGames(limit: number, offset: number) {
    const [list, count] = await Promise.all([
      this.db.query('SELECT summary FROM games ORDER BY created_at DESC, id LIMIT $1 OFFSET $2', [limit, offset]),
      this.db.query('SELECT count(*) AS n FROM games'),
    ]);
    return { items: list.rows.map((r) => json<GameSummary>(r.summary)), total: Number(count.rows[0].n) };
  }
  async getGame(id: string) {
    if (!UUID.test(id)) return null;
    const { rows } = await this.db.query('SELECT summary, moves FROM games WHERE id = $1', [id]);
    if (!rows[0]) return null;
    const { plyCount: _count, ...summary } = json<GameSummary>(rows[0].summary);
    return { ...summary, moves: json<GameRecord['moves']>(rows[0].moves) };
  }
  async deleteGame(id: string) {
    if (!UUID.test(id)) return false;
    const { rows } = await this.db.query('DELETE FROM games WHERE id = $1 RETURNING id', [id]);
    return rows.length > 0;
  }

  async getSettings() {
    const { rows } = await this.db.query('SELECT data FROM settings WHERE id = 1');
    return rows[0] ? json<Settings>(rows[0].data) : null;
  }
  async saveSettings(settings: Settings) {
    await this.db.query(
      `INSERT INTO settings (id, data) VALUES (1, $1::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [JSON.stringify(settings)],
    );
  }

  private device = (r: any): DeviceInfo => ({
    id: r.id, name: r.name, createdAt: iso(r.created_at), lastSeenAt: r.last_seen_at ? iso(r.last_seen_at) : null,
  });
  async addDevice(d: DeviceInfo, hash: string) {
    await this.db.query('INSERT INTO devices (id, name, token_hash, created_at) VALUES ($1, $2, $3, $4)', [d.id, d.name, hash, d.createdAt]);
  }
  async listDevices() {
    const { rows } = await this.db.query('SELECT id, name, created_at, last_seen_at FROM devices ORDER BY created_at');
    return rows.map(this.device);
  }
  async findDevice(hash: string) {
    const { rows } = await this.db.query('SELECT id, name, created_at, last_seen_at FROM devices WHERE token_hash = $1', [hash]);
    return rows[0] ? this.device(rows[0]) : null;
  }
  async touchDevice(id: string, at: string) {
    await this.db.query('UPDATE devices SET last_seen_at = $2 WHERE id = $1', [id, at]);
  }
  async removeDevice(id: string) {
    if (!UUID.test(id)) return false;
    const { rows } = await this.db.query('DELETE FROM devices WHERE id = $1 RETURNING id', [id]);
    return rows.length > 0;
  }
}
