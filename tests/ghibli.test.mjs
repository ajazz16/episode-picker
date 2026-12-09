import { chromium, webkit } from 'playwright';
const BASE = (process.env.BASE || 'http://127.0.0.1:8417') + '/?nosw', OUT = process.env.OUT || '/tmp';
const fails = [];
const check = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails.push(m); };
const T = l => l.innerText(); // what's on screen; button and ticket titles are uppercased by CSS, so those checks read textContent
async function run(type, name) {
  console.log('--- ' + name);
  const b = await type.launch(name === 'chromium' ? { args: ['--mute-audio'] } : {});
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(String(e)));
  pg.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const rows = () => pg.locator('#list .row').count();
  const search = async q => { await pg.fill('#search', q); await pg.waitForTimeout(250); };
  const landed = () => pg.waitForSelector('[data-ticket].landed');

  await pg.goto(BASE + '#/'); await pg.waitForSelector('.show-card');
  const sub = await T(pg.locator('#barSub'));
  check(sub.includes('6 shows') && sub.includes('102 films') && sub.includes('1391 episodes'), 'home bar: ' + sub);
  check((await T(pg.locator('.show-card', { hasText: 'Studio Ghibli' }))).includes('25 films'), 'ghibli card says 25 films');
  check((await T(pg.locator('.show-card', { hasText: "Bob's Burgers" }))).includes('313 episodes'), 'TV card still says episodes');
  check(await pg.locator('#surpriseBtn').textContent() === 'Pick something to watch', 'home button wording, all shows');
  await pg.locator('.show-chip[data-slug="ghibli"]').click();
  check(await pg.locator('#surpriseBtn').textContent() === 'Pick a random film', 'home button wording, ghibli only');
  await pg.evaluate(() => document.querySelector('[data-ticket]').classList.remove('landed')); await pg.locator('#surpriseBtn').click(); await landed();
  const code = await T(pg.locator('[data-code]'));
  check(/^(19|20)\d\d/.test(code) && !code.includes('Season'), 'home film ticket code: ' + code);
  check((await T(pg.locator('[data-meta]'))).includes('Directed by'), 'home film ticket shows director');
  check(await pg.locator('[data-ticket] .about-btn').isVisible() && (await pg.locator('[data-ticket] [data-credit] a').first().getAttribute('href')).startsWith('https://en.wikipedia.org/wiki/'), 'film synopsis credits Wikipedia');
  await pg.locator('.show-chip[data-slug="bobs-burgers"]').click();
  check(await pg.locator('#surpriseBtn').textContent() === 'Pick a random episode', 'home button wording, TV only');
  await pg.evaluate(() => document.querySelector('[data-ticket]').classList.remove('landed')); await pg.locator('#surpriseBtn').click(); await landed();
  { const c = await T(pg.locator('[data-code]')); check(/^season/i.test(c), 'home TV ticket still uses seasons: ' + c); }
  await pg.locator('.show-chip[data-slug="all"]').click();
  await pg.evaluate(() => document.querySelector('[data-ticket]').classList.remove('landed')); await pg.locator('#surpriseBtn').click(); await landed();
  check(!!(await T(pg.locator('[data-title]'))), 'all-shows pick lands');

  await pg.goto(BASE + '#/show/ghibli'); await pg.waitForSelector('#directorChips .chip');
  check(await pg.locator('#seasonChips').count() === 0, 'no season chips on films');
  check(await rows() === 25, '25 film rows');
  check((await pg.locator('#list .row .se').first().textContent()) === '1984', 'first row shows year 1984: ' + JSON.stringify(await pg.locator('#list .row .se').first().textContent()));
  check(!/S\d\dE\d\d/.test(await T(pg.locator('#list'))), 'no SxxExx codes in list');
  const heads = await pg.locator('#list h3').allTextContents();
  check(heads.map(h => h.split(/\s/)[0]).join() === '1980s,1990s,2000s,2010s,2020s', 'decade headings ' + heads);
  const chips = await pg.locator('#directorChips .chip').allInnerTexts();
  check(chips[0].startsWith('Any director') && chips[1].includes('Hayao Miyazaki') && chips[1].includes('11'), 'director chips ' + chips.join(' | '));
  check(await T(pg.locator('#count')) === '25 films', 'count 25 films');
  check(await T(pg.locator('#pool')) === '25 films in the pot', 'pool 25');
  const tags = (await pg.locator('#list .badge').allTextContents()).map(s => s.toLowerCase()).sort();
  check(tags.join() === 'before ghibli,co-production,tv film,tv film', 'tags ' + tags);

  await pg.locator('#directorChips .chip', { hasText: 'Isao Takahata' }).click();
  check(await rows() === 5, 'Takahata narrows list to 5');
  check(await T(pg.locator('#pool')) === '5 films in the pot', 'Takahata narrows pool to 5');
  check(await T(pg.locator('#count')) === '5 films by Isao Takahata', 'count text');
  for (let i = 0; i < 6; i++) {
    await pg.locator('#pickBtn').click(); await landed();
    check((await T(pg.locator('[data-meta]'))).includes('Isao Takahata'), 'pick is Takahata: ' + await T(pg.locator('[data-title]')));
  }
  await pg.reload(); await pg.waitForSelector('#directorChips .chip');
  check((await T(pg.locator('#directorChips .chip[aria-checked="true"]'))).startsWith('Isao Takahata'), 'director choice persists');
  await search('fireflies');
  check(await rows() === 1 && await T(pg.locator('#count')) === '1 of 5 films match', 'search within director');
  await pg.locator('#directorChips .chip', { hasText: 'Any director' }).click();
  await search('gorō'); check(await rows() === 3, 'search gorō finds 3');
  await search('goro'); check(await rows() === 3, 'search goro without macron finds 3');
  await search('1988'); check(await rows() === 2, 'search year 1988 finds 2');
  await search('tv film'); check(await rows() === 2, 'search "tv film" finds 2');
  await search('totoro'); check(await rows() === 1, 'search totoro');
  await search('s1e1'); check(await pg.locator('.none').count() === 1, 'episode code search finds nothing on films');
  await search('');

  const row = pg.locator('.row[data-k="totoro"]');
  await row.locator('.check').click();
  check((await row.getAttribute('class')).includes('watched'), 'totoro marked watched');
  const st = await pg.evaluate("JSON.parse(localStorage.getItem('episode-picker-v2')).shows.ghibli.watched");
  check(JSON.stringify(st) === '["totoro"]', 'stored watched key ' + JSON.stringify(st));
  await pg.check('#skipWatched');
  check(await T(pg.locator('#pool')) === '24 films in the pot', 'skip watched gives 24');
  await pg.uncheck('#skipWatched');
  await pg.goto(BASE + '#/show/ghibli/spirited-away'); await landed();
  check(await pg.locator('[data-title]').textContent() === 'Spirited Away', 'deep link to a film');
  check(await T(pg.locator('[data-code]')) === '2001 · 125 min', 'film code line: ' + await T(pg.locator('[data-code]')));
  await pg.locator('#watchBtn').click();
  check((await pg.locator('.row[data-k="spirited-away"]').getAttribute('class')).includes('watched'), 'mark watched from ticket');
  await pg.goto(BASE + '#/show/ghibli/ocean-waves'); await landed();
  check((await T(pg.locator('[data-meta]'))).includes('First aired') && (await T(pg.locator('[data-code]'))).toLowerCase().includes('tv film'), 'TV film ticket wording');
  await pg.goto(BASE + '#/'); await pg.waitForSelector('.show-card');
  check((await T(pg.locator('.show-card', { hasText: 'Studio Ghibli' }))).includes('2 watched'), 'home card counts watched films');

  await pg.goto(BASE + '#/show/buffy'); await pg.waitForSelector('#seasonChips .chip');
  check(await pg.locator('#directorChips').count() === 0, 'no director chips on TV');
  check(await rows() === 144, 'buffy 144 rows');
  check((await pg.locator('#list .row .se').first().textContent()).startsWith('S01E01'), 'TV codes intact ' + await pg.locator('#list .row .se').first().textContent());
  await search('s2e3'); check(await rows() === 1, 'TV code search works');
  await pg.goto(BASE + '#/show/bobs-burgers/3x9'); await landed();
  check((await T(pg.locator('[data-code]'))).startsWith('Season 3 · Episode 9'), 'TV deep link works');
  check(await pg.locator('#holidayChips .chip').count() > 1, 'holiday chips still there');
  await pg.locator('.row[data-k="3x9"] .check').click();
  check((await pg.evaluate("JSON.parse(localStorage.getItem('episode-picker-v2')).shows['bobs-burgers'].watched")).includes('3x9'), 'TV watched key intact');
  await pg.goto(BASE + '#/order/buffy-angel'); await pg.waitForSelector('#orderList .row');
  check(await pg.locator('#orderList .row').count() === 254, 'watch order still 254 rows');

  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.goto(BASE + '#/show/ghibli'); await pg.waitForSelector('#directorChips .chip');
  await pg.locator('#directorChips .chip', { hasText: 'Hayao Miyazaki' }).click();
  const ow = await pg.evaluate('document.documentElement.scrollWidth');
  check(ow <= 390, `no horizontal overflow at phone width (${ow})`);
  await pg.locator('#pickBtn').click(); await landed();
  await pg.evaluate('window.scrollTo(0,0)');
  await pg.screenshot({ path: `${OUT}/${name}-phone.png` });
  await pg.evaluate("document.querySelector('#list').scrollIntoView()");
  await pg.screenshot({ path: `${OUT}/${name}-phone-list.png` });
  await pg.setViewportSize({ width: 1100, height: 900 });
  await pg.evaluate('window.scrollTo(0,0)');
  await pg.screenshot({ path: `${OUT}/${name}-desktop.png` });
  await pg.goto(BASE + '#/'); await pg.waitForSelector('.show-card');
  await pg.evaluate("document.querySelector('.shows').scrollIntoView()");
  await pg.screenshot({ path: `${OUT}/${name}-home.png` });
  check(!errs.length, 'no console errors ' + errs.join('; '));
  await b.close();
}
await run(chromium, 'chromium');
await run(webkit, 'webkit');
console.log('\nFAILURES: ' + fails.length); fails.forEach(f => console.log(' - ' + f));
process.exit(fails.length ? 1 : 0);
