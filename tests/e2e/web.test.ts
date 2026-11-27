/** Browser test of the built web app against the real server (with the labelled TEST engine). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { MemoryStore } from '../../database/memory.ts';
import { startApp } from '../../backend/src/app.ts';
import { ACCESS_KEY, api, fakeCommand, mockCloudflare, testApp, testConfig } from '../helpers/server.ts';

const SHOTS = process.env['NEXUS_SHOTS'];
const PAGES = ['/', '/analysis', '/history', '/engine', '/ai', '/connection', '/status'];
const store = new MemoryStore();
let app: Awaited<ReturnType<typeof testApp>>;
let cloudflare: Awaited<ReturnType<typeof mockCloudflare>>;
let browser: Browser;
let page: Page;
const problems: string[] = [];

const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const nav = (label: string) => page.locator('nav a', { hasText: label }).click();
const square = (s: string) => page.locator(`[data-square="${s}"]`);
const text = (s: string) => page.getByText(s, { exact: false }).filter({ visible: true }).first();

before(async () => {
  cloudflare = await mockCloudflare(() => ({ json: { success: true, result: { response: {
    summary: 'TESZT AI-VÁLASZ (helyi utánzat).', strategy: ['Küzdj a centrumért.'], tactics: [], kingSafety: 'A király még középen áll.',
    weaknesses: [], plans: ['Fejleszd a könnyűtiszteket.'], mistake: null,
  } } } }));
  app = await testApp({ store, env: cloudflare.env });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // Failed requests that the tests provoke on purpose are logged by the browser itself.
    if (m.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(m.text())) problems.push(m.text());
  });
  page.on('dialog', (d) => void d.accept());
});

after(async () => {
  await browser?.close();
  await app?.stop();
  await cloudflare?.stop();
});

test('login rejects a wrong key and accepts the right one', async () => {
  await page.goto(app.url);
  await page.getByLabel('Hozzáférési kulcs').fill('wrong-key-wrong-key-wrong-key');
  await page.getByRole('button', { name: 'Belépés' }).click();
  await page.getByRole('alert').waitFor();
  await shot('01-login');
  await page.getByLabel('Hozzáférési kulcs').fill(ACCESS_KEY);
  await page.getByRole('button', { name: 'Belépés' }).click();
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await text('Online').waitFor();
});

test('the DevTop footer is present and Post is hidden until asked for', async () => {
  assert.equal(await page.locator('#devtopBar').isVisible(), true);
  assert.equal(await page.locator('#devtopPostBtn').isVisible(), false);
  await page.locator('#devtopDash').click();
  await page.locator('#devtopPostBtn').click();
  await page.locator('#devtopPw').fill('not-the-code');
  await page.locator('#devtopSend').click();
  await text('Wrong code.').waitFor();
  await page.locator('#devtopCancel').click();
  await page.locator('#devtopDash').click();
});

test('playing moves produces engine lines, a verdict and an AI explanation', async () => {
  await nav('Chess Analysis');
  await page.getByTestId('engine-progress').getByText(/mélység 18\/18/).waitFor();
  await square('e2').click();
  await square('e4').click();
  assert.match(await page.getByTestId('current-fen').innerText(), /4P3\/8\/PPPP1PPP\/RNBQKBNR b/);
  await page.getByTestId('engine-progress').getByText(/mélység 18\/18/).waitFor();
  await text('NEXUS TEST ENGINE (not Stockfish)').waitFor();
  assert.equal(await page.locator('ol li button').count() >= 3, true);
  await page.getByRole('button', { name: 'Magyarázd el' }).click();
  await text('TESZT AI-VÁLASZ').waitFor();
  await text('Cloudflare AI').waitFor();
  await shot('02-analysis');
});

test('bad input is reported, FEN promotion and PGN import work, and markup stays text', async () => {
  await page.getByLabel('FEN', { exact: true }).fill('not a fen');
  await page.getByRole('button', { name: 'Betöltés', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.getByLabel('FEN', { exact: true }).fill('8/P6k/8/8/8/8/7K/8 w - - 0 1');
  await page.getByRole('button', { name: 'Betöltés', exact: true }).click();
  await square('a7').click();
  await square('a8').click();
  await page.getByRole('dialog', { name: 'Átváltozás' }).getByRole('button', { name: 'huszár' }).click();
  assert.match(await page.getByTestId('current-fen').innerText(), /^N7\//);
  await page.getByText('PGN importálása').click();
  await page.getByLabel('PGN', { exact: true }).fill('1. e4 e5 2. Nf3 Nc6 *');
  await page.getByRole('button', { name: 'PGN betöltése' }).click();
  await page.getByRole('button', { name: 'Nc6', exact: true }).waitFor();
});

test('a whole game can be analysed and browsed', async () => {
  await nav('Game History');
  await page.getByLabel('PGN').fill('[White "<img src=x onerror=alert(1)>"]\n[Black "Teszt"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0');
  await page.getByRole('button', { name: 'Játszma elemzése' }).click();
  await text('Világos pontosság').waitFor();
  await text('<img src=x onerror=alert(1)>').waitFor();
  assert.equal(await page.locator('img[src="x"]').count(), 0);
  await page.getByRole('button', { name: 'Következő ▶︎' }).click();
  await shot('03-history');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PGN', exact: true }).click()]);
  assert.match(readFileSync((await download.path())!, 'utf8'), /Qxf7# 1-0/);
  await page.getByRole('tab', { name: /Elemzések/ }).click();
  await page.getByRole('button', { name: 'Megnyitás' }).first().waitFor();
});

test('settings are saved on the server', async () => {
  await nav('Engine Settings');
  await page.getByLabel('Változatok száma (MultiPV)').fill('2');
  await page.getByRole('button', { name: 'Mentés', exact: true }).click();
  await text('Beállítások mentve').waitFor();
  assert.equal((await api(app.url, app.admin, 'GET', '/api/settings')).body.engine.multipv, 2);
  await shot('04-engine');
  await nav('AI Settings');
  await page.getByRole('button', { name: 'Teszt futtatása' }).click();
  await text('TESZT AI-VÁLASZ').waitFor();
  await shot('05-ai');
});

test('a device can be paired and revoked', async () => {
  await nav('Connection');
  await page.getByLabel('Eszköz neve').fill('E2E eszköz');
  await page.getByRole('button', { name: 'Token létrehozása' }).click();
  const token = await page.getByTestId('device-token').innerText();
  assert.match(token, /^nxd_/);
  assert.equal((await api(app.url, token, 'GET', '/api/status')).status, 200);
  await shot('06-connection');
  await page.locator('div', { has: page.getByText('E2E eszköz', { exact: true }) }).last().getByRole('button', { name: 'Visszavonás' }).click();
  await page.getByText('E2E eszköz', { exact: true }).waitFor({ state: 'detached' });
  assert.equal((await api(app.url, token, 'GET', '/api/status')).status, 401);
  const script = await fetch(app.url + '/nexus-chess.user.js');
  assert.match(await script.text(), /^\/\/ ==UserScript==/);
});

test('every page renders without horizontal overflow on desktop, tablet and phone', async () => {
  await nav('Dashboard');
  await text('Legutóbbi játszmák').waitFor();
  await shot('07-dashboard');
  for (const [name, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1100], ['phone', 360, 780]] as const) {
    await page.setViewportSize({ width, height });
    for (const path of PAGES) {
      await page.goto(app.url + path);
      await page.locator('h1').waitFor();
      await page.waitForTimeout(450);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${name} ${path} overflows by ${overflow}px`);
      await shot(`r-${name}${path === '/' ? '-dashboard' : path.replace('/', '-')}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 960 });
});

test('fair-play lock disables analysis and lifts again', async () => {
  await page.goto(app.url + '/analysis');
  const lock = (active: boolean) => api(app.url, app.userscript, 'POST', '/api/fairplay', { holder: 'e2e-holder-1', active });
  await lock(true);
  await text('Fair-play zár aktív').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Elemzés', exact: true }).isDisabled(), true);
  assert.equal(await page.getByTestId('engine-progress').innerText(), '');
  await shot('08-fairplay');
  await lock(false);
  await text('Fair-play zár aktív').waitFor({ state: 'detached' });
  await page.getByTestId('engine-progress').getByText(/mélység/).waitFor();
});

test('the web app can follow positions coming from the userscript', async () => {
  await page.goto(app.url + '/analysis');
  await page.getByRole('switch', { name: /Userscript követése/ }).click();
  const fen = '4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1';
  const sent = await api(app.url, app.userscript, 'POST', '/api/analyze', { requestId: 'mirror-1', fen, depth: 4, context: { source: 'userscript', page: 'analysis' } });
  assert.equal(sent.status, 200);
  await page.getByTestId('current-fen').getByText(fen).or(page.getByText(fen, { exact: true })).first().waitFor();
  await page.getByTestId('engine-progress').getByText(/mélység 4\/4/).waitFor();
});

test('the app reconnects after a server restart', async () => {
  const port = app.port;
  await app.stop();
  await text('Megszakadt a kapcsolat').waitFor();
  const config = { ...testConfig({ ...cloudflare.env, PORT: String(port) }) };
  const next = await startApp({ config, store, engine: { command: fakeCommand, description: 'fake' } });
  app = { ...app, ...next };
  await text('Megszakadt a kapcsolat').waitFor({ state: 'detached', timeout: 25_000 });
  await square('d2').click();
  await square('d4').click();
  await page.getByTestId('engine-progress').getByText(/mélység 18\/18/).waitFor();
});

test('long run: 150 positions without leaking DOM nodes or memory', async () => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const measure = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const get = (n: string) => metrics.find((m) => m.name === n)!.value;
    return { heap: get('JSHeapUsedSize') / 1e6, nodes: get('Nodes'), listeners: get('JSEventListeners') };
  };
  const cycle = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await page.getByRole('button', { name: 'Alapállás' }).click();
      await square(i % 2 ? 'e2' : 'd2').click();
      await square(i % 2 ? 'e4' : 'd4').click();
      await page.getByTestId('engine-progress').getByText(/mélység/).waitFor();
    }
  };
  await cycle(25);
  const first = await measure();
  await cycle(125);
  const last = await measure();
  console.log(`# web soak: heap ${first.heap.toFixed(1)} -> ${last.heap.toFixed(1)} MB, nodes ${first.nodes} -> ${last.nodes}, listeners ${first.listeners} -> ${last.listeners}`);
  assert.ok(last.heap - first.heap < 12, 'heap growth');
  assert.ok(last.nodes - first.nodes < 1500, 'DOM node growth');
  assert.ok(last.listeners - first.listeners < 200, 'listener growth');
});

test('no script errors or CSP violations were seen', () => {
  assert.deepEqual(problems, []);
});
