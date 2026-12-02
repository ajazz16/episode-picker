// Auto-update on reopen: an installed copy (service worker active) gets a newer deploy and the app comes back
// to the front. It must switch to the new build by itself, reload exactly once, stay on the same page, not loop.
// Serves its own temporary copy of the site (it swaps files mid-test), so it ignores BASE. Chromium only:
// headless WebKit has no service worker.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['tests', 'tools', 'notes', 'node_modules', '.git', '.claude']);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ep-update-'));
const site = path.join(tmp, 'site'), newer = path.join(tmp, 'newer');
for (const dir of [site, newer]) {
  fs.mkdirSync(dir);
  for (const f of fs.readdirSync(ROOT)) if (!SKIP.has(f) && !f.startsWith('.')) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
}
// the "newer" deploy: next cache version plus a marker the test can see
const sw = path.join(newer, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(/episode-picker-v(\d+)/, (_, n) => `episode-picker-v${+n + 1}`));
fs.appendFileSync(path.join(newer, 'app.js'), "\nwindow.__build = 'newer';\n");

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
const port = await new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server.address().port)));
const U = `http://127.0.0.1:${port}/`;

let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const b = await chromium.launch({ args: ['--mute-audio'] });
const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
let loads = 0; p.on('load', () => loads++);
await p.goto(U + '#/show/bobs-burgers'); await p.waitForSelector('#pickBtn');
await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500);
ok(loads === 1, 'first install does not reload the page (' + loads + ' loads)');
await p.reload(); await p.waitForSelector('#pickBtn'); await p.waitForTimeout(800);
ok(await p.evaluate(() => !!navigator.serviceWorker.controller), 'page is controlled by the service worker');
const before = loads;
ok(await p.evaluate(() => window.__build) === undefined, 'running the current build');
fs.cpSync(newer, site, { recursive: true }); // deploy
await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // app comes back to the front
await p.waitForFunction(() => window.__build === 'newer', null, { timeout: 15000 }).catch(() => {});
ok(await p.evaluate(() => window.__build) === 'newer', 'coming back to the app loads the new build by itself');
ok(loads === before + 1, 'reloaded exactly once (' + (loads - before) + ')');
ok((await p.url()).endsWith('#/show/bobs-burgers'), 'stays on the same page');
await p.waitForTimeout(1500); ok(loads === before + 1, 'no reload loop');
await b.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(fail ? fail + ' FAILED' : 'ALL PASS'); process.exit(fail ? 1 : 0);
