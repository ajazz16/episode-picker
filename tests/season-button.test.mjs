import { chromium, webkit } from 'playwright';
const base = process.env.BASE || 'http://127.0.0.1:8417'; let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
for (const [name, bt] of [['chromium', chromium], ['webkit', webkit]]) {
  const b = await bt.launch(name === 'chromium' ? { args: ['--mute-audio'] } : {});
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(base + '/?nosw#/show/bobs-burgers'); await p.waitForSelector('.season-all');
  const s3 = p.locator('.season').nth(2);
  const settle = async loc => { for (let i = 0; i < 8; i++) { await loc.evaluate(el => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(60); } };
  ok((await s3.locator('h3').textContent()).includes('Season 3'), `${name}: third group is season 3`);
  await settle(s3.locator('.season-all')); await s3.locator('.season-all').click();
  await p.locator('#toast').filter({ hasText: 'marked watched' }).waitFor();
  const s3b = p.locator('.season').nth(2);
  const n = await s3b.locator('.row').count(), w = await s3b.locator('.row.watched').count();
  ok(n > 0 && n === w, `${name}: all ${n} season 3 rows watched (${w})`);
  ok((await s3b.locator('.season-all').textContent()) === 'Unmark all', `${name}: button flips to Unmark all`);
  ok(await p.locator('.season').nth(1).locator('.row.watched').count() === 0, `${name}: season 2 untouched`);
  await p.reload(); await p.waitForSelector('.season-all');
  ok(await p.locator('.season').nth(2).locator('.row.watched').count() === n, `${name}: survives reload`);
  await settle(p.locator('.season').nth(2).locator('.season-all')); await p.locator('.season').nth(2).locator('.season-all').click();
  ok(await p.locator('.season').nth(2).locator('.row.watched').count() === 0, `${name}: Unmark all clears it`);
  // holiday view: button only touches the shown episodes
  await p.locator('[data-h="christmas"]').click();
  const g = p.locator('.season').first(); const gn = await g.locator('.row').count();
  await g.locator('.season-all').click();
  ok(await p.locator('.season').first().locator('.row.watched').count() === gn, `${name}: Christmas group marked (${gn})`);
  await p.locator('[data-h=""]').click();
  ok(await p.locator('.season').nth(2).locator('.row.watched').count() === 1, `${name}: only the Christmas ep in season 3 is watched`);
  ok(errs.length === 0, `${name}: no page errors ${errs.join(';')}`);
  await b.close();
}
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);
