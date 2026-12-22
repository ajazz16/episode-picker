// Episode Picker automatic sync: keeps one person's devices in step through the sync Worker (tools/sync-worker).
// Off until someone turns it on. Each person has one sync code (128 random bits); it's the only secret, nobody signs in.
// Every sync: date what changed here since last time (EpisodeSync.stamp), send it, the Worker merges it with what
// the other devices sent (EpisodeSync.merge), and this device takes the result unless something changed meanwhile.
// Added shows travel as id, name and colour; a device that doesn't have one gets its episodes from TVmaze.
(() => {
  'use strict';
  const S = window.EpisodeSync;
  // The deployed Worker (tools/sync-worker). With no address the Automatic sync card stays hidden.
  const DEFAULT_URL = 'https://episode-picker-sync.ajazz16.workers.dev';
  const KEY = 'episode-picker-sync-v1'; // { code, saved, sync, seen, last, error }
  const DEBOUNCE = 4000, EVERY = 5 * 60 * 1000, TIMEOUT = 15000;
  const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
  const clone = v => JSON.parse(JSON.stringify(v));
  const url = () => String(window.EP_SYNC_URL ?? DEFAULT_URL).replace(/\/+$/, '');

  let ctx = null, timer = 0, every = 0, running = null, again = false;
  const listeners = new Set();
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (_) { return null; } };
  const write = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); return true; } catch (_) { return false; } };
  const emit = () => listeners.forEach(f => { try { f(status()); } catch (_) {} });

  const lean = custom => {
    const c = {};
    for (const [slug, s] of Object.entries(custom || {})) c[slug] = { tvmaze: s.tvmaze, name: s.name, color: s.color };
    return clone(c);
  };
  const view = () => ({ state: clone(ctx.state), custom: lean(ctx.custom) });
  const newCode = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  function status() {
    const r = read();
    return { available: !!url(), on: !!(r && r.code), code: r && r.code, saved: !!(r && r.saved !== false), last: r && r.last, error: r && r.error, busy: !!running };
  }

  async function call(method, code, body) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), TIMEOUT);
    try {
      const res = await fetch(`${url()}/v1/s/${code}`, {
        method, signal: ac.signal, cache: 'no-store',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 404 && method === 'GET') return null;
      if (!res.ok) throw new Error(res.status === 429 ? 'busy' : 'server');
      return await res.json();
    } finally { clearTimeout(t); }
  }

  // The result as this device's state + full custom shows. Shows it doesn't have yet come from TVmaze;
  // one that can't be fetched now is left out and tried again next sync (the server keeps it either way).
  async function toLocal(result) {
    const B = await ctx.loadBackup();
    const inc = B.normalize({ ...result, custom: {} });
    const custom = {};
    const C = window.EPClean;
    for (const [slug, sent] of Object.entries(result.custom || {})) {
      if (!C.slug(slug) || !C.isObj(sent) || !Number.isSafeInteger(sent.tvmaze) || sent.tvmaze < 1) continue;
      // whoever has the code can write anything here, so only a plain name and a real colour are taken
      const c = { tvmaze: sent.tvmaze, name: typeof sent.name === 'string' && sent.name.trim() ? sent.name : '', color: C.color(sent.color) };
      const mine = ctx.custom[slug];
      if (mine && mine.tvmaze === c.tvmaze) { custom[slug] = { ...mine, name: c.name || mine.name, color: c.color || mine.color }; continue; }
      try {
        const fresh = await ctx.fetchFromTVmaze(c.tvmaze);
        custom[slug] = { ...fresh, slug, name: c.name || fresh.name, color: c.color || fresh.color };
      } catch (_) {}
    }
    return { state: inc.state, custom };
  }

  async function run() {
    const r = read();
    if (!r || !r.code || !url()) return;
    // 1. date this device's changes
    const now = Date.now();
    const here = view();
    r.sync = S.stamp(r.sync, r.seen, here.state, here.custom, now);
    r.seen = here;
    write(r);
    // 2. send them; the Worker answers with everything merged
    const mine = { app: 'episode-picker', version: 2, exported: new Date(now).toISOString(), state: here.state, custom: here.custom, sync: r.sync };
    let result;
    try { result = await call('PUT', r.code, mine); }
    catch (err) {
      const r2 = read(); if (r2) { r2.error = navigator.onLine === false ? 'offline' : err && err.message === 'busy' ? 'busy' : 'failed'; write(r2); }
      return;
    }
    // 3. take it, unless this device changed again while we waited (then the next sync merges both)
    const r3 = read();
    if (!r3 || r3.code !== r.code) return; // turned off meanwhile
    if (JSON.stringify(view()) !== JSON.stringify(here)) { again = true; return; }
    if (!S.sameContent(result, mine)) {
      let local;
      try { local = await toLocal(result); } catch (_) { r3.error = 'failed'; write(r3); return; }
      if (JSON.stringify(view()) !== JSON.stringify(here)) { again = true; return; }
      if (!ctx.commit(local.state, local.custom, { fromSync: true })) { r3.error = 'storage'; write(r3); return; }
      r3.seen = view();
      ctx.applied();
    }
    r3.sync = S.cleanSync(result.sync);
    r3.last = new Date().toISOString();
    delete r3.error;
    write(r3);
  }

  function syncNow() {
    if (running) { again = true; return running; }
    clearTimeout(timer);
    running = run().catch(() => {}).finally(() => {
      running = null; emit();
      if (again) { again = false; timer = setTimeout(syncNow, 1000); }
    });
    emit();
    return running;
  }

  // something was saved on this device
  function changed(opts) {
    if (opts && opts.fromSync) return;
    if (!status().on) return;
    clearTimeout(timer);
    timer = setTimeout(syncNow, DEBOUNCE);
  }

  function start() {
    clearInterval(every);
    if (!status().on || !status().available) return;
    every = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, EVERY);
    syncNow();
  }

  // Turn on: with a code from another device, or a new one. Nothing here is dated yet, so the first sync is a plain merge.
  // A new code starts unsaved: the app asks the person to put it in their password manager until they say they have.
  function turnOn(code) {
    if (code && !CODE_RE.test(code)) return false;
    if (!write({ code: code || newCode(), saved: !!code, sync: S.emptySync(), seen: null, last: null })) return false;
    start();
    return true;
  }
  function markSaved() { const r = read(); if (r) { r.saved = true; write(r); emit(); } }
  // A pasted code or a whole sync link -> the code, or null
  function codeFrom(text) {
    const t = String(text || '').trim();
    const m = /#\/sync\/([^\s?#]+)/.exec(t);
    let c = m ? m[1] : t;
    try { c = decodeURIComponent(c); } catch (_) { return null; }
    c = c.replace(/\s+/g, ''); // the app shows the code in groups of four
    return CODE_RE.test(c) ? c : null;
  }
  function turnOff() { clearInterval(every); clearTimeout(timer); write(null); emit(); }

  // ---------- passkey: a place to keep the sync code ----------
  // The passkey isn't a sign-in. Its user id is MARK + the code's 16 bytes, and the browser hands that id back
  // (userHandle) after Face ID or the device passcode. Nothing is checked by a server, so the challenge is just
  // random bytes. Passkeys belong to this host, and iCloud Keychain or the browser's password manager syncs them.
  const MARK = [0x45, 0x50, 0x01]; // "EP", version 1
  const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const passkeyName = code => `Episode Picker sync ${code.slice(0, 4)}`; // matches the first group of the code on screen
  const canPasskey = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  // Resolves 'saved', 'cancelled' (the person closed the sheet: say nothing) or 'failed'
  async function saveToPasskey() {
    const r = read();
    if (!r || !r.code || !canPasskey()) return 'failed';
    try {
      await navigator.credentials.create({ publicKey: {
        rp: { name: 'Episode Picker' },
        user: { id: new Uint8Array([...MARK, ...unb64u(r.code)]), name: passkeyName(r.code), displayName: passkeyName(r.code) },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none', timeout: 120000,
      } });
      markSaved();
      return 'saved';
    } catch (e) { return e && e.name === 'NotAllowedError' ? 'cancelled' : 'failed'; }
  }
  // Resolves { code }, { cancelled: true } or { failed: true }; a passkey that isn't ours counts as failed
  async function codeFromPasskey() {
    if (!canPasskey()) return { failed: true };
    try {
      const cred = await navigator.credentials.get({ publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [], userVerification: 'required', timeout: 120000,
      } });
      const id = cred && cred.response && cred.response.userHandle && new Uint8Array(cred.response.userHandle);
      if (!id || id.length !== MARK.length + 16 || MARK.some((b, i) => id[i] !== b)) return { failed: true };
      const code = b64u(id.slice(MARK.length));
      return CODE_RE.test(code) ? { code } : { failed: true };
    } catch (e) { return e && e.name === 'NotAllowedError' ? { cancelled: true } : { failed: true }; }
  }
  const linkFor = code => `${location.origin}${location.pathname}#/sync/${code}`;

  function init(c) {
    if (ctx) return;
    ctx = c;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && status().on) syncNow(); });
    window.addEventListener('online', () => { if (status().on) syncNow(); });
    start();
  }

  window.EPAutoSync = { init, changed, syncNow, turnOn, turnOff, markSaved, codeFrom, status, linkFor, canPasskey, saveToPasskey, codeFromPasskey, onChange: f => { listeners.add(f); return () => listeners.delete(f); }, CODE_RE };
})();
