const { chromium, webkit } = require('playwright');
const fs = require('fs');
const BASE = (process.env.BASE || 'http://127.0.0.1:8417') + '/?nosw';
const SHEET = /docs\.google\.com\/spreadsheets/;
const CSV = fs.readFileSync(require('path').join(__dirname, 'fixtures', 'halloweenies.csv'), 'utf8');
const SHOTS = process.env.OUT || require('os').tmpdir();
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) passes++; else { fails++; console.log('  FAIL', msg); } };

async function run(name, type, opts) {
  const browser = await type.launch(opts);
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !(mode === 'down' && /ERR_FAILED|Failed to load/.test(m.text())) && errors.push(m.text()));
  let mode = 'live';
  await page.route(SHEET, r => mode === 'down' ? r.abort() : r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' },
    body: mode === 'renamed' ? CSV.replace('Year Watched', 'When') : mode === 'cut' ? CSV.split('\n').slice(0, 41).join('\n')
      : mode === 'blank' ? 'Title,Release Year,Director,Year Watched,Rating\n' : mode === 'edited' ? CSV.replace('Title,Release Year,Director,Year Watched,Rating', 'Title,Release Year,Director,Year Watched,Rating,Picked By')
      .replace("Trick 'r Treat,2007,Michael Dougherty,2010, 🏆", "Trick 'r Treat,2007,Michael Dougherty,2010, 🏆,Sam") + '\nThe Fly,1986,David Cronenberg,,,Jen' : CSV }));

  // live sheet
  await page.goto(BASE + '#/show/halloweenies');
  await page.waitForSelector('.row');
  ok(await page.locator('.row').count() === 77, name + ' 77 rows');
  ok((await page.locator('.note').last().textContent()).includes('Read live'), name + ' live note');
  const heads = await page.locator('.season h3').allTextContents();
  ok(heads[0].startsWith('Halloweenies 2026') && heads.at(-1).startsWith('Halloweenies 2010') && heads.length === 17, name + ' 17 night groups newest first: ' + heads[0]);
  ok(await page.locator('[data-k="maniac-cop-2026"] .film-note').textContent() === '35mm - Mahoning Drive-In', name + ' bracket note split');
  ok(await page.locator('[data-k="the-witch-2015"] .d').textContent() === '🥇', name + ' award shown');
  ok(await page.locator('#directorChips').count() === 0 && await page.locator('.facet-chips').count() === 3, name + ' three facet rows, no director chips');
  ok(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()) === '#b4501c', name + ' theme color');

  // filters
  await page.locator('.facet-chips[data-facet="decade"] .chip', { hasText: '1980s' }).click();
  ok((await page.locator('#count').textContent()) === '31 films', name + ' 1980s = 31: ' + await page.locator('#count').textContent());
  await page.locator('.facet-chips[data-facet="rating"] .chip').nth(2).click(); // 4 ghosts
  const n = await page.locator('.row').count();
  ok(/^\d+ films$/.test(await page.locator('#count').textContent()) && n > 0 && n < 31, name + ' 80s + 4 ghosts narrows: ' + n);
  ok((await page.locator('#pool').textContent()).startsWith(n + ' film'), name + ' pool matches list');
  await page.click('#pickBtn');
  await page.waitForSelector('[data-ticket].landed', { timeout: 8000 });
  const title = await page.locator('[data-title]').textContent();
  const rows = await page.locator('.row .t').evaluateAll(els => els.map(e => e.firstChild.textContent));
  ok(rows.includes(title), name + ' pick is from the filtered pot: ' + title);
  ok((await page.locator('[data-meta]').textContent()).includes('at Halloweenies 19') === false && (await page.locator('[data-meta]').textContent()).includes('Halloweenies'), name + ' ticket names the night');
  ok((await page.locator('[data-links] a').first().getAttribute('href')).startsWith('https://en.wikipedia.org/w/index.php?search='), name + ' what is it about link');
  await page.screenshot({ path: `${SHOTS}/${name}-filtered-pick.png` });
  // filters persist across reload
  await page.reload(); await page.waitForSelector('.row');
  ok(await page.locator('.row').count() === n, name + ' filters remembered');
  await page.locator('.facet-chips[data-facet="decade"] .chip').first().click();
  await page.locator('.facet-chips[data-facet="rating"] .chip').first().click();
  ok(await page.locator('.row').count() === 77, name + ' Any resets');

  // night chip + search
  await page.locator('.facet-chips[data-facet="night"] .chip', { hasText: '2015' }).click();
  ok(await page.locator('.row').count() === 6, name + ' 2015 = 6');
  await page.locator('.facet-chips[data-facet="night"] .chip').first().click();
  await page.fill('#search', 'argento'); await page.waitForTimeout(200);
  ok(await page.locator('.row').count() === 4, name + ' search argento = 4');
  await page.fill('#search', 'braindead'); await page.waitForTimeout(200);
  ok(await page.locator('.row').count() === 1, name + ' search finds note');
  await page.fill('#search', '');
  // watched mark
  for (let i = 0; i < 8; i++) { await page.locator('[data-k="halloween-2010"] .check').evaluate(el => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(60); }
  await page.locator('[data-k="halloween-2010"] .check').click();
  await page.check('#skipWatched');
  ok((await page.locator('#pool').textContent()).startsWith('76 '), name + ' skip watched');
  await page.screenshot({ path: `${SHOTS}/${name}-list.png`, fullPage: false });

  // sheet down: falls back to last good read
  mode = 'down';
  await page.reload(); await page.waitForSelector('.row');
  ok(await page.locator('.row').count() === 77 && (await page.locator('.note').last().textContent()).includes('Couldn’t reach'), name + ' offline fallback');
  ok(await page.locator('[data-k="halloween-2010"]').evaluate(e => e.classList.contains('watched')), name + ' watched mark survives');

  // safeguards: a renamed header, a big cut and an emptied sheet are refused; the last good list stays
  for (const [m, why] of [['renamed', '"Year Watched" column is missing'], ['cut', 'it has 40 films where it had 77'], ['blank', 'the list is empty']]) {
    mode = m;
    await page.reload(); await page.waitForSelector('.row');
    ok(await page.locator('.row').count() === 77, `${name} ${m}: last good list kept`);
    const note = await page.locator('.sheet-problem').textContent().catch(() => '');
    ok(note.includes('The sheet looks off') && note.includes(why), `${name} ${m}: note says why: ${note}`);
    ok(await page.locator('[data-k="halloween-2010"]').evaluate(e => e.classList.contains('watched')), `${name} ${m}: watched mark kept`);
  }
  if (name === 'chromium') await page.screenshot({ path: `${SHOTS}/${name}-refused.png`, fullPage: true });
  mode = 'live';
  await page.reload(); await page.waitForSelector('.row');
  ok(await page.locator('.sheet-problem').count() === 0 && (await page.locator('.note').last().textContent()).includes('Read live'), name + ' recovers once the sheet is fixed');

  // the group edits the sheet: new column + a film not watched yet
  mode = 'edited';
  await page.reload(); await page.waitForSelector('.row');
  ok(await page.locator('.row').count() === 78, name + ' new row appears');
  ok((await page.locator('.season h3').first().textContent()).startsWith('Not watched yet'), name + ' not-watched group on top');
  ok((await page.locator('[data-k="trick-r-treat-2010"] .t').textContent()).includes('Picked by Sam'), name + ' picked-by column read');
  await page.screenshot({ path: `${SHOTS}/${name}-edited-sheet.png` });
  mode = 'live';

  // home + other shows unaffected
  await page.goto(BASE + '#/'); await page.waitForSelector('.show-card');
  const card = page.locator('.show-card', { hasText: 'Halloweenies' });
  ok((await card.textContent()).includes('78 films'), name + ' home card follows the sheet: ' + (await card.textContent()).replace(/\s+/g, ' '));
  await page.goto(BASE + '#/show/ghibli'); await page.waitForFunction(() => document.title.startsWith('Studio Ghibli'));
  ok(await page.locator('#directorChips .chip').count() > 3 && await page.locator('.facet-chips').count() === 0, name + ' ghibli keeps director chips');
  await page.goto(BASE + '#/show/bobs-burgers'); await page.waitForFunction(() => document.title.startsWith("Bob's"));
  ok(await page.locator('#seasonChips .chip').count() > 10, name + ' bobs seasons');
  await page.goto(BASE + '#/show/halloweenies'); await page.waitForFunction(() => document.title.startsWith('Halloweenies'));
  await page.screenshot({ path: `${SHOTS}/${name}-top.png` });
  await ctx.close();
  // mobile
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const mp = await m.newPage(); await mp.route(SHEET, r => r.fulfill({ status: 200, body: CSV, contentType: 'text/csv' }));
  await mp.goto(BASE + '#/show/halloweenies'); await mp.waitForSelector('.row');
  ok(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' no sideways scroll on phone');
  await mp.screenshot({ path: `${SHOTS}/${name}-phone.png` });
  await m.close();
  ok(errors.length === 0, name + ' no console errors: ' + errors.join(' | '));
  await browser.close();
}
(async () => {
  await run('chromium', chromium, { args: ['--mute-audio'] });
  await run('webkit', webkit, {});
  console.log(`${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})();
