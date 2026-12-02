const pw = require('playwright');
const fs = require('fs'), path = require('path');
const ORIGIN = process.env.BASE || 'http://127.0.0.1:8417';
const BASE = ORIGIN + '/?nosw';
const S = process.env.OUT || require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'ep-backup-'));
for (const d of ['files', 'shots']) require('fs').mkdirSync(require('path').join(S, d), { recursive: true });
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('  FAIL', msg); } };
const canon = st => JSON.parse(JSON.stringify(st, (k, v) => (v === null || v === false || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)) ? undefined : (Array.isArray(v) && k === 'watched') ? [...v].sort() : v));
const SEED_STATE = {
  shows: {
    'bobs-burgers': { watched: ['1x1', '1x2', '5x16', '16x3'], seasons: [1, 2, 5], skipWatched: true },
    buffy: { watched: ['1x1', '2x22', '3x9'], seasons: null, skipWatched: false },
    simpsons: { watched: ['1x1', '36x19', '7x8'], seasons: null, skipWatched: false, holiday: 'treehouse' },
    ghibli: { watched: ['totoro', 'spirited-away'], seasons: null, skipWatched: false, director: 'Hayao Miyazaki' },
    'tvm-999': { watched: ['1x2'], seasons: null, skipWatched: false },
  },
  pickFrom: 'buffy', orders: { 'buffy-angel': { filter: 'xo' } }, migratedV1: true,
};
const FAKE_EPS = [1, 2, 3].map(n => ({ id: 9000 + n, season: 1, number: n, name: `Fake ${n}`, airdate: '2020-01-0' + n, runtime: 30, type: 'regular' }));
const SEED_CUSTOM = { 'tvm-999': { slug: 'tvm-999', name: 'Fake Show', years: '2020', network: 'Net', tvmaze: 999, color: '#3d4f9e', count: 3, seasons: 1, source: 'TVmaze', updated: '2026-12-01',
  episodes: FAKE_EPS.map((e, i) => ({ n: i + 1, s: 1, e: e.number, title: e.name, alt: '', airdate: e.airdate, writer: '', director: '', runtime: 30, tv: e.id })) } };

// TVmaze stub inside the page (WebKit's page.route doesn't see cross-origin fetches). Set localStorage 'tv-down' to fail.
async function stubTVmaze(page) {
  await page.addInitScript(eps => {
    const real = window.fetch.bind(window);
    window.fetch = (url, opts) => {
      const u = String(url);
      if (!u.startsWith('https://api.tvmaze.com/')) return real(url, opts);
      if (sessionStorage.getItem('tv-down')) return Promise.reject(new TypeError('offline'));
      const body = /\/shows\/999\/episodes/.test(u) ? eps : /\/shows\/999$/.test(u) ? { id: 999, name: 'Fake Show', premiered: '2020-01-01', ended: '2020-02-01', network: { name: 'Net' } } : null;
      return Promise.resolve(new Response(JSON.stringify(body), { status: body ? 200 : 404, headers: { 'content-type': 'application/json' } }));
    };
  }, FAKE_EPS);
}
const store = page => page.evaluate(() => ({ state: JSON.parse(localStorage.getItem('episode-picker-v2')), custom: JSON.parse(localStorage.getItem('episode-picker-custom-v1')) }));
async function seed(page, state, custom) {
  await page.goto(BASE);
  await page.evaluate(([s, c]) => { localStorage.clear(); localStorage.setItem('episode-picker-v2', JSON.stringify(s)); if (c) localStorage.setItem('episode-picker-custom-v1', JSON.stringify(c)); }, [state, custom]);
}
async function open(page, hash) { await page.goto(BASE + hash); await page.reload(); }
async function clearAll(page) { await page.evaluate(() => localStorage.clear()); }

async function run(name, launcher, opts) {
  console.log(`== ${name}`);
  const browser = await launcher.launch(opts);
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const errors = []; let noise = 0;
  page.on('pageerror', e => { if (/access control checks/.test(e.message)) noise++; else errors.push(e.message); });
  page.on('dialog', d => d.accept());
  await stubTVmaze(page);

  // home link
  await seed(page, SEED_STATE, SEED_CUSTOM);
  await page.goto(BASE + '#/'); await page.reload();
  await page.click('a[href="#/backup"]');
  await page.waitForSelector('#copyBtn:not([disabled])');
  ok(await page.textContent('.bar h1') === 'Backup & syncYour watched marks, saved and shared', 'backup screen title');
  ok((await page.textContent('.card.backup .pool')).includes('13 watched across 5 shows · 1 added show'), 'device tally: ' + await page.textContent('.card.backup .pool'));

  // ---- file round trip ----
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]);
  ok(/^episode-picker-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), 'file name ' + dl.suggestedFilename());
  const file = path.join(S, 'files', `${name}-backup.json`);
  await dl.saveAs(file);
  const fileObj = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(fileObj.app === 'episode-picker' && fileObj.version === 1 && !isNaN(Date.parse(fileObj.exported)), 'file envelope');
  ok(fileObj.custom['tvm-999'].episodes.length === 3, 'file keeps custom episode lists');
  const before = await store(page);
  await clearAll(page); await open(page, '#/backup');
  await page.setInputFiles('#importFile', file);
  await page.waitForSelector('#mergeBtn');
  const sum = await page.textContent('.inc-list');
  ok(sum.includes("Bob's Burgers4 watched") && sum.includes('Buffy3 watched') && sum.includes('1 added show: Fake Show'), 'file summary: ' + sum.replace(/\s+/g, ' '));
  ok((await store(page)).state === null, 'nothing applied before choosing');
  await page.click('#replaceBtn');
  await page.waitForFunction(() => location.hash === '#/');
  const after = await store(page);
  ok(JSON.stringify(after.state) === JSON.stringify(fileObj.state), 'file round trip: state identical to the file');
  for (const [sl, s] of Object.entries(SEED_STATE.shows)) ok(JSON.stringify([...after.state.shows[sl].watched].sort()) === JSON.stringify([...s.watched].sort()) && after.state.shows[sl].skipWatched === s.skipWatched, 'file round trip: marks match seed for ' + sl);
  ok(after.state.pickFrom === 'buffy' && after.state.orders['buffy-angel'].filter === 'xo', 'file round trip: pickFrom + orders');
  ok(JSON.stringify(after.custom) === JSON.stringify(before.custom), 'file round trip: custom identical');
  ok((await page.textContent('#toast')).includes('Replaced'), 'replace toast');

  // ---- link round trip ----
  await open(page, '#/backup');
  await page.waitForSelector('#copyBtn:not([disabled])');
  const link = await page.getAttribute('#copyBtn', 'data-link');
  ok(link.startsWith(ORIGIN + '/#/import/1'), 'link shape ' + link.slice(0, 50));
  ok(await page.locator('#qr svg').count() === 1, 'QR shown');
  console.log(`  seed link: ${link.length} chars`);
  await clearAll(page);
  await page.goto(link);
  await page.waitForSelector('#mergeBtn');
  ok(!page.url().includes('/import/'), 'code removed from address bar');
  await page.reload(); await page.waitForSelector('#exportBtn');
  ok((await store(page)).state === null, 'reload after opening a link shows the backup screen and applies nothing');
  await page.goto('about:blank'); await page.goto(link);
  await page.waitForSelector('#mergeBtn');
  ok((await page.textContent('.inc-list')).includes('Ghibli2 watched') || (await page.textContent('.inc-list')).includes('Studio Ghibli2 watched'), 'link summary has films');
  await page.click('#replaceBtn');
  await page.waitForFunction(() => location.hash === '#/');
  const viaLink = await store(page);
  before.state = SEED_STATE;
  { const a = JSON.stringify(canon({ ...viaLink.state, migratedV1: undefined })), b = JSON.stringify(canon({ ...before.state, migratedV1: undefined })); ok(a === b, 'link round trip: same marks and settings\n' + a + '\n' + b); }

  const lc = viaLink.custom['tvm-999'];
  ok(lc && lc.tvmaze === 999 && lc.name === 'Fake Show' && lc.color === '#3d4f9e' && lc.episodes.length === 3, 'link round trip: added show refetched with its colour ' + JSON.stringify(viaLink.custom).slice(0, 300));

  // ---- merge ----
  await seed(page, { shows: { buffy: { watched: ['1x1', '1x2'], seasons: [1], skipWatched: true } }, pickFrom: 'all' }, {});
  const incoming = { app: 'episode-picker', version: 1, exported: new Date().toISOString(),
    state: { shows: { buffy: { watched: ['1x2', '1x3'], seasons: null, skipWatched: false }, angel: { watched: ['1x1'], seasons: [2], skipWatched: true } }, pickFrom: 'angel' }, custom: {} };
  fs.writeFileSync(path.join(S, 'files', 'merge.json'), JSON.stringify(incoming));
  await open(page, '#/backup');
  await page.setInputFiles('#importFile', path.join(S, 'files', 'merge.json'));
  await page.waitForSelector('#mergeBtn');
  ok((await page.textContent('.choice')).includes('Adds 2 watched marks'), 'merge preview count: ' + (await page.textContent('.choice')).replace(/\s+/g, ' '));
  await page.click('#mergeBtn');
  await page.waitForFunction(() => location.hash === '#/');
  const m = (await store(page)).state;
  ok(JSON.stringify(m.shows.buffy.watched) === '["1x1","1x2","1x3"]', 'merge: union of marks ' + JSON.stringify(m.shows.buffy.watched));
  ok(m.shows.buffy.skipWatched === true && JSON.stringify(m.shows.buffy.seasons) === '[1]', 'merge: keeps local settings');
  ok(m.shows.angel && m.shows.angel.watched[0] === '1x1' && m.shows.angel.skipWatched === true, 'merge: new show comes whole');
  ok(m.pickFrom === 'all', 'merge: keeps local pickFrom');
  ok((await page.textContent('#toast')).includes('2 new watched marks'), 'merge toast');
  // merging the same thing again adds nothing
  await open(page, '#/backup');
  await page.setInputFiles('#importFile', path.join(S, 'files', 'merge.json'));
  await page.waitForSelector('#mergeBtn');
  ok((await page.textContent('.choice')).includes('Adds nothing new'), 'merge again: nothing new');
  await page.click('#cancelBtn');
  await page.waitForSelector('#exportBtn');
  ok(true, 'cancel returns to backup screen');

  // ---- bad input ----
  const snapshotBefore = JSON.stringify(await store(page));
  const bads = {
    'notjson.json': 'this is { not json',
    'other.json': JSON.stringify({ hello: 'world' }),
    'newer.json': JSON.stringify({ ...incoming, version: 99 }),
    'badkeys.json': JSON.stringify({ ...incoming, state: { shows: { buffy: { watched: ['<script>'] } } } }),
    'badcustom.json': JSON.stringify({ ...incoming, custom: { x: { name: 'X' } } }),
  };
  for (const [f, body] of Object.entries(bads)) {
    fs.writeFileSync(path.join(S, 'files', f), body);
    await open(page, '#/backup');
    await page.setInputFiles('#importFile', path.join(S, 'files', f));
    await page.waitForSelector('#toast:not([hidden])');
    const t = await page.textContent('#toast');
    ok(f === 'newer.json' ? t.includes('newer version') : t.includes('isn’t an Episode Picker backup'), `reject ${f}: ${t}`);
    ok(await page.locator('#mergeBtn').count() === 0, `no confirm for ${f}`);
  }
  for (const code of ['1abc!!', '1AAAA', 'zzz', '1' + link.split('/import/1')[1].slice(0, 30)]) {
    await page.goto('about:blank'); await page.goto(BASE + '#/import/' + code);
    await page.waitForSelector('text=That link didn’t work');
    ok(true, `damaged link ${code.slice(0, 12)} rejected`);
  }
  ok(JSON.stringify(await store(page)) === snapshotBefore, 'bad input changed nothing');

  // ---- TVmaze down: link with an added show is not half-applied ----
  await page.goto('about:blank'); await page.goto(link);
  await page.evaluate(() => sessionStorage.setItem('tv-down', '1'));
  await page.waitForSelector('#mergeBtn');
  await page.click('#mergeBtn');
  await page.waitForSelector('text=Nothing was changed');
  ok(JSON.stringify(await store(page)) === snapshotBefore, 'TVmaze down: nothing changed');
  await page.evaluate(() => sessionStorage.removeItem('tv-down'));

  // ---- heavy use: every built-in episode watched + 6 added shows ----
  const heavy = await page.evaluate(async () => {
    const idx = await (await fetch('shows/index.json')).json();
    const shows = {}; let total = 0;
    for (const s of idx) {
      const d = await (await fetch(`shows/${s.slug}.json`)).json();
      shows[s.slug] = { watched: d.episodes.map(e => e.id || `${e.s}x${e.e}`), seasons: null, skipWatched: true, holiday: s.slug === 'simpsons' ? 'christmas' : null };
      total += d.episodes.length;
    }
    const custom = {};
    for (let i = 0; i < 6; i++) {
      const id = 10000 + i;
      custom[`tvm-${id}`] = { slug: `tvm-${id}`, name: `Long Running Show Number ${i}`, tvmaze: id, color: '#2f6f8f', episodes: [] };
      shows[`tvm-${id}`] = { watched: Array.from({ length: 200 }, (_, k) => `${Math.floor(k / 20) + 1}x${k % 20 + 1}`), seasons: null, skipWatched: false };
      total += 200;
    }
    const all = { app: 'episode-picker', version: 1, exported: new Date().toISOString(), state: { shows, pickFrom: 'all' }, custom };
    const half = JSON.parse(JSON.stringify(all));
    for (const s of Object.values(half.state.shows)) s.watched = s.watched.filter(() => Math.random() < 0.5);
    const out = {};
    const lists = {};
    for (const s of idx) lists[s.slug] = (await (await fetch(`shows/${s.slug}.json`)).json()).episodes.map(e => e.id).filter(Boolean);
    const listFor = async slug => lists[slug] || [];
    for (const [k, b] of [['all', all], ['randomHalf', half]]) {
      const code = await EPBackup.toCode(b, listFor);
      const back = await EPBackup.fromCode(code, listFor);
      const same = Object.entries(b.state.shows).every(([sl, s]) => JSON.stringify([...s.watched].sort()) === JSON.stringify([...back.state.shows[sl].watched].sort()));
      const q = QR.encode(location.origin + location.pathname + '#/import/' + code);
      out[k] = { total, marks: Object.values(b.state.shows).reduce((a, s) => a + s.watched.length, 0), jsonChars: JSON.stringify(b).length, codeChars: code.length, linkChars: (location.origin + '/episode-picker/#/import/').length + code.length, qrVersion: q && q.version, qrEcl: q && q.ecl, same };
    }
    return out;
  });
  console.log('  heavy:', JSON.stringify(heavy));
  ok(heavy.all.same && heavy.randomHalf.same, 'heavy states survive the code round trip');
  console.log('HEAVY', JSON.stringify(heavy)); ok(heavy.all.linkChars < 1500 && heavy.randomHalf.linkChars < 2000 && heavy.randomHalf.qrVersion <= 32, 'heavy links: all-watched < 1500 chars (Halloweenies film ids are unpacked), random worst case < 2000 and QR fits');

  // ---- phone width ----
  const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: name === 'chromium', hasTouch: true, deviceScaleFactor: 2 });
  const pp = await phone.newPage();
  pp.on('pageerror', e => { if (/access control checks/.test(e.message)) noise++; else errors.push(e.message); });
  await stubTVmaze(pp);
  await seed(pp, SEED_STATE, SEED_CUSTOM);
  await pp.goto(BASE + '#/backup'); await pp.reload();
  await pp.waitForSelector('#copyBtn:not([disabled])');
  const over = () => pp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(await over() <= 0, 'phone: backup screen fits');
  await pp.screenshot({ path: path.join(S, 'shots', `${name}-phone-backup.png`), fullPage: true });
  await pp.setInputFiles('#importFile', path.join(S, 'files', 'merge.json'));
  await pp.waitForSelector('#mergeBtn');
  ok(await over() <= 0, 'phone: confirm screen fits');
  await pp.screenshot({ path: path.join(S, 'shots', `${name}-phone-confirm.png`), fullPage: true });
  await pp.goto(BASE + '#/'); await pp.reload();
  await pp.locator('a[href="#/backup"]').scrollIntoViewIfNeeded();
  await pp.screenshot({ path: path.join(S, 'shots', `${name}-phone-home.png`) });

  ok(!errors.length, 'no page errors: ' + errors.join(' | '));
  if (noise) console.log(`  (${noise} fetches cancelled by test navigation, WebKit reports these as errors)`);
  await browser.close();
}

(async () => {
  await run('chromium', pw.chromium, { args: ['--mute-audio'] });
  await run('webkit', pw.webkit, {});
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
