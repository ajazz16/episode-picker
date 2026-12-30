// The "we've moved" notice on the old addresses (app.js: OLD_HOSTS, NEW_HOME), in Chromium and WebKit.
// Runs an "old" and a "new" address and a sync server on random local ports, with those addresses swapped into the
// files as they're served. Made-up data; the live sync server is never called.
import { chromium, webkit } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../tools/sync-worker/worker.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (c, name) => { c ? passed++ : failed++; console.log(`${c ? 'ok  ' : 'FAIL'} ${name}`); };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const listen = handler => new Promise(done => { const s = http.createServer(handler).listen(0, 'localhost', () => done({ s, origin: `http://localhost:${s.address().port}` })); });

const LIVE_SYNC = 'https://episode-picker-sync.ajazz16.workers.dev';
const at = {};
const swap = (text, from, to) => { if (!text.includes(from)) throw new Error(`not found in the app: ${from}`); return text.replaceAll(from, to); };
const site = (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  let body;
  try { body = fs.readFileSync(path.join(ROOT, path.normalize(p))); } catch (_) { return res.writeHead(404).end(); }
  if (p === '/index.html' || p === '/autosync.js') body = swap(String(body), LIVE_SYNC, at.sync);
  if (p === '/app.js') body = swap(swap(String(body), "'https://episodes.alexzarnoski.com/'", `'${at.new}/'`), "'ajazz16.github.io'", `'${new URL(at.old).host}'`);
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
};
const kv = new Map();
const servers = [await listen(site), await listen(site), await listen(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request(at.sync + req.url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), {
    ALLOWED_ORIGINS: `${at.old},${at.new}`,
    SYNC: { get: async k => kv.get(k)?.value ?? null, getWithMetadata: async k => kv.get(k) ?? { value: null, metadata: null }, put: async (k, value, o) => { kv.set(k, { value, metadata: o.metadata }); } },
  });
  res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
})];
[at.old, at.new, at.sync] = servers.map(s => s.origin);

const eps = (s, n) => Array.from({ length: n }, (_, i) => `${s}x${i + 1}`);
const LIST = { shows: { 'bobs-burgers': { watched: [...eps(1, 13), ...eps(2, 9)], seasons: null, skipWatched: true }, ghibli: { watched: ['my-neighbor-totoro'], seasons: null, skipWatched: false } }, pickFrom: 'all' };
const N = 23;
const SYNC_KEY = 'episode-picker-sync-v1';
const count = () => Object.values(JSON.parse(localStorage.getItem('episode-picker-v2') || '{"shows":{}}').shows).reduce((n, s) => n + s.watched.length, 0);
const arrives = page => page.waitForFunction(([src, n]) => (0, eval)(`(${src})`)() === n, [String(count), N], { timeout: 15000 }).then(() => true, () => false);

for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch({ args: name === 'chromium' ? ['--mute-audio'] : [] });
  const errors = [];
  const open = async ({ list = LIST, sync, app, dead } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
    await ctx.addInitScript(([origin, list, sync, app, key]) => {
      if (location.origin !== origin) return;
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
      if (app) Object.defineProperty(navigator, 'standalone', { get: () => true, configurable: true });
      // keep test codes off this Mac's own clipboard
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.copied = t; } }, configurable: true });
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      if (list) localStorage.setItem('episode-picker-v2', JSON.stringify(list));
      if (sync) localStorage.setItem(key, JSON.stringify({ code: sync, saved: true, sync: {}, seen: null, last: null }));
    }, [at.old, list, sync, app, SYNC_KEY]);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    if (dead) await page.route(at.sync + '/**', r => r.abort());
    await page.goto(at.old + '/');
    await page.waitForSelector('.moved');
    return page;
  };
  const text = page => page.locator('.moved').innerText();

  let p = await open();
  ok((await text(p)).includes(`${N} watched marks`), `${name} browser: says how much comes along`);
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} browser: fits a phone`);
  await p.click('#moveBtn');
  await p.waitForURL(at.new + '/**');
  await p.click('#mergeBtn');
  ok(await arrives(p), `${name} browser: the whole list arrives`);
  await p.goto(at.new + '/'); await p.waitForSelector('.shows');
  ok(await p.locator('.moved').count() === 0, `${name} new address: no notice`);
  await p.goto(at.old + '/'); await p.waitForSelector('.moved');
  ok(await p.evaluate(count) === N, `${name} old address: list still there`);

  p = await open({ list: null });
  ok((await text(p)).includes('nothing saved here') && await p.locator('.moved a.pick-btn').getAttribute('href') === at.new + '/', `${name} nothing saved: a plain link`);

  p = await open({ sync: 'moved'.padEnd(22, name[0]) });
  await p.click('#moveBtn'); await p.waitForURL(at.new + '/**'); await p.click('#joinBtn');
  ok(await arrives(p), `${name} sync on: the new address joins and the list arrives`);

  p = await open({ sync: 'dead'.padEnd(22, name[0]), dead: true });
  await p.click('#moveBtn');
  await p.waitForFunction(() => /Check your connection/.test(document.querySelector('#moveStatus').textContent), null, { timeout: 15000 });
  ok(p.url().startsWith(at.old), `${name} sync on, server down: stays and says so`);

  p = await open({ app: true });
  ok((await text(p)).includes('Home Screen') && await p.locator('#moveBtn').count() === 0, `${name} home screen app: steps, not a link`);
  await p.click('#moveCodeBtn');
  await p.waitForFunction(() => /^Copied/.test(document.querySelector('#moveStatus').textContent), null, { timeout: 15000 });
  const code = await p.evaluate(() => window.copied);
  ok(code === await p.evaluate(k => JSON.parse(localStorage.getItem(k)).code, SYNC_KEY), `${name} home screen app: copies its sync code`);
  const fresh = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  await fresh.goto(at.new + '/#/backup'); await fresh.fill('#codeInput', code); await fresh.click('#codeBtn'); await fresh.click('#joinBtn');
  ok(await arrives(fresh), `${name} home screen app: pasting the code brings the list`);

  p = await open({ app: true, dead: true });
  await p.click('#moveCodeBtn');
  await p.waitForFunction(() => /reach the sync server/.test(document.querySelector('#moveStatus').textContent), null, { timeout: 15000 });
  ok(true, `${name} home screen app, server down: says so`);
  ok(!errors.length, `${name}: no page errors ${errors.join(' | ')}`);
  await browser.close();
}
servers.forEach(({ s }) => { s.closeAllConnections(); s.close(); });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
