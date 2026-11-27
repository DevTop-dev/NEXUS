/** Builds the web app (esbuild + Tailwind compiler) and the Tampermonkey userscript. */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { compile } from 'tailwindcss';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const out = process.env.NEXUS_OUT_DIR ?? join(root, 'frontend/dist');

// On a static host (Vercel sets VERCEL=1) the page has no server of its own,
// so the login screen asks for the address of the user's NEXUS server.
const defaultServer = process.env.NEXUS_DEFAULT_SERVER ?? (process.env.VERCEL ? 'http://127.0.0.1:8787' : '');

async function sources(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(entries.map((e) => (e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)])));
  return nested.flat();
}

async function css() {
  const compiler = await compile(await readFile(join(root, 'frontend/src/styles.css'), 'utf8'), {
    base: join(root, 'frontend/src'),
    async loadStylesheet(id, base) {
      const path = id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : join(base, id);
      return { path, base: dirname(path), content: await readFile(path, 'utf8') };
    },
  });
  // Every token that could be a utility class; Tailwind ignores the rest.
  const candidates = new Set();
  for (const file of await sources(join(root, 'frontend/src'))) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const token of (await readFile(file, 'utf8')).split(/[\s"'`{}<>;]+/)) if (token) candidates.add(token);
  }
  await writeFile(join(out, 'assets/app.css'), compiler.build([...candidates]));
}

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'assets'), { recursive: true });
await cp(join(root, 'frontend/public'), out, { recursive: true });
await css();
await build({
  entryPoints: [join(root, 'frontend/src/main.tsx')], outfile: join(out, 'assets/app.js'),
  bundle: true, minify: true, format: 'esm', target: 'es2022', jsx: 'automatic', charset: 'utf8', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"', __NEXUS_DEFAULT_SERVER__: JSON.stringify(defaultServer) },
});

const header = await readFile(join(root, 'tampermonkey/header.txt'), 'utf8');
await build({
  entryPoints: [join(root, 'tampermonkey/src/main.ts')], outfile: join(root, 'tampermonkey/dist/nexus-chess.user.js'),
  bundle: true, minify: false, format: 'iife', target: 'es2022', charset: 'utf8', logLevel: 'warning',
  banner: { js: header.trim() + '\n' },
});
// A static host serves only frontend/dist, so the userscript has to be in there too.
await cp(join(root, 'tampermonkey/dist/nexus-chess.user.js'), join(out, 'nexus-chess.user.js'));
console.log('Build kész: frontend/dist és tampermonkey/dist/nexus-chess.user.js');
