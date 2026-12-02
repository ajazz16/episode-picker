import { chromium, webkit } from 'playwright';
const base = process.env.BASE || 'http://127.0.0.1:8417'; let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
// Wait for the target episode's own row: after an in-app jump the previous show's current row is still
// there until the new list arrives, so plain '.row.current' can match the old page.
const centered = r => Math.abs(r.mid - r.h / 2) < 60;
for (const [n, t] of [['chromium', chromium], ['webkit', webkit]]) for (const vw of [{ width: 390, height: 844 }, { width: 1100, height: 900 }]) {
  const b = await t.launch(n === 'chromium' ? { args: ['--mute-audio'] } : {});
  const p = await b.newPage({ viewport: vw });
  const pos = s => p.evaluate(s => { const r = (typeof s === 'string' ? document.querySelector(s) : document.activeElement).getBoundingClientRect(); return { mid: r.top + r.height / 2, h: innerHeight }; }, s);
  await p.goto(base + '/?nosw#/show/simpsons/30x10'); await p.waitForSelector('.row.current[data-k="30x10"]'); await p.waitForTimeout(800);
  ok(centered(await pos('.row.current')), `${n} ${vw.width}: deep link to Simpsons 30x10 is centered`);
  await p.goto(base + '/?nosw#/show/bobs-burgers/16x9'); await p.waitForSelector('.row.current[data-k="16x9"]'); await p.waitForTimeout(800);
  ok(centered(await pos('.row.current')), `${n} ${vw.width}: deep link to Bob's 16x9 is centered`);
  await p.goto(base + '/?nosw#/order/buffy-angel'); await p.waitForSelector('#orderList .row');
  const ids = await p.$$eval('#orderList .row', rs => rs.slice(0, 200).map(r => r.dataset.id));
  await p.evaluate(ids => { const s = JSON.parse(localStorage.getItem('episode-picker-v2') || '{"shows":{},"pickFrom":"all"}'); s.shows ||= {}; for (const id of ids) { const [slug, k] = id.split(':'); (s.shows[slug] ||= { watched: [], seasons: null, skipWatched: false }).watched.push(k); } localStorage.setItem('episode-picker-v2', JSON.stringify(s)); }, ids);
  await p.reload(); await p.waitForSelector('#orderList .row');
  await p.getByRole('button', { name: /Show in list/i }).click(); await p.waitForTimeout(1000);
  const r = await pos(null);
  ok(centered(r) && (await p.evaluate(() => document.activeElement.dataset.id)) === 'buffy:7x7', `${n} ${vw.width}: Show in list centers next up (201st row)`);
  await b.close();
}
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);
