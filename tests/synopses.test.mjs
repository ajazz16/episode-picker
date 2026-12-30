// Synopsis tests: node test.mjs (BASE env, default http://127.0.0.1:8417)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
// the current offline cache name, so this never goes stale when sw.js bumps it
const CACHE = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/const CACHE = '([^']+)'/)[1];
const BASE = process.env.BASE || 'http://127.0.0.1:8417';
const SHOTS = process.env.SHOTS || '';
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) passes++; else { fails++; console.log('  FAIL', m); } };

async function ticketState(page) {
  return page.evaluate(() => {
    const t = document.querySelector('[data-ticket]'), box = t.querySelector('[data-about]'), b = box.querySelector('.about-btn'), p = box.querySelector('.synopsis');
    return { title: t.querySelector('[data-title]').textContent, aboutHidden: box.hidden, expanded: b.getAttribute('aria-expanded'), panelHidden: p.hidden,
      controls: b.getAttribute('aria-controls'), tag: b.tagName, text: p.querySelector('[data-syn]').textContent,
      credit: [...p.querySelectorAll('.credit a')].map(a => a.href), links: [...t.querySelectorAll('[data-links] a')].map(a => a.textContent) };
  });
}

async function run(type, name) {
  console.log(`== ${name}`);
  const browser = await type.launch(type === chromium ? { args: ['--mute-audio'] } : {});
  // ---------- desktop, ?nosw ----------
  let ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  let page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));

  // show page: Bob's Burgers pick
  await page.goto(`${BASE}/?nosw#/show/bobs-burgers`);
  await page.waitForSelector('#pickBtn');
  await page.click('#pickBtn');
  // during the spin the about box must be hidden
  await page.waitForTimeout(80);
  const mid = await ticketState(page);
  ok(mid.aboutHidden, `${name}: about hidden during spin`);
  await page.waitForFunction(() => !document.querySelector('[data-ticket]').classList.contains('spinning'));
  let s = await ticketState(page);
  ok(!s.aboutHidden && s.expanded === 'false' && s.panelHidden, `${name}: lands collapsed ${JSON.stringify(s).slice(0, 120)}`);
  ok(s.tag === 'BUTTON' && s.controls === 'synopsis', `${name}: real button with aria-controls`);
  ok(!s.links.includes("What's it about?"), `${name}: old link-out gone when synopsis exists`);
  ok(/^https:\/\/www\.tvmaze\.com\/episodes\/\d+$/.test(s.credit[0]) && /creativecommons/.test(s.credit[1]), `${name}: TVmaze credit ${s.credit}`);
  // keyboard: focus and press Enter, then Space
  await page.focus('.about-btn'); await page.keyboard.press('Enter');
  s = await ticketState(page);
  ok(s.expanded === 'true' && !s.panelHidden && s.text.length > 20, `${name}: Enter expands`);
  ok(await page.isVisible('#synopsis'), `${name}: synopsis visible`);
  await page.keyboard.press('Space');
  s = await ticketState(page);
  ok(s.expanded === 'false' && s.panelHidden, `${name}: Space collapses`);
  // accessible name/role
  const snap = await page.locator('.about-btn').ariaSnapshot();
  ok(/button "What’s it about\?"/.test(snap), `${name}: aria snapshot ${snap}`);
  // open, then pick again: must land collapsed
  await page.click('.about-btn');
  await page.click('#pickBtn');
  await page.waitForFunction(() => !document.querySelector('[data-ticket]').classList.contains('spinning'));
  s = await ticketState(page);
  ok(s.expanded === 'false' && s.panelHidden, `${name}: new pick resets to collapsed`);

  // tapping a row in the list also collapses
  await page.click('.about-btn');
  await page.click('.row[data-k="1x1"] .t');
  s = await ticketState(page);
  ok(s.title === 'Human Flesh' && s.expanded === 'false' && s.panelHidden && s.text.length > 20, `${name}: row pick collapsed (${s.title})`);

  // watched marks still work
  await page.click('.row[data-k="1x2"] .check');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('episode-picker-v2')).shows['bobs-burgers'].watched.includes('1x2')), `${name}: watched mark saved`);
  ok(await page.getAttribute('.row[data-k="1x2"] .check', 'aria-pressed') === 'true', `${name}: watched mark shown`);
  // search still works
  await page.fill('#search', 'S5E16');
  await page.waitForTimeout(250);
  const rows = await page.$$eval('#list .row', r => r.map(x => x.dataset.k));
  ok(rows.length === 1 && rows[0] === '5x16', `${name}: search S5E16 -> ${rows}`);
  await page.fill('#search', 'Human Flesh'); await page.waitForTimeout(250);
  ok((await page.$$eval('#list .row', r => r.map(x => x.dataset.k))).includes('1x1'), `${name}: title search`);

  // Simpsons Disney+ episode: Wikipedia credit
  await page.goto(`${BASE}/?nosw#/show/simpsons/36x22`);
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'Yellow Planet');
  s = await ticketState(page);
  ok(!s.aboutHidden && s.credit[0] === 'https://en.wikipedia.org/wiki/The_Simpsons_season_36', `${name}: Disney+ wiki credit ${s.credit[0]}`);
  await page.click('.about-btn');
  ok((await page.textContent('#synopsis .credit')).includes('Wikipedia'), `${name}: credit says Wikipedia`);

  // Ghibli film
  await page.goto(`${BASE}/?nosw#/show/ghibli/totoro`);
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'My Neighbor Totoro');
  s = await ticketState(page);
  ok(!s.aboutHidden && s.credit[0] === 'https://en.wikipedia.org/wiki/My_Neighbor_Totoro' && s.text.includes('Satsuki'), `${name}: Ghibli synopsis + credit`);
  ok(!s.links.includes("What's it about?"), `${name}: Ghibli no link-out`);

  // home "All shows" pick
  await page.goto(`${BASE}/?nosw#/`);
  await page.waitForSelector('#surpriseBtn');
  s = await ticketState(page);
  ok(s.aboutHidden, `${name}: home idle ticket has no about`);
  for (let i = 0; i < 3; i++) {
    await page.click('#surpriseBtn');
    await page.waitForFunction(() => !document.querySelector('#surpriseBtn').disabled);
    s = await ticketState(page);
    if ((await page.textContent('[data-show]')) === 'Halloweenies') { // sheet-backed films have no bundled synopsis: a link out instead
      ok(s.aboutHidden && await page.locator('[data-links] a', { hasText: "What's it about?" }).count() === 1, `${name}: home pick ${i} is a Halloweenies film with a link out (${s.title})`);
      continue;
    }
    ok(!s.aboutHidden && s.expanded === 'false' && s.panelHidden && s.credit.length === 2, `${name}: home pick ${i} collapsed with credit (${s.title})`);
    await page.click('.about-btn');
    ok(await page.isVisible('#synopsis'), `${name}: home pick ${i} reveals`);
  }

  // Buffy + Angel watch order card
  await page.goto(`${BASE}/?nosw#/order/buffy-angel`);
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent.length > 0);
  s = await ticketState(page);
  ok(s.title === 'Welcome to the Hellmouth' && !s.aboutHidden && s.panelHidden, `${name}: order next up has about (${s.title})`);
  await page.click('.about-btn');
  ok((await ticketState(page)).text.includes('slayer'), `${name}: order reveal`);
  await page.click('#doneBtn');
  s = await ticketState(page);
  ok(s.title === 'The Harvest' && s.expanded === 'false' && s.panelHidden, `${name}: Mark watched -> next collapsed (${s.title})`);
  // select an Angel row
  await page.click('.row[data-id="angel:1x1"] .t');
  s = await ticketState(page);
  ok(s.title === 'City Of' || s.title.startsWith('City'), `${name}: angel row selected (${s.title})`);
  ok(!s.aboutHidden && /tvmaze\.com\/episodes/.test(s.credit[0]), `${name}: angel credit`);
  ok(errors.length === 0, `${name}: no page errors ${errors}`);
  if (SHOTS && type === chromium) {
    await page.click('.about-btn');
    await page.locator('[data-ticket]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/order-desktop.png` });
  }
  await ctx.close();

  // ---------- phone width ----------
  ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: type === chromium, hasTouch: true });
  page = await ctx.newPage();
  await page.goto(`${BASE}/?nosw#/show/simpsons/5x16`);
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent.length > 0);
  await page.tap('.about-btn');
  s = await ticketState(page);
  ok(s.expanded === 'true' && !s.panelHidden, `${name}: phone tap reveals`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(over <= 0, `${name}: phone no horizontal overflow (${over})`);
  const box = await page.locator('#synopsis').boundingBox();
  ok(box && box.x >= 0 && box.x + box.width <= 375, `${name}: phone synopsis fits ${JSON.stringify(box)}`);
  const btnBox = await page.locator('.about-btn').boundingBox();
  ok(btnBox.height >= 36, `${name}: tap target height ${btnBox.height}`);
  if (SHOTS && type === chromium) {
    await page.locator('[data-ticket]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/phone-simpsons.png` });
    await page.goto(`${BASE}/?nosw#/show/ghibli/spirited-away`);
    await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'Spirited Away');
    await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/phone-ghibli-collapsed.png` });
    await page.tap('.about-btn');
    await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/phone-ghibli-open.png` });
  }
  await ctx.close();

  // ---------- custom show from TVmaze (stubbed) ----------
  ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  page = await ctx.newPage();
  await page.route('https://api.tvmaze.com/**', r => {
    const u = r.request().url();
    if (u.includes('/search/')) return r.fulfill({ json: [{ show: { id: 77, name: 'Test Show', premiered: '2001-01-01', ended: '2002-01-01', network: { name: 'Net' } } }] });
    if (u.includes('/episodes')) return r.fulfill({ json: [
      { id: 9001, season: 1, number: 1, type: 'regular', name: 'Pilot', airdate: '2001-01-01', runtime: 30, summary: '<p>A <b>test</b> &amp; trial begins.</p>' },
      { id: 9002, season: 1, number: 2, type: 'regular', name: 'Second', airdate: '2001-01-08', runtime: 30, summary: null } ] });
    return r.fulfill({ json: { id: 77, name: 'Test Show', premiered: '2001-01-01', ended: '2002-01-01', network: { name: 'Net' } } });
  });
  await page.goto(`${BASE}/?nosw#/add`);
  await page.fill('#showSearch', 'Test Show');
  await page.waitForSelector('button.go[data-id="77"]');
  const target = page.locator('button.go[data-id="77"]');
  if (await target.count()) {
    await target.click();
    await page.waitForFunction(() => /show\/tvm-77/.test(location.hash), null, { timeout: 5000 }).catch(() => {});
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('episode-picker-custom-v1') || '{}')['tvm-77']);
    ok(saved && saved.episodes[0].synopsis === 'A test & trial begins.' && saved.episodes[0].synopsisSource === 'tvmaze', `${name}: custom show saves plain summary ${saved && JSON.stringify(saved.episodes[0])}`);
    ok(saved && !('synopsis' in saved.episodes[1]), `${name}: blank summary left out`);
    await page.goto(`${BASE}/?nosw#/show/tvm-77/1x1`);
    await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'Pilot');
    s = await ticketState(page);
    ok(!s.aboutHidden && s.credit[0] === 'https://www.tvmaze.com/episodes/9001', `${name}: custom show about + credit`);
    await page.goto(`${BASE}/?nosw#/show/tvm-77/1x2`);
    await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'Second');
    s = await ticketState(page);
    ok(s.aboutHidden && s.links.includes("What's it about?"), `${name}: no summary -> link-out fallback`);
  } else ok(false, `${name}: could not find Add button`);
  await ctx.close();

  // ---------- offline through the service worker (no ?nosw) ----------
  ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  page = await ctx.newPage();
  await page.goto(`${BASE}/#/`);
  // Asked with evaluate, which waits for the answer: waitForFunction took the promise itself as a yes, so the page was
  // sometimes reloaded while the service worker was still installing, and Chromium then left that page without one.
  const cached = () => page.evaluate(async cache => {
    const r = await navigator.serviceWorker.getRegistration(); if (!r || !r.active || r.active.state !== 'activated') return false;
    const c = await caches.open(cache);
    return !!(await c.match('shows/simpsons.json')) && !!(await c.match('shows/ghibli.json')) && !!(await c.match('shows/buffy.json'));
  }, CACHE);
  let ready = false;
  for (const end = Date.now() + 30000; !ready && Date.now() < end;) { ready = await cached(); if (!ready) await page.waitForTimeout(100); }
  ok(ready, `${name}: SW cached the shows in ${CACHE}`);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
  await ctx.setOffline(true);
  ok(await page.evaluate(() => fetch('shows/index.json?probe', { cache: 'no-store' }).then(() => 'net', () => 'blocked')) !== 'x', `${name}: offline set`);
  await page.goto(`${BASE}/#/show/angel/2x9`);
  await page.reload(); // full offline navigation: shell and data must come from the SW cache
  console.log('  offline page:', await page.evaluate(() => [!!navigator.serviceWorker.controller, document.querySelector('#view')?.innerText.slice(0, 60)]));
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent.length > 0, null, { timeout: 10000 });
  await page.click('.about-btn');
  s = await ticketState(page);
  ok(!s.panelHidden && s.text.length > 20, `${name}: offline synopsis (${s.title})`);
  await page.goto(`${BASE}/#/show/simpsons/37x18`);
  await page.waitForFunction(() => document.querySelector('[data-title]')?.textContent === 'Simpsley', null, { timeout: 10000 });
  ok(!(await ticketState(page)).aboutHidden, `${name}: offline Disney+ synopsis`);
  await ctx.close();
  await browser.close();
}

for (const [t, n] of [[chromium, 'chromium'], [webkit, 'webkit']]) {
  try { await run(t, n); } catch (e) { fails++; console.log('  ERROR', n, e.message.split('\n')[0]); }
}
console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
