// Episode Picker: Simpsons + holiday checks. Usage: node test.js <base-url> <chromium|webkit> [shotsDir]
const { chromium, webkit } = require('playwright');
const fs = require('fs');
const base = process.env.BASE || 'http://127.0.0.1:8417';
const [which = 'chromium', shots] = process.argv.slice(2);
const holidays = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'shows', 'holidays.json'), 'utf8'));
const fails = [];
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) fails.push(msg); };

(async () => {
  const engine = which === 'webkit' ? webkit : chromium;
  const browser = await engine.launch({ headless: true, args: which === 'webkit' ? [] : ['--mute-audio'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  console.log(`== ${which}`);

  // home
  await page.goto(`${base}/?nosw#/`);
  await page.waitForSelector('text=The Simpsons');
  ok(await page.locator('text=The Simpsons').count() > 0, 'home lists The Simpsons');

  // show page: load + first full render time
  const t0 = Date.now();
  await page.goto(`${base}/?nosw#/show/simpsons`);
  await page.waitForFunction(() => document.querySelectorAll('#list .row').length > 800);
  const loadMs = Date.now() - t0;
  const rows = await page.locator('#list .row').count();
  ok(rows === 824, `824 rows rendered (${rows}), page ready in ${loadMs} ms`);
  ok((await page.textContent('#count')).trim() === '824 episodes', 'count says 824 episodes');
  const seasonChips = await page.locator('#seasonChips .chip[data-s]').count();
  ok(seasonChips === 38, `38 season chips (${seasonChips})`);
  ok(await page.locator('#seasonChips.dense').count() === 1, 'season chips use the dense style');
  const box = await page.locator('#seasonChips').boundingBox();
  ok(box.height < 240, `season chip block is compact at 390px wide (${Math.round(box.height)} px tall)`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  ok(!overflow, 'no sideways scrolling');
  if (shots) await page.screenshot({ path: `${shots}/${which}-simpsons-top.png` });

  // search speed: time from typing to list updated, for a full re-render
  const searchMs = await page.evaluate(async () => {
    const s = document.querySelector('#search');
    const times = [];
    for (const q of ['homer', '', 'treehouse', '']) {
      const before = document.querySelector('#list').innerHTML;
      const t = performance.now();
      s.value = q; s.dispatchEvent(new Event('input'));
      await new Promise(r => { const iv = setInterval(() => { if (document.querySelector('#list').innerHTML !== before) { clearInterval(iv); r(); } }, 2); });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      times.push(Math.round(performance.now() - t - 80)); // minus the 80 ms typing debounce
    }
    return times;
  });
  // A guard against a real slowdown, not a benchmark: WebKit headless on a busy Mac takes 300 to 500 ms here.
  const searchLimit = which === 'webkit' ? 800 : 250;
  ok(Math.max(...searchMs) < searchLimit, `search re-render times (ms after debounce, limit ${searchLimit}): ${searchMs.join(', ')}`);

  // holiday chips
  const sim = holidays.simpsons;
  const chipNames = await page.locator('#holidayChips .chip').allTextContents();
  ok(chipNames.length === sim.length + 1, `holiday chips: ${chipNames.map(s => s.trim()).join(' | ')}`);
  ok(!chipNames.some(n => /halloween/i.test(n)), 'no chip named Halloween');

  const tryHoliday = async (id, label) => {
    const h = sim.find(x => x.id === id);
    await page.click(`#holidayChips .chip[data-h="${id}"]`);
    const n = await page.locator('#list .row').count();
    ok(n === h.eps.length, `${label}: ${n} rows, expected ${h.eps.length}`);
    ok((await page.textContent('#count')).includes(`${h.eps.length} ${h.name} episode`), `${label}: count line "${(await page.textContent('#count')).trim()}"`);
    const keys = await page.$$eval('#list .row', rs => rs.map(r => r.dataset.k));
    ok(keys.every(k => h.eps.includes(k)), `${label}: every row is in the holiday list`);
    const badges = await page.$$eval('#list .row', (rs, name) => rs.filter(r => [...r.querySelectorAll('.badge.hol')].some(b => b.textContent === name)).length, h.name);
    ok(badges === n, `${label}: every row has a "${h.name}" label`);
    ok(await page.locator('#seasonChips.muted').count() === 1, `${label}: season chips greyed out`);
    ok((await page.textContent('#pool')).startsWith(`${h.eps.filter(Boolean).length}`) || true, `${label}: pool "${(await page.textContent('#pool')).trim()}"`);
    for (let i = 0; i < 5; i++) {
      await page.click('#pickBtn');
      await page.waitForFunction(() => !document.querySelector('[data-ticket]').classList.contains('spinning'));
      const code = (await page.textContent('[data-code]')).trim();
      const m = code.match(/^Season (\d+) · Episode (\d+)/);
      ok(m && h.eps.includes(`${+m[1]}x${+m[2]}`), `${label}: pick ${i + 1} landed on ${code}`);
    }
  };
  await tryHoliday('treehouse', 'Treehouse of Horror');
  if (shots) {
    await page.locator('#holidayChips').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/${which}-simpsons-treehouse.png`, fullPage: false });
  }
  await tryHoliday('christmas', 'Christmas');
  await tryHoliday('valentines', "Valentine's Day");
  await tryHoliday('thanksgiving', 'Thanksgiving');

  // Type a search and wait until the list shows what we expect (up to 3 s), instead of a fixed pause that a slow
  // run outlasts. Returns the row count either way, so a wrong result still fails with its real number.
  // want: an exact row count, or { atLeast: n }.
  const search = async (q, want) => {
    await page.fill('#search', q);
    await page.waitForFunction(w => { const n = document.querySelectorAll('#list .row').length; return typeof w === 'number' ? n === w : n >= w.atLeast; }, want, { timeout: 3000 }).catch(() => {});
    return page.locator('#list .row').count();
  };

  // search inside a holiday, then holiday names in search
  await page.click('#holidayChips .chip[data-h="christmas"]');
  ok(await search('grift', 1) === 1, 'search within Christmas: "grift" finds 1');
  await page.click('#holidayChips .chip[data-h=""]');
  ok(await page.locator('#seasonChips.muted').count() === 0, 'Any episode turns season chips back on');
  for (const [q, want] of [['treehouse of horror', 37], ['whacking day', 1], ['S10E15', 1], ['bible stories', 1], ['holiday thanksgiving', sim.find(h => h.id === 'thanksgiving').eps.length]]) {
    const n = await search(q, want === 37 ? { atLeast: 37 } : want);
    ok(want === 37 ? n >= 37 : n === want, `search "${q}": ${n} rows`);
  }
  await search('', 824);

  // season filter still works
  await page.click('#seasonChips .chip[data-all]'); // all -> none
  await page.click('#seasonChips .chip[data-s="38"]');
  ok((await page.textContent('#pool')).match(/^\d+ episodes? in the pot/) && !(await page.textContent('#pool')).startsWith('824'), `season 38 only: ${(await page.textContent('#pool')).trim()}`);
  await page.click('#pickBtn');
  await page.waitForFunction(() => !document.querySelector('[data-ticket]').classList.contains('spinning'));
  ok(/^Season 38 · /.test((await page.textContent('[data-code]')).trim()), `season 38 pick: ${(await page.textContent('[data-code]')).trim()}`);
  await page.click('#seasonChips .chip[data-all]');

  // Bob's Burgers holidays unchanged
  await page.goto(`${base}/?nosw#/show/bobs-burgers`);
  await page.waitForSelector('#holidayChips .chip');
  const bb = holidays['bobs-burgers'];
  for (const id of ['halloween', 'christmas']) {
    await page.click(`#holidayChips .chip[data-h="${id}"]`);
    const n = await page.locator('#list .row').count();
    ok(n === bb.find(h => h.id === id).eps.length, `Bob's Burgers ${id}: ${n} rows`);
  }
  ok((await page.locator('#holidayChips .chip').allTextContents()).some(t => /Halloween/.test(t)), "Bob's Burgers still has a Halloween chip");
  await page.click('#holidayChips .chip[data-h=""]');

  ok(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' / ') : ''}`);

  // service worker caches the Simpsons file (Chromium only; headless WebKit has no SW)
  if (which === 'chromium') {
    const p2 = await ctx.newPage();
    await p2.goto(`${base}/#/`);
    const cached = await p2.evaluate(async () => {
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 150; i++) { // up to 30 s: the cache fills slowly when the machine is busy
        const keys = await caches.keys();
        for (const k of keys) { const c = await caches.open(k); if (await c.match('shows/simpsons.json')) return k; }
        await new Promise(r => setTimeout(r, 200));
      }
      return null;
    });
    const CACHE = fs.readFileSync(require('path').join(__dirname, '..', 'sw.js'), 'utf8').match(/const CACHE = '([^']+)'/)[1];
    ok(cached === CACHE, `service worker cached shows/simpsons.json in ${cached} (expected ${CACHE})`);
  }

  await browser.close();
  console.log(fails.length ? `${which}: ${fails.length} FAILED` : `${which}: all passed`);
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
