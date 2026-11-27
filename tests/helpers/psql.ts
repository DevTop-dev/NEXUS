/** Test-only Queryable that runs SQL through the `psql` CLI, for machines without the `pg` package. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Queryable } from '../../database/postgres.ts';

const run = promisify(execFile);
const literal = (v: unknown): string =>
  v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v)
  : `E'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

export function psqlQueryable(url: string): Queryable {
  return {
    async query(text, params = []) {
      const sql = text.replace(/\$(\d+)/g, (_, n) => literal(params[Number(n) - 1]));
      const returnsRows = /^\s*SELECT/i.test(sql) || /\bRETURNING\b/i.test(sql);
      const wrapped = returnsRows ? `WITH r AS (${sql}) SELECT coalesce(json_agg(r), '[]'::json) FROM r` : sql;
      const { stdout } = await run('psql', [url, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', wrapped], { maxBuffer: 20_000_000 });
      return { rows: returnsRows ? JSON.parse(stdout) : [] };
    },
  };
}
