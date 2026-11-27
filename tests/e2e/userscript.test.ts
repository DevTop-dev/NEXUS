/**
 * Runs the built userscript in Chromium on a LOCAL FIXTURE served under the chess.com URL
 * (Tampermonkey APIs are shimmed). It does not verify the live Chess.com markup.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { START_FEN, applyMove, boardToPlacement, findUciMove, legalMoves, parseFen, toFen } from '../../shared/chess/index.ts';
import { api, mockCloudflare, testApp, wsClient } from '../helpers/server.ts';

const SHOTS = process.env['NEXUS_SHOTS'];
const SCRIPT = readFileSync(new URL('../../tampermonkey/dist/nexus-chess.user.js', import.meta.url), 'utf8');
const START = START_FEN.split(' ')[0]!;

const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: #302e2b; color: #ccc; font-family: serif; height: 900px }
  /* Hostile page styles that must not reach the panel. */
  * { text-transform: uppercase !important; letter-spacing: 3px; }
  button { display: none !important; } div { color: red; }
  wc-chess-board { display: block; position: relative; width: 640px; height: 640px; margin: 40px; background: #769656 }
  .piece, .highlight { position: absolute; width: 12.5%; height: 12.5% }
  .piece { font: bold 20px/80px monospace; text-align: center; color: #000 }
</style></head><body><wc-chess-board></wc-chess-board><div id="extra"></div><script>
  const board = document.querySelector('wc-chess-board');
  window.boardEvents = 0;
  for (const t of ['click','mousedown','mouseup','pointerdown','pointerup','pointermove','dragstart','keydown','touchstart'])
    document.addEventListener(t, (e) => { if (e.composedPath().includes(board)) window.boardEvents++; }, true);
  window.setPlacement = (placement, highlights = []) => {
    let html = highlights.map(([f, r]) => '<div class="highlight square-' + f + r + '"></div>').join('');
    placement.split('/').forEach((row, i) => {
      let file = 1;
      for (const c of row) {
        if (/\\d/.test(c)) { file += Number(c); continue; }
        const code = (c === c.toUpperCase() ? 'w' : 'b') + c.toLowerCase();
        html += '<div class="piece ' + code + ' square-' + file + (8 - i) + '" style="left:' + (file - 1) * 12.5 + '%;top:' + i * 12.5 + '%">' + c + '</div>';
        file++;
      }
    });
    board.innerHTML = html;
    window.expected = board.innerHTML;
  };
  window.setPlacement('${START}');
</script></body></html>`;

let app: Awaited<ReturnType<typeof testApp>>;
let cloudflare: Awaited<ReturnType<typeof mockCloudflare>>;
let browser: Browser;
const problems: string[] = [];
const contexts: BrowserContext[] = [];

/**
 * Chromium blocks a public page from opening a WebSocket to localhost unless the user
 * allows "local network access"; both situations are tested.
 */
async function context(options: { allowLocalNetwork: boolean }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  contexts.push(ctx);
  if (options.allowLocalNetwork) await ctx.grantPermissions(['local-network-access'], { origin: 'https://www.chess.com' });
  await ctx.addInitScript('globalThis.__name = (f) => f;'); // helper that tsx adds to serialised functions
  await ctx.exposeBinding('__gmFetch', async (_source, r: { method: string; url: string; headers: Record<string, string>; data?: string }) => {
    try {
      const res = await fetch(r.url, { method: r.method, headers: r.headers, ...(r.data ? { body: r.data } : {}) });
      return { status: res.status, responseText: await res.text() };
    } catch { return null; }
  });
  await ctx.route('https://www.chess.com/**', (route) => route.fulfill({ contentType: 'text/html', body: FIXTURE }));
  await ctx.addInitScript(({ settings }) => {
    const w = window as any;
    const P = 'gm.';
    w.GM_getValue = (k: string, d: unknown) => { const v = localStorage.getItem(P + k); return v === null ? d : JSON.parse(v); };
    w.GM_setValue = (k: string, v: unknown) => localStorage.setItem(P + k, JSON.stringify(v));
    w.GM_deleteValue = (k: string) => localStorage.removeItem(P + k);
    w.GM_listValues = () => Object.keys(localStorage).filter((k) => k.startsWith(P)).map((k) => k.slice(P.length));
    w.GM_xmlhttpRequest = (d: any) => {
      let aborted = false;
      w.__gmFetch({ method: d.method, url: d.url, headers: d.headers, data: d.data }).then((r: any) => { if (!aborted) r ? d.onload(r) : d.onerror(); });
      return { abort: () => { aborted = true; } };
    };
    w.opened = [];
    w.GM_openInTab = (url: string) => w.opened.push(url);
    w.GM_registerMenuCommand = (name: string, fn: () => void) => { w.menu = fn; };
    if (location.hostname === 'www.chess.com' && localStorage.getItem(P + 'nexus.settings') === null) w.GM_setValue('nexus.settings', settings);
  }, { settings: { serverUrl: app.url, token: app.userscript } });
  return ctx;
}

async function open(ctx: BrowserContext, path: string): Promise<Page> {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('https://www.chess.com' + path);
  await page.addScriptTag({ content: SCRIPT });
  return page;
}

const panel = (p: Page) => p.locator('#nexus-chess-ai .panel');
const launcher = (p: Page) => p.locator('#nexus-chess-ai .launcher');
const tab = (p: Page, name: string) => panel(p).locator('nav button', { hasText: name }).click();
const see = (p: Page, text: string | RegExp) => panel(p).getByText(text).first().waitFor();
const move = (p: Page, placement: string) => p.evaluate((x) => (window as any).setPlacement(x), placement);
const locked = async () => (await api(app.url, app.admin, 'GET', '/api/status')).body.fairplay.locked as boolean;
const analyzeStatus = async () => (await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: `e2e-${Math.random().toString(36).slice(2)}`, fen: START_FEN, depth: 2, context: { source: 'webapp' } })).status;
async function until(check: () => Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 100));
  }
}

let ctx: BrowserContext;
let page: Page;

before(async () => {
  cloudflare = await mockCloudflare(() => ({ json: { success: true, result: { response: {
    summary: 'TESZT AI-VÁLASZ (helyi utánzat).', strategy: ['Küzdj a centrumért.'], tactics: [], kingSafety: '', weaknesses: [], plans: [], mistake: '',
  } } } }));
  app = await testApp({ env: cloudflare.env });
  browser = await chromium.launch();
  ctx = await context({ allowLocalNetwork: true });
  page = await open(ctx, '/analysis');
});

after(async () => {
  for (const c of contexts) await c.close();
  await browser?.close();
  await app?.stop();
  await cloudflare?.stop();
});

test('mounts on the analysis board, connects and analyses the position', async () => {
  await panel(page).waitFor();
  await see(page, 'NEXUS CHESS AI');
  await panel(page).locator('.conn', { hasText: /^Online$/ }).waitFor(); // real WebSocket
  await panel(page).getByTestId('fen').getByText(START_FEN).or(panel(page).getByText(START_FEN)).first().waitFor();
  await see(page, '18/18');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u-01-dashboard.png` });
});

test('page styles do not leak into the panel', async () => {
  const style = await panel(page).locator('nav button').first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { display: s.display, transform: s.textTransform, color: getComputedStyle(el.closest('.panel')!.querySelector('.brand b')!).color };
  });
  assert.notEqual(style.display, 'none');
  assert.equal(style.transform, 'none');
  assert.equal(style.color, 'rgb(255, 255, 255)');
});

test('recognises moves, grades them and shows the AI explanation', async () => {
  await tab(page, 'Analysis');
  const afterE4 = applyMove(parseFen(START_FEN), findUciMove(parseFen(START_FEN), 'e2e4')!);
  await move(page, boardToPlacement(afterE4.board));
  await see(page, toFen(afterE4));
  await see(page, 'Best');
  await see(page, /Mélység 18\/18/);
  await panel(page).getByRole('button', { name: 'Magyarázd el' }).click();
  await see(page, 'TESZT AI-VÁLASZ');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u-02-analysis.png` });
  // The side to move can be switched by hand when it is legal to do so.
  await panel(page).getByRole('button', { name: /Sötét ⇄/ }).click();
  await see(page, /RNBQKBNR w /);
});

test('an unreadable board is ignored instead of producing a fake position', async () => {
  const before = await panel(page).locator('p.break').first().innerText();
  await move(page, '8/8/8/8/8/8/8/8');
  await page.waitForTimeout(600);
  assert.equal(await panel(page).locator('p.break').first().innerText(), before);
  await move(page, START);
  await see(page, START_FEN);
});

test('history, game details, settings and the web app button work', async () => {
  await api(app.url, app.admin, 'POST', '/api/fairplay', { holder: 'noop-holder', active: false });
  await tab(page, 'History');
  await see(page, 'Korábbi elemzések');
  await panel(page).locator('.line .pill').first().waitFor();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u-03-history.png` });
  const client = await wsClient(app.url, app.admin);
  client.send({ type: 'analyze_game', requestId: 'us-game', pgn: '[White "<b>Anna</b>"]\n\n1. f3 e5 2. g4 Qh4# 0-1', depth: 4, context: { source: 'webapp' } });
  await client.next((m) => m.type === 'game_result');
  client.close();
  await panel(page).getByRole('button', { name: 'Frissítés' }).click();
  await see(page, /<b>Anna<\/b>/);
  await panel(page).getByRole('button', { name: 'Részletek' }).click();
  await see(page, 'Játszma összesítése');
  await see(page, /Qh4#/);
  assert.equal(await panel(page).locator('main b', { hasText: 'Anna' }).count(), 0, 'names are shown as text');
  await panel(page).getByRole('button', { name: '← Vissza' }).click();
  await tab(page, 'Settings');
  const url = panel(page).locator('input[type="url"]');
  await url.fill('http://example.com');
  await panel(page).getByRole('button', { name: 'Mentés és csatlakozás' }).click();
  await see(page, /https szükséges/);
  assert.equal(await page.evaluate(() => (window as any).GM_getValue('nexus.settings', {}).serverUrl), app.url);
  await url.fill(app.url);
  // Status updates must not wipe what the user is typing.
  await url.press('End');
  await page.waitForTimeout(5500);
  assert.equal(await url.inputValue(), app.url);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u-04-settings.png` });
  await panel(page).locator('nav button', { hasText: 'Web App' }).click();
  assert.match((await page.evaluate(() => (window as any).opened))[0], new RegExp(`^${app.url}`));
});

test('the panel can be moved, resized, minimised, closed and reopened', async () => {
  await tab(page, 'Dashboard');
  const box = async () => (await panel(page).boundingBox())!;
  const start = await box();
  assert.ok(start.x > 720, 'does not cover the board by default');
  await page.mouse.move(start.x + 90, start.y + 22);
  await page.mouse.down();
  await page.mouse.move(start.x - 110, start.y + 62, { steps: 5 });
  await page.mouse.up();
  const moved = await box();
  assert.ok(Math.abs(moved.x - (start.x - 200)) <= 2 && Math.abs(moved.y - (start.y + 40)) <= 2, JSON.stringify({ start, moved }));
  await page.mouse.move(moved.x + moved.width - 6, moved.y + moved.height - 6);
  await page.mouse.down();
  await page.mouse.move(moved.x + moved.width + 74, moved.y + moved.height + 34, { steps: 5 });
  await page.mouse.up();
  const sized = await box();
  assert.ok(sized.width > moved.width + 60 && sized.height > moved.height + 20);
  await panel(page).getByRole('button', { name: 'Minimalizálás' }).click();
  assert.ok((await box()).height < 70);
  await panel(page).getByRole('button', { name: 'Minimalizálás' }).click();
  await panel(page).getByRole('button', { name: 'Bezárás' }).click();
  await panel(page).waitFor({ state: 'hidden' });
  await launcher(page).click();
  await panel(page).waitFor();
  await panel(page).getByRole('button', { name: 'Bezárás' }).click();
  await page.evaluate(() => (window as any).menu());
  await panel(page).waitFor();
  const saved = await page.evaluate(() => (window as any).GM_getValue('nexus.settings', {}).panel);
  assert.ok(Math.abs(saved.width - sized.width) <= 2);
  await page.setViewportSize({ width: 380, height: 640 });
  await page.waitForTimeout(400);
  const small = await box();
  assert.ok(small.x >= 0 && small.x + small.width <= 380 && small.y + small.height <= 640);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/u-05-small.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('long run: 150 position changes stay within memory and DOM limits', async () => {
  await tab(page, 'Analysis');
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  const measure = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const get = (n: string) => metrics.find((m) => m.name === n)!.value;
    return { heap: get('JSHeapUsedSize') / 1e6, nodes: get('Nodes'), listeners: get('JSEventListeners') };
  };
  let position = parseFen(START_FEN);
  let seed = 7;
  const play = async (n: number) => {
    for (let i = 0; i < n; i++) {
      let moves = legalMoves(position);
      if (!moves.length || position.fullmove > 60) { position = parseFen(START_FEN); await move(page, START); await page.waitForTimeout(220); moves = legalMoves(position); }
      seed = (seed * 48271) % 2147483647;
      position = applyMove(position, moves[seed % moves.length]!);
      await move(page, boardToPlacement(position.board));
      await panel(page).getByText(toFen(position).split(' ').slice(0, 2).join(' ')).first().waitFor();
    }
  };
  await play(30);
  const first = await measure();
  await play(120);
  const last = await measure();
  console.log(`# userscript soak: heap ${first.heap.toFixed(1)} -> ${last.heap.toFixed(1)} MB, nodes ${first.nodes} -> ${last.nodes}, listeners ${first.listeners} -> ${last.listeners}`);
  assert.ok(last.heap - first.heap < 10, 'heap growth');
  assert.ok(last.nodes - first.nodes < 800, 'DOM node growth');
  assert.ok(last.listeners - first.listeners < 80, 'listener growth');
});

test('the script never touches the board or sends it input', async () => {
  assert.equal(await page.evaluate(() => (window as any).boardEvents), 0);
  assert.equal(await page.evaluate(() => document.querySelector('wc-chess-board')!.innerHTML === (window as any).expected), true);
  assert.equal(await page.locator('wc-chess-board #nexus-chess-ai').count(), 0);
  assert.doesNotMatch(SCRIPT, /dispatchEvent|\.click\(\)|new (Mouse|Pointer|Keyboard|Touch)Event|innerHTML|eval\(/);
});

test('fair play: a game in another tab locks every tab and the server', async () => {
  assert.equal(await analyzeStatus(), 200);
  const game = await open(ctx, '/game/123456789');
  await launcher(game).waitFor();
  await panel(game).waitFor({ state: 'hidden' });
  assert.match(await launcher(game).innerText(), /fair-play zár/i);
  await panel(page).waitFor({ state: 'hidden' });
  await launcher(page).waitFor();
  await until(locked);
  assert.equal(await analyzeStatus(), 423);
  assert.equal(await panel(page).getByTestId('score').count(), 0, 'no stale evaluation remains in the DOM');
  await launcher(page).click();
  await panel(page).waitFor({ state: 'hidden' });
  if (SHOTS) await game.screenshot({ path: `${SHOTS}/u-06-locked.png` });
  await game.goto('https://www.chess.com/home');
  await panel(page).waitFor();
  await until(async () => !(await locked()));
  await game.close();
});

test('fair play: in-page navigation to a game locks immediately', async () => {
  await page.evaluate(() => history.pushState(null, '', '/play/online'));
  await launcher(page).waitFor();
  await until(locked);
  await page.evaluate(() => history.pushState(null, '', '/analysis'));
  await panel(page).waitFor();
  await until(async () => !(await locked()));
});

test('fair play: stored games need a visible result; finished game pages stay quiet', async () => {
  const stored = await open(ctx, '/analysis/game/live/987654321');
  await launcher(stored).waitFor();
  await until(locked);
  await stored.evaluate(() => { document.getElementById('extra')!.innerHTML = '<span class="game-result">1-0</span>'; });
  await panel(stored).waitFor();
  await until(async () => !(await locked()));
  await stored.evaluate(() => { history.pushState(null, '', '/game/live/987654321'); });
  await panel(stored).waitFor({ state: 'hidden' });
  await launcher(stored).waitFor({ state: 'hidden' });
  assert.equal(await locked(), false);
  await stored.close();
});

test('fair play: the lock survives a hidden tab whose timers run only once a minute', async () => {
  const throttled = await context({ allowLocalNetwork: true });
  const game = await throttled.newPage();
  await game.clock.install();
  await game.goto('https://www.chess.com/game/555');
  await game.addScriptTag({ content: SCRIPT });
  await launcher(game).waitFor();
  for (let minute = 1; minute <= 6; minute++) {
    await game.clock.fastForward('01:00'); // due timers fire a single time, as under throttling
    const remaining = await game.evaluate(() => {
      const w = window as any;
      const key = w.GM_listValues().find((k: string) => k.startsWith('nexus.fp.'));
      return key ? w.GM_getValue(key, 0) - Date.now() : 0;
    });
    assert.ok(remaining > 100_000, `minute ${minute}: lock expires in ${remaining} ms`);
  }
  await game.goto('https://www.chess.com/home'); // releases the lock
  await game.addScriptTag({ content: SCRIPT });
  await until(async () => !(await locked()));
});

test('falls back to HTTP when the browser blocks the WebSocket to localhost', async () => {
  const blocked = await context({ allowLocalNetwork: false });
  const p = await open(blocked, '/analysis');
  await panel(p).locator('.conn', { hasText: 'Online (HTTP)' }).waitFor({ timeout: 20_000 });
  await tab(p, 'Analysis');
  await see(p, /Mélység 18\/18/);
  await tab(p, 'History');
  await see(p, 'Korábbi elemzések');
});

test('no script errors were raised', () => {
  assert.deepEqual(problems, []);
});
