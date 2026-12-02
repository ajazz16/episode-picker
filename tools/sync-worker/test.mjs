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
function fakeKV() {
  const m = new Map(); let writes = 0;
  return { get: async k => (m.has(k) ? m.get(k) : null), put: async (k, v) => { writes++; m.set(k, v); }, get writes() { return writes; } };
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

console.log(`\n${passed} passed`);
