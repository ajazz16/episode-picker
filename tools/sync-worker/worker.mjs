// Episode Picker sync Worker (Cloudflare Workers free plan + one KV namespace bound as SYNC).
// One record per sync code. No accounts: the code is the secret, 128 random bits, made on the device.
//   GET  /v1/s/<code>  -> 200 stored backup, or 404 if nothing is stored yet
//   PUT  /v1/s/<code>  -> merges the sent backup into the stored one, stores it if anything changed, returns the result
// The merge is the app's own (sync-merge.js), so the server and every device agree on who wins.
import '../../sync-merge.js';

const { merge, sameContent } = globalThis.EpisodeSync;
const CODE = /^[A-Za-z0-9_-]{22}$/;
const MAX_BYTES = 256 * 1024;
const DEFAULT_ORIGINS = 'https://ajazz16.github.io,https://episode-picker.ajazz16.workers.dev,https://episodes.alexzarnoski.com';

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

    if (req.method === 'GET') {
      const stored = await env.SYNC.get(key);
      return stored ? new Response(stored, { status: 200, headers: { ...h, 'Content-Type': 'application/json' } }) : json({ error: 'empty' }, 404, h);
    }

    if (req.method === 'PUT') {
      const text = await req.text();
      if (text.length > MAX_BYTES) return json({ error: 'too big' }, 413, h);
      let incoming;
      try { incoming = JSON.parse(text); } catch (_) { return json({ error: 'bad json' }, 400, h); }
      if (!looksRight(incoming)) return json({ error: 'not an Episode Picker backup' }, 400, h);

      const storedText = await env.SYNC.get(key);
      let stored = null;
      try { stored = storedText ? JSON.parse(storedText) : null; } catch (_) { stored = null; }
      const result = stored ? merge(stored, incoming) : merge(null, incoming);
      if (!stored || !sameContent(stored, result)) {
        try { await env.SYNC.put(key, JSON.stringify(result)); }
        catch (_) { return json({ error: 'busy' }, 429, { ...h, 'Retry-After': '2' }); } // KV: 1 write/s per key, 1,000 writes/day on the free plan
      }
      return json(result, 200, h);
    }

    return json({ error: 'method' }, 405, { ...h, 'Allow': 'GET, PUT, OPTIONS' });
  },
};
