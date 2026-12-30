// Episode Picker sync Worker (Cloudflare Workers free plan + one KV namespace bound as SYNC).
// One record per sync code. No accounts: the code is the secret, 128 random bits, made on the device.
//   GET  /v1/s/<code>  -> 200 stored backup, or 404 if nothing is stored yet
//   PUT  /v1/s/<code>  -> merges the sent backup into the stored one, stores it if anything changed, returns the result
// A record nobody syncs for KEEP_DAYS deletes itself. Syncing keeps it alive, even when nothing changed.
// The merge is the app's own (sync-merge.js), so the server and every device agree on who wins.
import '../../sync-merge.js';

const { merge, sameContent } = globalThis.EpisodeSync;
const CODE = /^[A-Za-z0-9_-]{22}$/;
// The biggest record to expect: every built-in episode marked since sync was on is 46 KB, and 20 added shows of
// 150 episodes on top make it 131 KB (measured 2026-12-22). KV's free plan holds 1 GB in all.
const MAX_BYTES = 192 * 1024;
const DAY = 86400;
const KEEP_DAYS = 400;
// KV can't extend an expiry without writing the record again, and the free plan has 1,000 writes a day. So each record
// carries the date it was written, and a sync that changes nothing only writes when that is over a month ago.
const RENEW_DAYS = 30;
const DEFAULT_ORIGINS = 'https://ajazz16.github.io,https://episode-picker.ajazz16.workers.dev,https://episodes.alexzarnoski.com';

// Who is asking, for the request limits: the address, or for IPv6 its first half (one home or phone gets all of that half,
// so counting single addresses would limit nothing). Friends on one Wi-Fi share a count, so the limits leave room for a party.
function visitor(req) {
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (!ip.includes(':')) return ip;
  const [left, right] = ip.toLowerCase().split('::');
  const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
  const full = right === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return full.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}
// true when this visitor is over the limit. No limiter (tests, an old config) or a fault in it never stops a sync.
async function over(limiter, req) {
  if (!limiter) return false;
  try { return !(await limiter.limit({ key: visitor(req) })).success; } catch (_) { return false; }
}

function cors(req, env) {
  const allowed = (env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin');
  const h = { 'Vary': 'Origin', 'Cache-Control': 'no-store' };
  if (origin && allowed.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, PUT, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}
const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });

// Light shape check: enough to keep junk out of storage. The app's own import check runs on what it reads back.
function looksRight(b) {
  if (!b || typeof b !== 'object' || b.app !== 'episode-picker') return false;
  if (!Number.isInteger(b.version) || b.version < 1 || b.version > 2) return false;
  if (!b.state || typeof b.state !== 'object' || !b.state.shows || typeof b.state.shows !== 'object' || Array.isArray(b.state.shows)) return false;
  for (const s of Object.values(b.state.shows)) if (!s || typeof s !== 'object' || (s.watched !== undefined && !Array.isArray(s.watched))) return false;
  if (b.custom !== undefined && (typeof b.custom !== 'object' || Array.isArray(b.custom))) return false;
  return true;
}

// The body as text, or null when it's over the limit. A body that says it's too big is never read; one that doesn't
// say (or lies) is dropped as soon as it goes over.
async function readBody(req) {
  if (Number(req.headers.get('Content-Length')) > MAX_BYTES) return null;
  if (!req.body) return '';
  const reader = req.body.getReader(), utf8 = new TextDecoder();
  let size = 0, text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + utf8.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) { reader.cancel().catch(() => {}); return null; }
    text += utf8.decode(value, { stream: true });
  }
}

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    const origin = req.headers.get('Origin');
    if (origin && !h['Access-Control-Allow-Origin']) return json({ error: 'origin' }, 403, h);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });

    const pathname = new URL(req.url).pathname;
    if (pathname === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      return new Response('Episode Picker sync server is running.\n', { status: 200, headers: { ...h, 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    const m = /^\/v1\/s\/([^/]+)$/.exec(pathname);
    if (!m || !CODE.test(m[1])) return json({ error: 'not found' }, 404, h);
    const key = 's:' + m[1];
    const slowDown = () => json({ error: 'busy' }, 429, { ...h, 'Retry-After': '60' });
    if (await over(env.REQUESTS, req)) return slowDown();

    if (req.method === 'GET') {
      const stored = await env.SYNC.get(key);
      return stored ? new Response(stored, { status: 200, headers: { ...h, 'Content-Type': 'application/json' } }) : json({ error: 'empty' }, 404, h);
    }

    if (req.method === 'PUT') {
      const text = await readBody(req);
      if (text === null) return json({ error: 'too big' }, 413, h);
      let incoming;
      try { incoming = JSON.parse(text); } catch (_) { return json({ error: 'bad json' }, 400, h); }
      if (!looksRight(incoming)) return json({ error: 'not an Episode Picker backup' }, 400, h);

      const { value: storedText, metadata } = await env.SYNC.getWithMetadata(key);
      let stored = null;
      try { stored = storedText ? JSON.parse(storedText) : null; } catch (_) { stored = null; }
      const result = stored ? merge(stored, incoming) : merge(null, incoming);
      const changed = !stored || !sameContent(stored, result);
      const now = Math.floor(Date.now() / 1000);
      // records from before expiry existed have no date, so they get one the next time their owner syncs
      const renew = !(metadata && now - metadata.at < RENEW_DAYS * DAY);
      if (changed || renew) {
        const record = JSON.stringify(result);
        // merging can only add up to more than one body's worth, so the total has the same limit
        if (changed && new TextEncoder().encode(record).length > MAX_BYTES) return json({ error: 'too big' }, 413, h);
        // a renewal that's over the limit waits for a later sync; a change is refused, and the app sends it again
        if (await over(env.WRITES, req)) return changed ? slowDown() : json(result, 200, h);
        try { await env.SYNC.put(key, record, { expirationTtl: KEEP_DAYS * DAY, metadata: { at: now } }); }
        catch (_) { if (changed) return json({ error: 'busy' }, 429, { ...h, 'Retry-After': '2' }); } // KV: 1 write/s per key, 1,000 writes/day on the free plan. A missed renewal just waits for the next sync.
      }
      return json(result, 200, h);
    }

    return json({ error: 'method' }, 405, { ...h, 'Allow': 'GET, PUT, OPTIONS' });
  },
};
