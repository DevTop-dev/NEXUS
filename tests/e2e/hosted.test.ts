/** The web app built for static hosting (as on Vercel), talking to a NEXUS server on another origin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { ACCESS_KEY, testApp } from '../helpers/server.ts';

const SITE = 'https://nexus-hosted.example';
const SHOTS = process.env['NEXUS_SHOTS'];
const root = fileURLToPath(new URL('../..', import.meta.url));
const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(vercel.headers[0].headers.map((h: { key: string; value: string }) => [h.key.toLowerCase(), h.value]));
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };

let out: string;
let app: Awaited<ReturnType<typeof testApp>>;
let browser: Browser;

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'nexus-hosted-'));
  execFileSync(process.execPath, [join(root, 'configuration/build.mjs')], { env: { ...process.env, VERCEL: '1', NEXUS_OUT_DIR: out } });
  app = await testApp({ env: { ALLOWED_ORIGINS: SITE } });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await app?.stop();
  if (out) rmSync(out, { recursive: true, force: true });
});

async function open(options: { allowLocalNetwork?: boolean; site?: string } = {}) {
  const site = options.site ?? SITE;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (options.allowLocalNetwork !== false) await context.grantPermissions(['local-network-access'], { origin: site });
  // Stand-in for the static host: files first, every other path falls back to the app shell.
  await context.route(`${site}/**`, (route) => {
    let file = join(out, new URL(route.request().url()).pathname);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) file = join(out, 'index.html');
    return route.fulfill({ body: readFileSync(file), headers: { ...headers, 'content-type': MIME[extname(file)] ?? 'application/octet-stream' } });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${site}/`);
  return { page, context, errors };
}

async function signIn(page: Awaited<ReturnType<typeof open>>['page'], server: string) {
  await page.getByLabel('Szerver címe').fill(server);
  await page.getByLabel('Hozzáférési kulcs').fill(ACCESS_KEY);
  await page.getByRole('button', { name: 'Belépés' }).click();
}

test('asks for the server, rejects unencrypted remote addresses and connects over REST and WebSocket', async () => {
  const { page, context, errors } = await open();
  assert.equal(await page.getByLabel('Szerver címe').inputValue(), 'http://127.0.0.1:8787');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hosted-login.png` });
  await signIn(page, 'http://chess.example.com');
  await page.getByRole('alert').filter({ hasText: 'https://' }).waitFor();

  await signIn(page, app.url);
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await page.getByText('Online').filter({ visible: true }).first().waitFor();
  await page.locator('nav a', { hasText: 'Chess Analysis' }).click();
  await page.getByTestId('engine-progress').getByText(/mélység 18\/18/).waitFor();

  await page.locator('nav a', { hasText: 'Connection' }).click();
  await page.getByText(app.url, { exact: true }).waitFor();
  const script = await page.evaluate(() => fetch('/nexus-chess.user.js').then((r) => r.text()));
  assert.match(script, /==UserScript==/);

  // A deep link reload keeps the session and the server address.
  await page.reload();
  await page.getByRole('heading', { name: 'Connection Settings' }).waitFor();
  await page.getByText('Online').filter({ visible: true }).first().waitFor();

  // Signing out keeps only the address, never the access key.
  await page.getByRole('button', { name: 'Kijelentkezés' }).filter({ visible: true }).click();
  assert.equal(await page.getByLabel('Szerver címe').inputValue(), app.url);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.equal(stored.includes(ACCESS_KEY), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a site the server does not allow gets a clear error and no session', async () => {
  const { page, context } = await open({ site: 'https://somewhere-else.example' });
  await signIn(page, app.url);
  await page.getByRole('alert').filter({ hasText: 'ALLOWED_ORIGINS' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Dashboard' }).count(), 0);
  await context.close();
});

test('an address without a NEXUS server is reported', async () => {
  const { page, context } = await open();
  await signIn(page, 'http://127.0.0.1:9');
  await page.getByRole('alert').filter({ hasText: 'nem érhető el' }).waitFor();
  await context.close();
});
