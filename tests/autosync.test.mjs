// End-to-end: two browser "devices" syncing through the real Worker code (fake KV), Chromium + WebKit.
// node e2e-autosync.mjs <repo dir>
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

// Runs the app and a local copy of the sync Worker on random ports; never touches the real Worker.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { chromium, webkit } = require('playwright');
const worker = (await import(path.join(ROOT, 'tools/sync-worker/worker.mjs'))).default;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const listen = srv => new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));

const app = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  // the page's own policy only allows the real sync server: add the local stand-in, and nothing else
  if (p.endsWith('/index.html')) return res.end(fs.readFileSync(f, 'utf8').replace("connect-src 'self'", `connect-src 'self' ${SYNC_URL}`));
  fs.createReadStream(f).pipe(res);
});
const appPort = await listen(app);
const ORIGIN = `http://127.0.0.1:${appPort}`;
const LOCAL = `http://localhost:${appPort}`; // passkeys refuse bare IP addresses

const kv = new Map();
let writes = 0, down = false;
const env = { SYNC: { get: async k => kv.get(k) ?? null, getWithMetadata: async k => ({ value: kv.get(k) ?? null, metadata: kv.has(k) ? { at: Date.now() / 1000 } : null }), put: async (k, v) => { writes++; kv.set(k, v); } }, ALLOWED_ORIGINS: `${ORIGIN},${LOCAL}` };
const sync = http.createServer(async (req, res) => {
  if (down) { req.socket.destroy(); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await worker.fetch(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
const syncPort = await listen(sync);
const SYNC_URL = `http://127.0.0.1:${syncPort}`;

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log('  ok', name); };
const seed = watched => ({ pickFrom: 'all', shows: { 'bobs-burgers': { watched, seasons: null, skipWatched: false } } });

async function device(browser, watched, withUrl = true, passkey = null) {
  const ctx = await browser.newContext();
  // passkey 'cancel' or 'foreign': a stand-in for navigator.credentials (WebKit has no virtual authenticator)
  if (passkey) await ctx.addInitScript(mode => {
    window.PublicKeyCredential = window.PublicKeyCredential || function () {};
    const no = () => Promise.reject(new DOMException('closed', 'NotAllowedError'));
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: {
      create: no,
      get: mode === 'cancel' ? no : async () => ({ response: { userHandle: new Uint8Array(16).fill(7).buffer } }),
    } });
  }, passkey);
  await ctx.addInitScript(([st, url]) => {
    window.EP_SYNC_URL = url; // never the real Worker in tests; empty hides the card
    if (!sessionStorage.getItem('seeded')) { localStorage.setItem('episode-picker-v2', JSON.stringify(st)); sessionStorage.setItem('seeded', '1'); }
  }, [seed(watched), withUrl ? SYNC_URL : '']);
  const page = await ctx.newPage();
  page.on('pageerror', e => { throw e; });
  return { ctx, page };
}
const watchedOf = page => page.evaluate(() => JSON.parse(localStorage.getItem('episode-picker-v2')).shows['bobs-burgers'].watched.slice().sort());
const syncKey = page => page.evaluate(() => JSON.parse(localStorage.getItem('episode-picker-sync-v1') || 'null'));
const waitSynced = page => page.waitForFunction(() => { const s = window.EPAutoSync && window.EPAutoSync.status(); return s && s.on && s.last && !s.busy; }, null, { timeout: 15000 });
const syncNow = async page => { await page.evaluate(() => window.EPAutoSync.syncNow()); };

for (const [name, type, opts] of [['Chromium', chromium, { args: ['--mute-audio'] }], ['WebKit', webkit, {}]]) {
  console.log(name);
  const browser = await type.launch(opts);
  kv.clear(); writes = 0; down = false;

  await check('no Worker address: no Automatic sync card, Backup & sync still works', async () => {
    const { ctx, page } = await device(browser, ['1x1'], false);
    await page.goto(`${ORIGIN}/?nosw#/backup`);
    await page.locator('#fileHead').waitFor();
    assert.equal(await page.locator('#syncHead').count(), 0);
    assert.equal(await page.evaluate(() => window.EPBackup.snapshot({ shows: {} }, {}).version), 1, 'files stay version 1');
    await ctx.close();
  });

  const A = await device(browser, ['1x1', '1x2']);
  const B = await device(browser, ['1x3']);
  let code;

  await check('A turns sync on: save-your-code step first, it stays until "I\'ve saved it"', async () => {
    await A.page.goto(`${ORIGIN}/?nosw#/backup`);
    await A.page.locator('#syncOnBtn').click();
    await A.page.locator('#syncHead', { hasText: 'Save your sync code' }).waitFor();
    const c = (await syncKey(A.page)).code;
    assert.equal((await A.page.locator('#syncCode').textContent()).replace(/\s+/g, ''), c, 'shown code is the real code');
    assert.match(await A.page.locator('.save-step').textContent(), /Episode Picker sync/);
    await A.page.goto(`${ORIGIN}/?nosw#/`); await A.page.goto(`${ORIGIN}/?nosw#/backup`);
    await A.page.locator('#syncHead', { hasText: 'Save your sync code' }).waitFor(); // still asking after leaving and coming back
    await A.page.locator('#savedBtn').click();
    await A.page.locator('#syncHead', { hasText: 'Automatic sync is on' }).waitFor();
    assert.equal((await A.page.locator('#syncCode').textContent()).replace(/\s+/g, ''), c, 'code shown on the card too');
  });

  await check('A: card, status, QR, data on the server', async () => {
    await waitSynced(A.page);
    await A.page.locator('#syncStatus', { hasText: 'Synced' }).waitFor();
    assert.ok(await A.page.locator('#syncQr svg').count(), 'QR drawn');
    code = (await syncKey(A.page)).code;
    assert.match(code, /^[A-Za-z0-9_-]{22}$/);
    assert.deepEqual(JSON.parse(kv.get('s:' + code)).state.shows['bobs-burgers'].watched.sort(), ['1x1', '1x2']);
  });

  await check('B opens the sync link, confirms, and gets A\'s marks (and A gets B\'s)', async () => {
    await B.page.goto(`${ORIGIN}/?nosw#/sync/${code}`);
    await B.page.locator('#joinHead').waitFor();
    assert.equal(new URL(B.page.url()).hash, '#/backup', 'code taken out of the address bar');
    await B.page.locator('#joinBtn').click();
    await B.page.locator('#syncHead', { hasText: 'Automatic sync is on' }).waitFor();
    await waitSynced(B.page);
    assert.deepEqual(await watchedOf(B.page), ['1x1', '1x2', '1x3']);
    await syncNow(A.page);
    assert.deepEqual(await watchedOf(A.page), ['1x1', '1x2', '1x3']);
  });

  await check('un-mark on B (show page tick) reaches A; A\'s screen redraws', async () => {
    await A.page.goto(`${ORIGIN}/?nosw#/show/bobs-burgers`);
    await A.page.locator('.row[data-k="1x1"].watched').waitFor();
    await B.page.goto(`${ORIGIN}/?nosw#/show/bobs-burgers`);
    await B.page.locator('.row[data-k="1x1"] .check').click();
    await B.page.waitForFunction(() => !JSON.parse(localStorage.getItem('episode-picker-v2')).shows['bobs-burgers'].watched.includes('1x1'));
    // debounced push from B (4 s)
    await new Promise(r => setTimeout(r, 5500));
    assert.ok(!JSON.parse(kv.get('s:' + code)).state.shows['bobs-burgers'].watched.includes('1x1'), 'server has the un-mark');
    await syncNow(A.page);
    assert.deepEqual(await watchedOf(A.page), ['1x2', '1x3']);
    await A.page.locator('.row[data-k="1x1"]:not(.watched)').waitFor();
  });

  await check('mark on A comes back to B when B returns to the app', async () => {
    await A.page.locator('.row[data-k="1x4"] .check').click();
    await syncNow(A.page);
    await B.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await B.page.waitForFunction(() => JSON.parse(localStorage.getItem('episode-picker-v2')).shows['bobs-burgers'].watched.includes('1x4'), null, { timeout: 10000 });
    assert.deepEqual(await watchedOf(B.page), ['1x2', '1x3', '1x4']);
  });

  await check('an open pick stays on the ticket when B\'s changes land (show page and home)', async () => {
    const ticket = async () => [await A.page.locator('[data-title]').textContent(), await A.page.locator('[data-code]').textContent()];
    const markOnB = async () => {
      await B.page.locator('.row[data-k="2x5"] .check').click();
      await new Promise(r => setTimeout(r, 300));
      await syncNow(B.page);
      await syncNow(A.page);
      await new Promise(r => setTimeout(r, 800)); // the redraw runs after the sync settles
    };
    // show page: pick 2x5 from the list, B marks it watched
    await A.page.locator('.row[data-k="2x5"] .t').click();
    const picked = await ticket();
    assert.equal(await A.page.locator('#watchBtn').textContent(), 'Mark as watched');
    await markOnB();
    assert.ok((await watchedOf(A.page)).includes('2x5'), 'the mark arrived');
    assert.deepEqual(await ticket(), picked, 'same episode still on the ticket');
    await A.page.locator('#watchBtn', { hasText: 'Watched ✓' }).waitFor();
    assert.ok(await A.page.locator('.row[data-k="2x5"].current.watched').count(), 'row still highlighted, now watched');
    // home: a random pick survives B un-marking it again
    await A.page.goto(`${ORIGIN}/?nosw#/`);
    // Halloweenies: a sheet-backed list, the slowest show to load again (a random pick only hit it now and then)
    await A.page.locator('.chip[data-slug="halloweenies"]').click();
    await A.page.locator('#surpriseBtn').click();
    await A.page.waitForFunction(() => !document.querySelector('#surpriseBtn').disabled && document.querySelector('[data-ticket]').classList.contains('landed'), null, { timeout: 20000 });
    const home = [...await ticket(), await A.page.locator('[data-show]').textContent()];
    await markOnB();
    assert.ok(!(await watchedOf(A.page)).includes('2x5'), 'the un-mark arrived');
    assert.deepEqual([...await ticket(), await A.page.locator('[data-show]').textContent()], home, 'same pick still on the home ticket');
    await A.page.goto(`${ORIGIN}/?nosw#/show/bobs-burgers`);
  });

  await check('a sync with nothing new spends no server write', async () => {
    const before = writes;
    await syncNow(A.page); await syncNow(B.page);
    assert.equal(writes, before);
  });

  await check('server down: status says so, marks stay; back up: catches up', async () => {
    down = true;
    await B.page.goto(`${ORIGIN}/?nosw#/backup`);
    await B.page.locator('#syncStatus').waitFor();
    await B.page.locator('#syncNowBtn').click();
    await B.page.locator('#syncStatus', { hasText: 'Couldn’t reach the sync server' }).waitFor({ timeout: 20000 });
    await B.page.evaluate(() => { const st = JSON.parse(localStorage.getItem('episode-picker-v2')); st.shows['bobs-burgers'].watched.push('2x1'); localStorage.setItem('episode-picker-v2', JSON.stringify(st)); });
    down = false;
    await B.page.reload();
    await B.page.waitForFunction(() => { const s = window.EPAutoSync && window.EPAutoSync.status(); return s && !s.error && s.last && !s.busy; }, null, { timeout: 15000 });
    assert.ok(JSON.parse(kv.get('s:' + code)).state.shows['bobs-burgers'].watched.includes('2x1'), 'change made offline reached the server');
  });

  await check('a version 2 backup imports; version 3 is refused', async () => {
    const r = await B.page.evaluate(() => {
      const ok = window.EPBackup.normalize({ app: 'episode-picker', version: 2, state: { shows: {} }, sync: { stateAt: 1 } });
      let msg = ''; try { window.EPBackup.normalize({ app: 'episode-picker', version: 3, state: { shows: {} } }); } catch (e) { msg = e.message; }
      return { sync: ok.sync, msg };
    });
    assert.deepEqual(r.sync, { stateAt: 1 });
    assert.match(r.msg, /newer version/);
  });

  await check('turn off on B: key removed, A keeps syncing', async () => {
    B.page.once('dialog', d => d.accept());
    await B.page.locator('#syncOffBtn').click();
    await B.page.locator('#syncOnBtn').waitFor();
    assert.equal(await syncKey(B.page), null);
    assert.deepEqual(await watchedOf(B.page), ['1x2', '1x3', '1x4', '2x1'], 'marks stay on B');
    await syncNow(A.page);
    assert.ok((await watchedOf(A.page)).includes('2x1'));
  });

  await check('paste a code (grouped) or a whole link on a fresh device to get the list back', async () => {
    for (const paste of [code.match(/.{1,4}/g).join(' '), `https://ajazz16.github.io/episode-picker/#/sync/${code}`]) {
      const C = await device(browser, []);
      await C.page.goto(`${ORIGIN}/?nosw#/backup`);
      await C.page.locator('#codeInput').fill(paste);
      await C.page.locator('#codeBtn').click();
      await C.page.locator('#joinHead').waitFor();
      await C.page.locator('#joinBtn').click();
      await C.page.locator('#syncHead', { hasText: 'Automatic sync is on' }).waitFor(); // a joined code counts as saved
      await waitSynced(C.page);
      assert.deepEqual(await watchedOf(C.page), await watchedOf(A.page));
      await C.ctx.close();
    }
  });

  await check('pasting something that is not a code says so and changes nothing', async () => {
    const C = await device(browser, ['1x1']);
    await C.page.goto(`${ORIGIN}/?nosw#/backup`);
    await C.page.locator('#codeInput').fill('hello there');
    await C.page.locator('#codeBtn').click();
    await C.page.locator('#toast', { hasText: 'isn’t a sync code' }).waitFor();
    assert.equal(await syncKey(C.page), null);
    await C.ctx.close();
  });

  await check('passkey: closing the sheet changes nothing; someone else\'s passkey is turned away', async () => {
    for (const mode of ['cancel', 'foreign']) {
      const C = await device(browser, ['1x1'], true, mode);
      await C.page.goto(`${ORIGIN}/?nosw#/backup`);
      await C.page.locator('#passkeyUseBtn').click();
      if (mode === 'foreign') await C.page.locator('#toast', { hasText: 'didn’t have a sync code' }).waitFor();
      else { await new Promise(r => setTimeout(r, 300)); assert.ok(!(await C.page.locator('#toast').textContent()).includes('passkey'), 'no message after cancel'); }
      assert.equal(await syncKey(C.page), null, 'sync still off');
      await C.page.locator('#syncOnBtn').click();
      await C.page.locator('#passkeySaveBtn').click(); // create() is turned down: the save step stays
      await new Promise(r => setTimeout(r, 300));
      assert.equal((await syncKey(C.page)).saved, false, 'still asking to save the code');
      await C.ctx.close();
    }
  });

  if (name === 'Chromium') await check('passkey (virtual authenticator): save on one device, restore on a fresh one', async () => {
    const withAuthenticator = async C => {
      const cdp = await C.ctx.newCDPSession(C.page);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      return { cdp, authenticatorId };
    };
    const P1 = await device(browser, ['3x1']);
    await P1.page.goto(`${LOCAL}/?nosw#/`);
    const a1 = await withAuthenticator(P1);
    await P1.page.goto(`${LOCAL}/?nosw#/backup`);
    await P1.page.locator('#syncOnBtn').click();
    await P1.page.locator('#passkeySaveBtn').click();
    await P1.page.locator('#syncHead', { hasText: 'Automatic sync is on' }).waitFor(); // a passkey counts as saved
    const p1code = (await syncKey(P1.page)).code;
    await waitSynced(P1.page);
    // saving again from the card replaces it (same user id), it doesn't add a second one
    await P1.page.locator('#passkeySaveBtn').click();
    await P1.page.locator('#toast', { hasText: 'Saved to a passkey' }).waitFor();
    const { credentials } = await a1.cdp.send('WebAuthn.getCredentials', { authenticatorId: a1.authenticatorId });
    assert.equal(credentials.length, 1, 'one passkey');
    const handle = Buffer.from(credentials[0].userHandle, 'base64');
    assert.deepEqual([...handle.subarray(0, 3)], [0x45, 0x50, 0x01], 'marked as ours');
    assert.equal(handle.subarray(3).toString('base64url'), p1code, 'holds the sync code');
    // a fresh device, the passkey arrives as if synced by iCloud Keychain
    const P2 = await device(browser, []);
    await P2.page.goto(`${LOCAL}/?nosw#/`);
    const a2 = await withAuthenticator(P2);
    await a2.cdp.send('WebAuthn.addCredential', { authenticatorId: a2.authenticatorId, credential: credentials[0] });
    await P2.page.goto(`${LOCAL}/?nosw#/backup`);
    await P2.page.locator('#passkeyUseBtn').click();
    await P2.page.locator('#joinHead').waitFor(); // the usual confirm screen: nothing changes without a tap
    assert.equal(await syncKey(P2.page), null);
    await P2.page.locator('#joinBtn').click();
    await P2.page.locator('#syncHead', { hasText: 'Automatic sync is on' }).waitFor();
    await waitSynced(P2.page);
    assert.equal((await syncKey(P2.page)).code, p1code);
    assert.deepEqual(await watchedOf(P2.page), ['3x1']);
    await P1.ctx.close(); await P2.ctx.close();
  });

  await check('bad sync link shows an error', async () => {
    await B.page.goto(`${ORIGIN}/?nosw#/sync/nope`);
    await B.page.locator('h2', { hasText: 'That sync link didn’t work' }).waitFor();
  });

  await A.ctx.close(); await B.ctx.close();
  await browser.close();
}
console.log(`\n${passed} passed`);
app.close(); sync.close();
