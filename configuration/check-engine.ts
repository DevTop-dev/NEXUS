/** Verifies that the installed chess engine starts and solves a mate in one. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { UciEngine } from '../chess-engine/engine.ts';
import { locateStockfish } from '../chess-engine/locate.ts';
import { ROOT } from '../backend/src/app.ts';

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const found = locateStockfish(process.env, ROOT);
if (!found.command) {
  console.error(`HIBA: ${found.description}`);
  process.exit(1);
}
const engine = new UciEngine(found.command);
try {
  await engine.start({ threads: 1, hashMb: 32 });
  console.log(`Motor: ${engine.name}\nFájl:  ${found.description}`);
  // Back-rank mate: the only mating move is Ra8#.
  const result = await engine.search({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', depth: 12, multipv: 1, movetimeMs: 10_000 });
  const best = result.infos[0];
  console.log(`Legjobb lépés: ${result.bestMove}, mélység: ${best?.depth}, értékelés: ${JSON.stringify(best?.score)}`);
  if (result.bestMove !== 'a1a8') throw new Error('A motor nem találta meg az egylépéses mattot.');
  console.log('RENDBEN: a sakkmotor működik.');
} catch (e) {
  console.error(`HIBA: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  engine.dispose();
}
