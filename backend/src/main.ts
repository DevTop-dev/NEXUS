import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { locateStockfish } from '../../chess-engine/locate.ts';
import { MemoryStore } from '../../database/memory.ts';
import { PostgresStore } from '../../database/postgres.ts';
import { ROOT, startApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';

async function main() {
  const envFile = join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const config = loadConfig();
  // A configured but unreachable database is a startup error, never a silent downgrade.
  const store = config.databaseUrl ? await PostgresStore.connect(config.databaseUrl) : new MemoryStore();
  const engine = locateStockfish(process.env, ROOT);
  const app = await startApp({ config, store, engine });

  console.log(`NEXUS CHESS AI fut: ${app.url}`);
  if (store.kind === 'memory') console.warn('! Nincs DATABASE_URL: az előzmények csak memóriában vannak és újraindításkor elvesznek.');
  const ready = await app.platform.pool.warmUp();
  const status = app.platform.pool.status();
  console.log(ready ? `Sakkmotor: ${status.name}` : `! A sakkmotor nem érhető el: ${status.error}`);
  console.log(app.platform.explainer.status().state === 'unconfigured'
    ? '! Cloudflare AI nincs beállítva: szabályalapú magyarázatok.'
    : 'Cloudflare AI beállítva (még nincs tesztelve).');

  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (stopping) process.exit(1);
      stopping = true;
      app.stop().then(() => process.exit(0), () => process.exit(1));
    });
  }
}

main().catch((e) => {
  console.error(e instanceof ConfigError ? `Konfigurációs hiba: ${e.message}` : e);
  process.exit(1);
});
