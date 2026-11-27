/**
 * Finds a Stockfish build:
 *  1. STOCKFISH_PATH (native binary, or a .js file run with Node)
 *  2. the `stockfish` npm package (WebAssembly build by nmrugg/stockfish.js)
 */
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { EngineCommand } from './engine.ts';

export interface LocatedEngine {
  command: EngineCommand | null;
  description: string;
}

/** Lower is better. Single-threaded lite builds work everywhere without extra Node flags. */
function preference(file: string): number {
  const order = [/lite-single/, /single/, /asm/];
  const i = order.findIndex((re) => re.test(file));
  return i < 0 ? order.length : i;
}

const forScript = (path: string): EngineCommand => ({ command: process.execPath, args: [path] });

export function pickEngineFile(files: string[], flavor?: string): string | null {
  const usable = files.filter((f) => /^stockfish.*\.js$/i.test(f) && !/worker/i.test(f));
  // stockfish[-<version>][-<flavor>][-<hash>].js
  const flavorOf = (f: string) =>
    f.replace(/^stockfish(-nnue)?(-\d+(\.\d+)*)?/i, '').replace(/(-[0-9a-f]{6,})?\.js$/, '').replace(/^-/, '') || 'full';
  const wanted = flavor ? usable.filter((f) => flavorOf(f) === flavor) : usable;
  return [...wanted].sort((a, b) => preference(a) - preference(b) || b.localeCompare(a, undefined, { numeric: true }))[0] ?? null;
}

export function locateStockfish(env: NodeJS.ProcessEnv = process.env, root = process.cwd()): LocatedEngine {
  const explicit = env['STOCKFISH_PATH'];
  if (explicit) {
    const path = resolve(root, explicit);
    if (!existsSync(path)) return { command: null, description: `STOCKFISH_PATH does not exist: ${explicit}` };
    return {
      command: /\.[cm]?[jt]s$/.test(path)
        ? { command: process.execPath, args: path.endsWith('.ts') ? ['--import', 'tsx', path] : [path] }
        : { command: path, args: [] },
      description: path,
    };
  }
  let pkgDir: string;
  try {
    pkgDir = dirname(createRequire(join(root, 'package.json')).resolve('stockfish/package.json'));
  } catch {
    return { command: null, description: 'Stockfish is not installed. Run "npm install" or set STOCKFISH_PATH.' };
  }
  for (const sub of ['bin', 'src']) {
    const dir = join(pkgDir, sub);
    if (!existsSync(dir)) continue;
    const file = pickEngineFile(readdirSync(dir), env['STOCKFISH_FLAVOR']);
    if (file) return { command: forScript(join(dir, file)), description: join(dir, file) };
  }
  return { command: null, description: 'The stockfish package contains no usable engine file. Set STOCKFISH_PATH.' };
}
