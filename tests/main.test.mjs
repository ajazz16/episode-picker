import { chromium, webkit } from 'playwright';
const centerOn = async (pg, loc) => { for (let i = 0; i < 8; i++) { await loc.evaluate(el => el.scrollIntoView({ block: 'center' })); await pg.waitForTimeout(60); } };
// Shared settings: BASE = site to test (no trailing slash), OUT = folder for screenshots and temp files.
const BASE = (process.env.BASE || 'http://127.0.0.1:8417') + '/';
const NOSW = BASE + (BASE.includes('?') ? '&' : '?') + 'nosw';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const landed = p => p.waitForFunction(() => document.querySelector('[data-ticket]')?.classList.contains('landed') && !document.querySelector('.pick-btn').disabled, null, { timeout: 8000 });

// node tests/main.test.mjs [chromium|webkit]: one engine, or both
for (const bt of [chromium, webkit].filter(t => !process.argv[2] || t.name() === process.argv[2])) {
  console.log('--', bt.name());
  const b = await bt.launch({ args: bt === chromium ? ['--mute-audio'] : [] });
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  p.on('dialog', d => d.accept());
  const bad = []; p.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });

  // v1 migration: old Bob's-only watched marks by overall number
  await p.goto(NOSW); await p.waitForSelector('.order-card [data-next] b');
  await p.evaluate(() => { localStorage.clear(); localStorage.setItem('bobs-burgers-guide-v1', JSON.stringify({ watched: [1, 2, 300], seasons: [], skipWatched: false })); });
  await p.goto(NOSW); await p.waitForSelector('.show-card');

  // home
  ok(await p.locator('.show-card').count() === 6, 'home shows 6 built-in shows');
  ok((await p.textContent('#barTitle')) === 'Episode Picker' && (await p.textContent('#barSub')).includes('1391'), 'top bar title and 1391 episodes');
  ok(await p.locator('#showChips [role=radio]').count() === 7, 'pick-from options: All shows + 6 shows');
  ok(await p.getAttribute('#showChips [data-slug=all]', 'aria-checked') === 'true', 'All shows is the default');
  ok((await p.textContent('.show-card >> nth=0')).includes('3 watched'), 'old watched marks migrated (3)');
  const seen = new Set();
  for (let i = 0; i < 8; i++) { await p.click('#surpriseBtn'); await landed(p); seen.add(await p.textContent('[data-show]')); }
  ok(seen.size >= 1 && [...seen].every(s => /Bob's Burgers|Buffy|Angel|Simpsons|Ghibli|Halloweenies/.test(s)), 'all-shows picks land on a show: ' + [...seen].join(', '));
  await p.click('#showChips [data-slug=buffy]');
  let allBuffy = true;
  for (let i = 0; i < 6; i++) { await p.click('#surpriseBtn'); await landed(p); if ((await p.textContent('[data-show]')) !== 'Buffy the Vampire Slayer') allBuffy = false; }
  ok(allBuffy, 'Buffy-only picks are all Buffy');
  await p.reload(); await p.waitForSelector('.show-card');
  ok(await p.getAttribute('#showChips [data-slug=buffy]', 'aria-checked') === 'true', 'pick-from choice persists');
  await p.click('#showChips [data-slug=bobs-burgers]');
  await p.click('#surpriseBtn'); await landed(p);
  ok((await p.textContent('[data-show]')) === "Bob's Burgers", 'Bob-only pick is Bob');
  ok(await p.locator('[data-ticket] a[href*="tvmaze.com/episodes/"]').count() === 1, 'pick credits its TVmaze episode page');
  await p.click('#showChips [data-slug=all]');

  // Bob's page
  await p.click('.show-card >> nth=0'); await p.waitForSelector('.row');
  ok(await p.locator('.row').count() === 313, "Bob's: 313 episodes");
  ok(await p.locator('.row.watched').count() === 3, "Bob's: migrated watched rows shown");
  await p.click('#seasonChips [data-all]'); // None
  ok(await p.isDisabled('#pickBtn'), 'no seasons disables picker');
  await p.click('#seasonChips [data-s="2"]');
  ok((await p.textContent('#pool')).startsWith('9 '), 'season 2 only: 9 in pot');
  let s2 = true;
  for (let i = 0; i < 5; i++) { await p.click('#pickBtn'); await landed(p); if (!(await p.textContent('[data-code]')).startsWith('Season 2 ')) s2 = false; }
  ok(s2, 'season 2 picks stay in season 2');
  await p.click('#watchBtn'); await p.check('#skipWatched');
  ok((await p.textContent('#pool')).startsWith('8 '), 'skip watched: 8 in pot');
  const s = async q => { await p.fill('#search', q); await p.waitForTimeout(200); return p.locator('.row').count(); };
  ok(await s('S05E16') === 1 && (await p.textContent('.row .t')).includes('Runway'), 'S05E16 finds The Runway Club');
  ok(await s('5x16') === 1, '5x16 works');
  ok(await s('season 8') === 21, 'season 8 has 21');
  ok(await s('runaway club') === 1, 'TVmaze spelling still found');
  ok(await s('bleakening') === 2, 'both Bleakening parts');
  ok(await s('#300') === 1, '#300');
  ok(await s('wendy molyneux') > 10, 'writer search');
  ok(await s('zzzqq') === 0 && (await p.textContent('#list')).includes('No episodes'), 'no-match message');
  await s('');
  await centerOn(p, p.locator('#csvBtn'));
  const dl = p.waitForEvent('download'); await p.click('#csvBtn'); const d = await dl;
  ok(d.suggestedFilename() === 'bobs-burgers-episodes.csv', 'CSV download');
  await p.click('#backBtn'); await p.waitForSelector('.show-card');
  ok(true, 'back button returns home');

  // Buffy page
  await p.goto(NOSW + '#/show/buffy'); await p.waitForFunction(t => document.querySelector('#barTitle').textContent === t && document.querySelector('.row'), 'Buffy the Vampire Slayer');
  ok(await p.locator('.row').count() === 144, 'Buffy: 144 episodes');
  ok(await p.locator('#seasonChips [data-s]').count() === 7, 'Buffy: 7 seasons');
  ok(await s('earshot') === 1 && (await p.textContent('.row .d')).includes('Sep 21, 1999'), 'Earshot aired Sep 21, 1999');
  ok(await s('teleplay') === 4, 'story/teleplay credits searchable (4)');
  ok(await s('once more feeling') === 1, 'Once More, with Feeling');
  await s('');
  await p.click('.row >> nth=106');
  ok((await p.textContent('[data-title]')) === 'Once More, with Feeling', 'tapping a row shows it on the card');

  // Angel + crossovers + watch order
  await p.goto(NOSW + '#/show/angel'); await p.waitForFunction(t => document.querySelector('#barTitle').textContent === t && document.querySelector('.row'), 'Angel');
  ok(await p.locator('.row').count() === 110, 'Angel: 110 episodes');
  ok(await p.locator('.order-link').count() === 1, 'Angel page links to the watch order');
  ok(await s('crossover') === 11 && await s('guest') === 9, 'Angel: 11 crossover rows, 9 guest rows');
  ok(await s('lonely hearts') === 1, 'TVmaze spelling Lonely Hearts found');
  await s('');
  await p.goto(NOSW + '#/show/buffy/4x8'); await p.waitForSelector('.row.current');
  ok((await p.textContent('[data-title]')) === 'Pangs' && (await p.textContent('.xo-note')).includes('part 2 of 3'), 'deep link opens Pangs with its crossover note');
  await p.waitForFunction(() => document.querySelector('.xo-note a')?.textContent.includes(':'));
  ok((await p.textContent('.xo-note a >> nth=1')).includes('I Will Remember You'), 'crossover links carry episode titles');
  await p.evaluate(() => document.querySelectorAll('.xo-note a')[1].scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(400);
  const hitOk = await p.evaluate(() => { const a = document.querySelectorAll('.xo-note a')[1], r = a.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === a; });
  ok(hitOk, 'crossover link is on top where a tap lands');
  { const bx = await p.locator('.xo-note a >> nth=1').boundingBox(); await p.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2); }
  await p.waitForFunction(() => document.querySelector('#barTitle').textContent === 'Angel');
  await p.waitForSelector('.row.current');
  ok((await p.textContent('[data-title]')) === 'I Will Remember You', 'crossover link jumps to the Angel episode');
  await p.goto(NOSW); await p.waitForSelector('.order-card [data-next] b');
  ok((await p.textContent('.order-card [data-next]')).includes('Welcome to the Hellmouth'), 'home watch-order card shows next up');
  await p.click('.order-card'); await p.waitForSelector('#orderList .row');
  ok(await p.locator('#orderList .row').count() === 254, 'watch order has 254 episodes');
  const eras = await p.$$eval('#orderList h3', h => h.map(x => x.textContent).join(' | '));
  ok(eras === 'Buffy S1 | Buffy S2 | Buffy S3 | Buffy S4 · Angel S1 | Buffy S5 · Angel S2 | Buffy S6 · Angel S3 | Buffy S7 · Angel S4 | Angel S5', 'section headings: ' + eras);
  const ids = await p.$$eval('#orderList .row', r => r.map(x => x.dataset.id));
  const at = id => ids.indexOf(id);
  const groups = [['buffy:4x1','angel:1x1'],['buffy:4x3','angel:1x3'],['angel:1x7','buffy:4x8','angel:1x8'],['buffy:4x15','buffy:4x16','angel:1x18','angel:1x19','buffy:4x20'],['buffy:5x7','angel:2x7'],['buffy:5x22','angel:2x22','angel:3x1'],['angel:4x15','buffy:7x18'],['angel:4x22','buffy:7x21','buffy:7x22']];
  ok(groups.every(g => g.every((id, i) => i === 0 || at(g[i - 1]) < at(id))), 'all 8 crossovers in watching order');
  ok(at('buffy:3x17') < at('buffy:3x18') && at('buffy:3x18') < at('buffy:3x19') && at('buffy:3x22') < at('angel:1x1'), 'Earshot stays in place; Buffy S1-3 before Angel');
  const inOwnOrder = sl => { const l = ids.filter(i => i.startsWith(sl + ':')).map(i => i.split(':')[1].split('x').map(Number)); return l.every((x, i) => i === 0 || x[0] > l[i-1][0] || (x[0] === l[i-1][0] && x[1] > l[i-1][1])); };
  ok(inOwnOrder('buffy') && inOwnOrder('angel'), 'each show in its own episode order');
  await p.click('#doneBtn');
  ok((await p.textContent('[data-title]')) === 'The Harvest' && (await p.textContent('#orderProgress')).startsWith('1 of 254'), 'Mark watched moves to next up');
  await p.click('[data-f=xo]');
  ok(await p.locator('#orderList .row').count() === 32, 'crossovers-and-guests filter: 32 rows');
  await p.click('[data-f=all]');
  await centerOn(p, p.locator('#orderList .row[data-id="angel:5x1"] .check')); await p.click('#orderList .row[data-id="angel:5x1"] .check');
  await p.goto(NOSW + '#/show/angel'); await p.waitForFunction(t => document.querySelector('#barTitle').textContent === t && document.querySelector('.row'), 'Angel');
  ok(await p.locator('.row.watched').count() === 1, 'watched marks shared between watch order and show page');
  await p.goto(NOSW + '#/show/bobs-burgers'); await p.waitForFunction(t => document.querySelector('#barTitle').textContent === t && document.querySelector('.row'), 'Bob\'s Burgers');
  ok(await p.locator('.order-link').count() === 0, "no watch-order link on Bob's Burgers");

  // add a show from TVmaze, then remove it
  await p.goto(NOSW + '#/add');
  await p.fill('#showSearch', 'parks and recreation'); await p.waitForSelector('.result', { timeout: 15000 });
  ok((await p.textContent('.result .name')) === 'Parks and Recreation', 'TVmaze search finds the show');
  await p.click('.result button.go >> nth=0'); await p.waitForSelector('.row', { timeout: 20000 });
  ok((await p.textContent('#barTitle')) === 'Parks and Recreation' && await p.locator('.row').count() > 100, 'added show opens with its episodes');
  ok(await p.locator('#refreshBtn').count() === 1, 'added show has Check for new episodes');
  await p.click('#refreshBtn'); await p.waitForFunction(() => /up to date|new episode/.test(document.querySelector('#toast').textContent), null, { timeout: 15000 });
  ok(/up to date|new episode/.test(await p.textContent('#toast')), 'refresh: ' + await p.textContent('#toast'));
  await p.goto(NOSW); await p.waitForSelector('.show-card');
  ok(await p.locator('.show-card').count() === 7 && (await p.textContent('.show-card >> nth=6')).includes('This device'), 'added show on home, tagged This device');
  ok(await p.locator('#showChips [role=radio]').count() === 8, 'added show joins Pick from');
  await p.goto(NOSW + '#/add'); await p.fill('#showSearch', 'buffy the vampire slayer'); await p.waitForSelector('.result', { timeout: 15000 });
  ok((await p.textContent('.result >> nth=0')).includes('Open'), 'built-in show shows Open instead of Add');
  await p.goto(NOSW + '#/show/tvm-174'); await p.waitForSelector('#removeBtn');
  await p.click('#removeBtn'); await p.waitForSelector('.show-card');
  ok(await p.locator('.show-card').count() === 6, 'remove show');
  await p.goto(NOSW + '#/show/nope'); await p.waitForFunction(() => document.querySelector('#barTitle')?.textContent === 'Show not found');
  ok((await p.textContent('.status')).includes('isn’t here'), 'unknown show message');

  // phone layout
  await p.setViewportSize({ width: 375, height: 812 });
  for (const h of ['', '#/show/bobs-burgers', '#/show/buffy', '#/add', '#/order/buffy-angel', '#/show/angel/1x8']) {
    await p.goto(NOSW + h); await p.waitForFunction(() => !document.querySelector('#view > .status') && !/Loading/.test(document.querySelector('#view').textContent)); await p.waitForTimeout(800);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth);
    ok(sw <= 375, `phone width ${h || 'home'} (${sw})`);
  }
  const unexpected = bad.filter(u => !u.includes('shows/nope.json'));
  ok(unexpected.length === 0, 'no failed requests except the deliberate unknown show ' + unexpected.join(' ; '));
  ok(errs.filter(e => !e.includes('404') && !e.includes('nope.json')).length === 0 && errs.length === bad.length, 'no console errors ' + errs.join(' ; '));

  // offline via service worker (Chromium: Playwright's WebKit doesn't run service workers offline reliably)
  if (bt === chromium) {
    const c2 = await b.newContext();
    const q = await c2.newPage();
    await q.goto(BASE); await q.waitForSelector('.show-card');
    await q.evaluate(() => navigator.serviceWorker.ready);
    await q.reload(); await q.waitForSelector('.show-card');
    await q.waitForTimeout(1500);
    await c2.setOffline(true);
    await q.goto(BASE + '#/show/buffy'); await q.reload(); await q.waitForSelector('.row', { timeout: 8000 }).catch(() => {});
    ok(await q.locator('.row').count() === 144, 'works offline (Buffy page loads with no network)');
    await c2.close();
  }
  await b.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
