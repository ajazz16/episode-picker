// Node tests for sync-merge.js and the Worker (no installs needed): node tools/sync-worker/test.mjs
import assert from 'node:assert/strict';
import worker from './worker.mjs';

const { stamp, merge } = globalThis.EpisodeSync;
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok  ', name); };
const clone = v => JSON.parse(JSON.stringify(v));

// A tiny device: holds state/custom, stamps changes like the app's saveState will, syncs through `server`.
function device(state, custom = {}) {
  const d = { state: clone(state), custom: clone(custom), sync: null, seen: null };
  d.save = now => { d.sync = stamp(d.sync, d.seen, d.state, d.custom, now); d.seen = clone({ state: d.state, custom: d.custom }); };
  d.backup = () => ({ app: 'episode-picker', version: 2, exported: new Date().toISOString(), state: d.state, custom: d.custom, sync: d.sync });
  d.take = b => { d.state = clone(b.state); d.custom = clone(b.custom); d.sync = clone(b.sync); d.seen = clone({ state: d.state, custom: d.custom }); };
  d.save(0); // first stamp: turn sync on
  return d;
}
const W = (d, slug = 'bobs-burgers') => [...((d.state.shows[slug] || {}).watched || [])].sort();
const base = { pickFrom: 'all', shows: { 'bobs-burgers': { watched: ['1x1', '1x2'], seasons: null, skipWatched: false } } };

await test('plain union when nothing is dated (v1 backups)', () => {
  const r = merge({ state: { shows: { x: { watched: ['1x1'] } } } }, { version: 1, state: { shows: { x: { watched: ['1x2'] } } } });
  assert.deepEqual(r.state.shows.x.watched.sort(), ['1x1', '1x2']);
  assert.equal(r.version, 2);
});

await test('mark on A, unmark on B, both offline: the later change wins', () => {
  const a = device(base), b = device(base);
  a.state.shows['bobs-burgers'].watched.push('1x3'); a.save(100);            // A marks 1x3
  b.state.shows['bobs-burgers'].watched = ['1x2']; b.save(200);               // B unmarks 1x1
  const r1 = merge(merge(null, a.backup()), b.backup());
  assert.deepEqual(W({ state: r1.state }), ['1x2', '1x3']);
  const r2 = merge(merge(null, b.backup()), a.backup());                      // order of arrival doesn't matter
  assert.deepEqual(W({ state: r2.state }), ['1x2', '1x3']);
});

await test('unmark then re-mark on another device later: watched again', () => {
  const a = device(base), b = device(base);
  a.state.shows['bobs-burgers'].watched = ['1x2']; a.save(100);               // A unmarks 1x1 at 100
  b.take(merge(null, a.backup()));
  assert.deepEqual(W(b), ['1x2']);
  b.state.shows['bobs-burgers'].watched.push('1x1'); b.save(300);             // B marks it again at 300
  const r = merge(a.backup(), b.backup());
  assert.deepEqual(W({ state: r.state }), ['1x1', '1x2']);
});

await test('an old undated mark does not undo a dated unmark', () => {
  const a = device(base);
  a.state.shows['bobs-burgers'].watched = ['1x2']; a.save(100);
  const oldFile = { version: 1, state: clone(base) };                          // an old backup file still has 1x1
  const r = merge(a.backup(), oldFile);
  assert.deepEqual(W({ state: r.state }), ['1x2']);
});

await test('show settings: newest wins, watched marks still merge', () => {
  const a = device(base), b = device(base);
  a.state.shows['bobs-burgers'].skipWatched = true; a.save(100);
  b.state.shows['bobs-burgers'].seasons = [2, 3]; b.save(50);
  const r = merge(a.backup(), b.backup());
  assert.equal(r.state.shows['bobs-burgers'].skipWatched, true);
  assert.equal(r.state.shows['bobs-burgers'].seasons, null);
  assert.deepEqual(r.state.shows['bobs-burgers'].watched.sort(), ['1x1', '1x2']);
});

await test('top-level settings: newest wins', () => {
  const a = device(base), b = device(base);
  a.state.pickFrom = 'one'; a.save(100);
  b.state.pickFrom = 'two'; b.save(200);
  assert.equal(merge(a.backup(), b.backup()).state.pickFrom, 'two');
  assert.equal(merge(b.backup(), a.backup()).state.pickFrom, 'two');
});

await test('added shows: union, and removing one on a device removes it everywhere', () => {
  const a = device(base, { 'my-show': { name: 'Mine' } }), b = device(base, { 'my-show': { name: 'Mine' } });
  b.custom['other'] = { name: 'Other' }; b.save(100);
  let r = merge(a.backup(), b.backup());
  assert.deepEqual(Object.keys(r.custom).sort(), ['my-show', 'other']);
  a.take(r);
  delete a.custom['my-show']; a.save(200);
  r = merge(b.backup(), a.backup());
  assert.deepEqual(Object.keys(r.custom), ['other']);
  assert.ok(r.sync.customAt['my-show'] < 0);
});

// ---------- Worker ----------
let down = false; // KV refusing writes (over the day's limit)
function fakeKV() {
  const m = new Map(); let writes = 0, last = null;
  return {
    get: async k => (m.has(k) ? m.get(k).value : null),
    getWithMetadata: async k => (m.has(k) ? { ...m.get(k) } : { value: null, metadata: null }),
    put: async (k, value, o = {}) => { if (down) throw new Error('429'); writes++; last = o; m.set(k, { value, metadata: o.metadata ?? null }); },
    get writes() { return writes; }, get last() { return last; }, m,
  };
}
const env = { SYNC: fakeKV(), ALLOWED_ORIGINS: 'https://ajazz16.github.io' };
const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const call = (method, path, body, origin = 'https://ajazz16.github.io') =>
  worker.fetch(new Request('https://sync.example' + path, { method, body: body && JSON.stringify(body), headers: origin ? { Origin: origin, 'Content-Type': 'application/json' } : {} }), env);

await test('worker: root address says it is running', async () => {
  const r = await call('GET', '/', null, null);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /sync server is running/);
});

await test('worker: empty code is 404, bad code is 404', async () => {
  assert.equal((await call('GET', `/v1/s/${CODE}`)).status, 404);
  assert.equal((await call('GET', '/v1/s/short')).status, 404);
});

await test('worker: CORS preflight for the app, refused for other sites', async () => {
  const ok = await call('OPTIONS', `/v1/s/${CODE}`);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://ajazz16.github.io');
  assert.equal((await call('PUT', `/v1/s/${CODE}`, { app: 'episode-picker', version: 2, state: base }, 'https://evil.example')).status, 403);
});

await test('worker: rejects things that are not backups', async () => {
  assert.equal((await call('PUT', `/v1/s/${CODE}`, { hello: 1 })).status, 400);
  assert.equal((await call('PUT', `/v1/s/${CODE}`, { app: 'episode-picker', version: 9, state: base })).status, 400);
});

await test('worker: two devices converge, unmark syncs, no write when nothing changed', async () => {
  const a = device(base), b = device(base);
  let r = await call('PUT', `/v1/s/${CODE}`, a.backup());
  assert.equal(r.status, 200); a.take(await r.json());
  r = await call('PUT', `/v1/s/${CODE}`, b.backup()); b.take(await r.json());

  a.state.shows['bobs-burgers'].watched.push('2x1'); a.save(Date.now());
  b.state.shows['bobs-burgers'].watched = ['1x2']; b.save(Date.now() + 1);   // B unmarks 1x1
  a.take(await (await call('PUT', `/v1/s/${CODE}`, a.backup())).json());
  b.take(await (await call('PUT', `/v1/s/${CODE}`, b.backup())).json());
  a.take(await (await call('GET', `/v1/s/${CODE}`)).json());
  assert.deepEqual(W(a), ['1x2', '2x1']);
  assert.deepEqual(W(b), ['1x2', '2x1']);

  const before = env.SYNC.writes;
  await call('PUT', `/v1/s/${CODE}`, a.backup());
  assert.equal(env.SYNC.writes, before, 'unchanged sync should not spend a KV write');
});

await test('worker: too-big body is 413', async () => {
  const big = { app: 'episode-picker', version: 2, state: { shows: { x: { watched: Array.from({ length: 40000 }, (_, i) => `${i}x1`) } } } };
  assert.equal((await call('PUT', `/v1/s/${CODE}`, big)).status, 413);
});

await test('worker: every write sets the 400 day expiry', () => {
  assert.equal(env.SYNC.last.expirationTtl, 400 * 86400);
  assert.ok(Math.abs(env.SYNC.last.metadata.at - Date.now() / 1000) < 5);
});

await test('worker: a sync that changes nothing renews the expiry, but at most once a month', async () => {
  const code = 'renew'.padEnd(22, 'A'), put = () => call('PUT', `/v1/s/${code}`, a0), a0 = device(base).backup();
  await put();
  const rec = env.SYNC.m.get('s:' + code), days = n => { env.SYNC.m.set('s:' + code, { ...rec, metadata: n === null ? null : { at: Math.floor(Date.now() / 1000) - n * 86400 } }); return env.SYNC.writes; };
  let w = days(29); await put(); assert.equal(env.SYNC.writes, w, '29 days: no write');
  w = days(31); assert.equal((await put()).status, 200); assert.equal(env.SYNC.writes, w + 1, '31 days: renewed');
  await put(); assert.equal(env.SYNC.writes, w + 1, 'and then quiet again');
  w = days(null); await put(); assert.equal(env.SYNC.writes, w + 1, 'a record from before expiry existed gets one');
  days(31); down = true;
  try { assert.equal((await put()).status, 200, 'a renewal that fails is not an error'); } finally { down = false; }
});

await test('worker: a body that says it is too big is refused unread; one that hides it is cut off', async () => {
  const send = headers => {
    let read = 0;
    const body = new ReadableStream({ pull(c) { if (read >= 20e6) return c.close(); read += 65536; c.enqueue(new Uint8Array(65536).fill(97)); } }, { highWaterMark: 0 });
    return worker.fetch(new Request(`https://sync.example/v1/s/${CODE}`, { method: 'PUT', body, duplex: 'half', headers }), env).then(r => [r.status, read]);
  };
  assert.deepEqual(await send({ 'Content-Length': '20000000' }), [413, 0]);
  const [status, read] = await send({});
  assert.equal(status, 413); assert.ok(read <= 192 * 1024 + 3 * 65536, `stopped after ${read} bytes`);
});

await test('worker: letters split across chunks survive; the merged record has the same limit', async () => {
  const code = 'utf8'.padEnd(22, 'A'), text = JSON.stringify({ app: 'episode-picker', version: 1, state: { shows: {}, pickFrom: 'Café 👻' } });
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close(); } });
  const r = await worker.fetch(new Request(`https://sync.example/v1/s/${code}`, { method: 'PUT', body, duplex: 'half' }), env);
  assert.equal((await r.json()).state.pickFrom, 'Café 👻');
  const half = from => ({ app: 'episode-picker', version: 1, state: { shows: { x: { watched: Array.from({ length: 12000 }, (_, i) => `${from + i}x1`) } } } });
  const c2 = 'grow'.padEnd(22, 'A');
  assert.equal((await call('PUT', `/v1/s/${c2}`, half(100000))).status, 200);
  const before = env.SYNC.writes;
  assert.equal((await call('PUT', `/v1/s/${c2}`, half(200000))).status, 413);
  assert.equal(env.SYNC.writes, before);
});

await test('worker: a heavy real record fits (30 added shows of 150 episodes, all marked since sync was on)', async () => {
  const shows = {}, marks = {}, t = Date.now();
  for (let i = 0; i < 30; i++) { const w = Array.from({ length: 150 }, (_, k) => `${Math.floor(k / 15) + 1}x${k % 15 + 1}`); shows['tvm-' + i] = { watched: w, seasons: null, skipWatched: true }; marks['tvm-' + i] = Object.fromEntries(w.map(k => [k, t])); }
  assert.equal((await call('PUT', `/v1/s/${'heavy'.padEnd(22, 'A')}`, { app: 'episode-picker', version: 2, state: { shows }, sync: { marks } })).status, 200);
});

await test('worker: request limits count per visitor, spare quiet syncs, and never break a sync by failing', async () => {
  const limiter = max => { const n = new Map(); return { n, limit: async ({ key }) => { n.set(key, (n.get(key) || 0) + 1); return { success: n.get(key) <= max }; } }; };
  const code = 'limit'.padEnd(22, 'A'), backup = i => ({ app: 'episode-picker', version: 1, state: { shows: { x: { watched: [`${i}x1`] } } } });
  const send = (e, ip, body, method = 'PUT', c = code) => worker.fetch(new Request(`https://sync.example/v1/s/${c}`, { method, body: body && JSON.stringify(body), headers: { 'CF-Connecting-IP': ip, Origin: 'https://ajazz16.github.io' } }), e);

  let e = { SYNC: fakeKV(), REQUESTS: limiter(100), WRITES: limiter(2) };
  assert.equal((await send(e, '203.0.113.1', backup(1))).status, 200);
  assert.equal((await send(e, '203.0.113.1', backup(2))).status, 200);
  assert.equal((await send(e, '203.0.113.1', backup(2))).status, 200, 'nothing changed: not counted as a write');
  const r = await send(e, '203.0.113.1', backup(3), 'PUT', 'other'.padEnd(22, 'A'));
  assert.equal(r.status, 429, 'a new code does not get round it');
  assert.equal(r.headers.get('Retry-After'), '60');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://ajazz16.github.io', 'the app can read the answer');
  assert.equal(e.SYNC.writes, 2);
  assert.equal((await send(e, '203.0.113.2', backup(3))).status, 200, 'someone else is unaffected');
  const rec = e.SYNC.m.get('s:' + code); rec.metadata = { at: 1 };
  assert.equal((await send(e, '203.0.113.1', JSON.parse(rec.value))).status, 200, 'a renewal over the limit just waits');

  e = { SYNC: fakeKV(), REQUESTS: limiter(1) };
  assert.equal((await send(e, '203.0.113.1', null, 'GET')).status, 404);
  assert.equal((await send(e, '203.0.113.1', null, 'GET')).status, 429);
  assert.equal((await send(e, '2001:db8:1:2::5', null, 'GET')).status, 404);
  assert.equal((await send(e, '2001:0DB8:1:2:aaaa:bbbb:cccc:dddd', null, 'GET')).status, 429, 'same IPv6 network');
  assert.equal((await send(e, '2001:db8:1:3::5', null, 'GET')).status, 404, 'another IPv6 network');
  assert.equal((await send(e, '2001:db8::7', null, 'GET')).status, 404);
  assert.ok(e.REQUESTS.n.has('2001:db8:0:0'));

  e = { SYNC: fakeKV(), REQUESTS: { limit: async () => { throw new Error('down'); } }, WRITES: { limit: async () => { throw new Error('down'); } } };
  assert.equal((await send(e, '203.0.113.1', backup(1))).status, 200);
});

console.log(`\n${passed} passed`);
