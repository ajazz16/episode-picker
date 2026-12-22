// Episode Picker backup + sync: one versioned backup format, used by the backup file, the sync link
// and (later) automatic sync. Loaded on demand by app.js for #/backup and #/import/<code>.
//
// Format, version 1 (JSON):
//   { app: "episode-picker", version: 1, exported: "<ISO date>",
//     state:  the whole "episode-picker-v2" object: { shows: { slug: { watched, seasons, skipWatched, ... } }, pickFrom, orders, ... },
//     custom: shows added from TVmaze: { slug: { tvmaze, name, color, ...and in files, the full show with its episodes } } }
// A show's `watched` is either a list of episode keys (["3x9", "totoro", ...]) or, in sync links, packed:
//   { n: [13, 0, 22], b: "<base64url bitset>", x: ["<other keys>"] }: n[i] is how many bits season i+1 gets
//   (its highest watched episode number), and the bitset runs season by season, bit e-1 meaning "SxE" is watched.
//   Packing goes by episode key, not list position, so episodes added to a show later can't shift anyone's marks.
//   Film ids go in h, 3 bytes each: a 24-bit hash of the id (FNV-1a), matched against the film list on the device
//   that opens the link (both read the same show files). Ids whose hash isn't unique in the list, or that aren't in it, travel as they are in x.
// Unknown settings (in `state`) are kept as they are, so a newer app's settings survive a round trip through an older one.
// Added shows (`custom`) are the opposite: they are rebuilt from the known fields with their types checked (EPClean in
// app.js), because their text ends up on the page and a file or link can come from anyone.
//
// Version 2 is what automatic sync sends (autosync.js, sync-merge.js): version 1 plus `sync`, the change clocks.
// Files and links are still written as version 1, so a device that hasn't updated yet can read them.
(() => {
  'use strict';
  const APP = 'episode-picker', VERSION = 1, READS = 2;
  const MAX_FILE = 20 * 1024 * 1024;
  const KEY_RE = /^[A-Za-z0-9._-]{1,120}$/;
  const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  class BackupError extends Error {}
  const bad = msg => new BackupError(msg);
  const NOT_OURS = 'That isn’t an Episode Picker backup. Choose a file saved from this screen.';

  // ---------- make a backup ----------
  // full: custom shows keep their episode lists (files, so a restore works offline). Links carry only id, name and colour.
  function snapshot(state, custom, { full = true } = {}) {
    const c = {};
    for (const [slug, s] of Object.entries(custom)) c[slug] = full ? clone(s) : { tvmaze: s.tvmaze, name: s.name, color: s.color };
    return { app: APP, version: VERSION, exported: new Date().toISOString(), state: clone(state), custom: c };
  }

  // ---------- pack watched marks ----------
  const b64url = bytes => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const unb64url = str => {
    if (!/^[A-Za-z0-9_-]*$/.test(str)) throw bad('That link is damaged. Copy the whole link and try again.');
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  };
  const MAX_S = 200, MAX_E = 2000;
  const hash24 = id => { let h = 0x811c9dc5; for (const c of new TextEncoder().encode(id)) h = Math.imul(h ^ c, 16777619) >>> 0; return h & 0xffffff; };
  // hash -> id for the ids in a film list whose hash nobody else in the list shares
  const hashTable = ids => {
    const t = new Map(), dup = new Set();
    for (const id of new Set(ids)) { const h = hash24(id); if (t.has(h)) dup.add(h); else t.set(h, id); }
    dup.forEach(h => t.delete(h));
    return t;
  };
  // known: the ids in this show's film list (or nothing), so film marks can travel as hashes
  function packWatched(list, known) {
    const table = known && known.length ? hashTable(known) : new Map();
    const hashed = [];
    const bySeason = new Map(), x = [];
    for (const k of list) {
      const m = /^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(k);
      if (m && +m[1] <= MAX_S && +m[2] <= MAX_E) { if (!bySeason.has(+m[1])) bySeason.set(+m[1], []); bySeason.get(+m[1]).push(+m[2]); }
      else if (table.get(hash24(k)) === k) hashed.push(hash24(k));
      else x.push(k);
    }
    const out = {};
    if (bySeason.size) {
      const n = [];
      for (let s = 1; s <= Math.max(...bySeason.keys()); s++) n.push(bySeason.has(s) ? Math.max(...bySeason.get(s)) : 0);
      const bytes = new Uint8Array(Math.ceil(n.reduce((a, c) => a + c, 0) / 8));
      let off = 0;
      n.forEach((len, i) => { (bySeason.get(i + 1) || []).forEach(e => { const bit = off + e - 1; bytes[bit >> 3] |= 1 << (bit & 7); }); off += len; });
      out.n = n; out.b = b64url(bytes);
    }
    if (hashed.length) {
      const bytes = new Uint8Array(hashed.length * 3);
      hashed.forEach((h, i) => { bytes[i * 3] = h >> 16; bytes[i * 3 + 1] = (h >> 8) & 255; bytes[i * 3 + 2] = h & 255; });
      out.h = b64url(bytes);
    }
    if (x.length) out.x = x;
    return out;
  }
  // Turns h back into ids, using this device's film list. Returns how many couldn't be matched.
  async function unhash(obj, listFor) {
    let lost = 0;
    for (const [slug, s] of Object.entries(isObj(obj) && isObj(obj.state) && isObj(obj.state.shows) ? obj.state.shows : {})) {
      const w = isObj(s) && s.watched;
      if (!isObj(w) || w.h === undefined) continue;
      if (typeof w.h !== 'string') throw bad(NOT_OURS);
      const bytes = unb64url(w.h);
      let table = new Map();
      try { table = hashTable(listFor ? await listFor(slug) : []); } catch (_) {}
      const found = [];
      for (let i = 0; i + 2 < bytes.length; i += 3) {
        const id = table.get((bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]);
        if (id) found.push(id); else lost++;
      }
      if (w.x !== undefined && !Array.isArray(w.x)) throw bad(NOT_OURS);
      w.x = (w.x || []).concat(found);
      delete w.h;
    }
    return lost;
  }
  function unpackWatched(w) {
    if (Array.isArray(w)) return w;
    if (!isObj(w)) throw bad(NOT_OURS);
    const out = [];
    if (w.n !== undefined) {
      if (!Array.isArray(w.n) || w.n.length > MAX_S || !w.n.every(c => Number.isInteger(c) && c >= 0 && c <= MAX_E) || typeof w.b !== 'string') throw bad(NOT_OURS);
      const bytes = unb64url(w.b);
      if (bytes.length * 8 < w.n.reduce((a, c) => a + c, 0)) throw bad(NOT_OURS);
      let off = 0;
      w.n.forEach((len, i) => { for (let e = 1; e <= len; e++) { const bit = off + e - 1; if (bytes[bit >> 3] & (1 << (bit & 7))) out.push(`${i + 1}x${e}`); } off += len; });
    }
    if (w.x !== undefined && !Array.isArray(w.x)) throw bad(NOT_OURS);
    return out.concat(w.x || []);
  }
  // Links leave out settings that are at their defaults and shows with nothing in them.
  async function compact(backup, listFor) {
    const b = clone(backup);
    for (const [slug, s] of Object.entries(b.state.shows || {})) {
      if (Array.isArray(s.watched)) {
        let known = null;
        if (listFor && s.watched.some(k => !/^\d+x\d+$/.test(k))) try { known = await listFor(slug); } catch (_) {}
        s.watched = packWatched(s.watched, known);
      }
      for (const [k, v] of Object.entries(s)) if (v === null || v === false || (isObj(v) && !Object.keys(v).length)) delete s[k];
      if (!Object.keys(s).length) delete b.state.shows[slug];
    }
    for (const [k, o] of Object.entries(b.state.orders || {})) if (isObj(o) && o.filter === 'all' && Object.keys(o).length === 1) delete b.state.orders[k];
    if (b.state.orders && !Object.keys(b.state.orders).length) delete b.state.orders;
    if (b.state.pickFrom === 'all') delete b.state.pickFrom;
    delete b.state.migratedV1;
    return b;
  }

  // ---------- sync code: compressed, URL-safe ----------
  // "1" + base64url(deflate-raw(JSON)); "0" + base64url(JSON) where CompressionStream is missing.
  const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  // listFor(slug) -> the film ids in that show's list (optional; without it film ids travel whole)
  async function toCode(backup, listFor) {
    const json = new TextEncoder().encode(JSON.stringify(await compact(backup, listFor)));
    if (!canZip) return '0' + b64url(json);
    return '1' + b64url(await pipe(json, new CompressionStream('deflate-raw')));
  }
  async function fromCode(code, listFor) {
    code = decodeURIComponent(String(code || '').trim());
    const kind = code[0], body = code.slice(1);
    if (!body || (kind !== '0' && kind !== '1')) throw bad('That link is damaged. Copy the whole link and try again.');
    let bytes = unb64url(body);
    if (kind === '1') {
      if (!canZip) throw bad('This browser can’t open sync links. Update iOS or your browser, or use a backup file instead.');
      try { bytes = await pipe(bytes, new DecompressionStream('deflate-raw')); } catch (_) { throw bad('That link is damaged. Copy the whole link and try again.'); }
    }
    let obj;
    try { obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch (_) { throw bad('That link is damaged. Copy the whole link and try again.'); }
    if (!isObj(obj) || obj.app !== APP) throw bad('That link is damaged. Copy the whole link and try again.');
    const lost = await unhash(obj, listFor);
    return { ...normalize(obj), lost };
  }

  // ---------- check a backup ----------
  // Returns a clean { exported, state, custom } or throws a BackupError with a message for people.
  function normalize(obj) {
    if (!isObj(obj) || obj.app !== APP) throw bad(NOT_OURS);
    if (!Number.isInteger(obj.version) || obj.version < 1) throw bad(NOT_OURS);
    if (obj.version > READS) throw bad('This backup is from a newer version of Episode Picker. Close and reopen the app to update it, then try again.');
    const st = obj.state;
    if (!isObj(st) || !isObj(st.shows)) throw bad(NOT_OURS);
    const shows = {};
    for (const [slug, s] of Object.entries(st.shows)) {
      if (!SLUG_RE.test(slug) || !isObj(s)) throw bad(NOT_OURS);
      const watched = unpackWatched(s.watched === undefined ? [] : s.watched);
      if (!watched.every(k => typeof k === 'string' && KEY_RE.test(k))) throw bad(NOT_OURS);
      if (s.seasons != null && !(Array.isArray(s.seasons) && s.seasons.every(Number.isInteger))) throw bad(NOT_OURS);
      shows[slug] = { ...s, watched: [...new Set(watched)] };
      if (!('seasons' in s)) shows[slug].seasons = null;
      if (!('skipWatched' in s)) shows[slug].skipWatched = false;
    }
    const state = { ...st, shows };
    if (typeof state.pickFrom !== 'string') state.pickFrom = 'all';
    if (state.orders !== undefined && !isObj(state.orders)) throw bad(NOT_OURS);
    const custom = {};
    if (obj.custom !== undefined && !isObj(obj.custom)) throw bad(NOT_OURS);
    for (const [slug, c] of Object.entries(obj.custom || {})) {
      if (!SLUG_RE.test(slug) || !isObj(c) || !Number.isInteger(c.tvmaze) || c.tvmaze < 1 || typeof c.name !== 'string' || !c.name.trim()) throw bad(NOT_OURS);
      if (c.episodes !== undefined && !(Array.isArray(c.episodes) && c.episodes.every(e => isObj(e) && Number.isInteger(e.s) && Number.isInteger(e.e) && typeof e.title === 'string'))) throw bad(NOT_OURS);
      custom[slug] = window.EPClean.show(slug, c);
      if (!custom[slug]) throw bad(NOT_OURS);
    }
    const exported = typeof obj.exported === 'string' && !isNaN(Date.parse(obj.exported)) ? obj.exported : null;
    return isObj(obj.sync) ? { exported, state, custom, sync: obj.sync } : { exported, state, custom };
  }

  // ---------- merge / replace ----------
  // Merge: every watched mark from both, this device's settings win, shows only in the backup come along whole.
  function merged(local, localCustom, inc) {
    const state = clone(local), custom = clone(localCustom);
    state.shows ||= {};
    let added = 0;
    for (const [slug, s] of Object.entries(inc.state.shows)) {
      const mine = state.shows[slug];
      if (!mine) { state.shows[slug] = clone(s); added += s.watched.length; continue; }
      const have = new Set(mine.watched || []);
      const extra = s.watched.filter(k => !have.has(k));
      mine.watched = [...(mine.watched || []), ...extra];
      added += extra.length;
    }
    for (const [k, o] of Object.entries(inc.state.orders || {})) (state.orders ||= {})[k] ??= clone(o);
    const newShows = [];
    for (const [slug, c] of Object.entries(inc.custom)) if (!custom[slug]) { custom[slug] = clone(c); newShows.push(slug); }
    return { state, custom, added, newShows };
  }
  // Replace: the device ends up exactly like the backup. Shows already here keep their episode list if the backup has none.
  function replaced(localCustom, inc) {
    const custom = {};
    for (const [slug, c] of Object.entries(inc.custom)) custom[slug] = c.episodes ? clone(c) : localCustom[slug] ? { ...clone(localCustom[slug]), name: c.name, color: c.color || localCustom[slug].color } : clone(c);
    return { state: clone(inc.state), custom, newShows: Object.keys(custom).filter(s => !custom[s].episodes) };
  }

  // ---------- the screens ----------
  const fmtNum = n => n.toLocaleString('en-US');
  const watchedTotal = st => Object.values(st.shows || {}).reduce((a, s) => a + ((s && s.watched) || []).length, 0);
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const coarse = () => matchMedia('(pointer: coarse)').matches;
  const filmIds = ctx => slug => ctx.loadShow(slug).then(sh => sh.episodes.map(e => e.id).filter(Boolean));
  const copyText = async text => {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      const ok = document.execCommand && document.execCommand('copy'); t.remove();
      return !!ok;
    }
  };
  const ago = iso => {
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    if (!(s >= 0)) return 'just now';
    if (s < 45) return 'just now';
    if (s < 90 * 60) return `${Math.max(1, Math.round(s / 60))} min ago`;
    if (s < 36 * 3600) return `${Math.round(s / 3600)} hr ago`;
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  const SYNC_ERR = { offline: 'You’re offline. It’ll sync when you’re back online.', busy: 'The sync server is busy. It’ll try again shortly.',
    failed: 'Couldn’t reach the sync server. It’ll try again shortly.', storage: 'This device is out of storage space, so the latest changes couldn’t be saved here.' };

  // ---------- automatic sync card ----------
  const grouped = code => (String(code || '').match(/.{1,4}/g) || []).join(' ');
  const appAddress = () => `${location.host}${location.pathname}`.replace(/\/index\.html$/, '/');
  function syncCard(ctx) {
    const { esc } = ctx;
    const A = window.EPAutoSync, st = A && A.status();
    if (!st || !st.available) return '';
    const pk = A.canPasskey();
    if (!st.on) return `
      <section class="card backup" aria-labelledby="syncHead">
        <h2 id="syncHead">Automatic sync</h2>
        <p>Keep your phone and computer in step on their own: mark an episode on one and it’s marked on the others. Turn it on here, then open your sync link on each of your other devices.</p>
        <div class="btn-row"><button class="pick-btn small" id="syncOnBtn" type="button">Turn on automatic sync</button></div>
        <form class="code-form" id="codeForm" autocomplete="on">
          <label for="codeInput">Already have a sync code? Paste it, or your sync link, to get your watched list back on this device.</label>
          <input type="text" name="username" value="Episode Picker sync" autocomplete="username" class="sr" tabindex="-1" aria-hidden="true">
          <div class="code-row">
            <input class="search" type="password" id="codeInput" name="password" autocomplete="current-password" placeholder="Sync code or link" spellcheck="false" autocapitalize="off">
            <button class="ghost" id="codeBtn" type="submit">Use code</button>
          </div>
        </form>
        ${pk ? `<div class="btn-row"><button class="ghost" id="passkeyUseBtn" type="button">Use a passkey instead</button></div>` : ''}
      </section>`;
    const tip = `Save it like a password: website <b>${esc(appAddress())}</b>, user name <b>Episode Picker sync</b>, and the code as the password.`;
    if (!st.saved) return `
      <section class="card backup save-step" aria-labelledby="syncHead">
        <h2 id="syncHead">Save your sync code</h2>
        <p>This code is the key to your watched list. If this device is lost or its browser data is cleared, you’ll need it to get everything back.
        ${pk ? 'Save it to a passkey, and on a new device Face ID or your passcode brings it back. Or save it in' : 'Save it now in'} Passwords, 1Password, Bitwarden or wherever you keep your passwords.</p>
        <div class="sync-code" id="syncCode" aria-label="Your sync code">${esc(grouped(st.code))}</div>
        <div class="btn-row">
          <button class="ghost" id="copyCodeBtn" type="button">Copy code</button>
          <button class="ghost" id="syncCopyBtn" type="button">Copy sync link</button>
        </div>
        <p class="tip">${tip} Automatic sync is already on.</p>
        <div class="btn-row">
          ${pk ? '<button class="pick-btn small" id="passkeySaveBtn" type="button">Save to a passkey</button>' : ''}
          <button class="${pk ? 'ghost' : 'pick-btn small'}" id="savedBtn" type="button">I’ve saved it</button>
        </div>
      </section>`;
    return `
      <section class="card backup" aria-labelledby="syncHead">
        <h2 id="syncHead">Automatic sync is on</h2>
        <div class="pool" id="syncStatus" role="status"></div>
        <p>To add another of your devices, open this link on it or scan the code with its camera. Keep it to yourself: anyone with it can see and change your watched list.</p>
        <div class="qr" id="syncQr"></div>
        <div class="code-line"><span>Your sync code</span> <span class="sync-code small" id="syncCode">${esc(grouped(st.code))}</span></div>
        <div class="btn-row">
          <button class="pick-btn small" id="syncCopyBtn" type="button">Copy sync link</button>
          <button class="ghost" id="copyCodeBtn" type="button">Copy code</button>
          <button class="ghost" id="syncNowBtn" type="button">Sync now</button>
          ${pk ? '<button class="ghost" id="passkeySaveBtn" type="button">Save to a passkey</button>' : ''}
          <button class="ghost" id="syncOffBtn" type="button">Turn off here</button>
        </div>
      </section>`;
  }
  function wireSync(ctx) {
    const { $ } = ctx, A = window.EPAutoSync;
    if (!A) return;
    if ($('#syncOnBtn')) $('#syncOnBtn').addEventListener('click', () => {
      if (!A.turnOn()) { ctx.toast('Couldn’t turn on sync: this device is out of storage space.'); return; }
      ctx.route();
    });
    if ($('#codeForm')) $('#codeForm').addEventListener('submit', ev => {
      ev.preventDefault();
      const code = A.codeFrom($('#codeInput').value);
      if (!code) { ctx.toast('That isn’t a sync code. It’s 22 letters, numbers, - or _, or a link with #/sync/ in it.'); return; }
      location.hash = `#/sync/${code}`;
    });
    // Passkey: restore goes through the usual "Turn on automatic sync?" screen, so nothing changes without a tap
    if ($('#passkeyUseBtn')) $('#passkeyUseBtn').addEventListener('click', async () => {
      const r = await A.codeFromPasskey();
      if (r.code) location.hash = `#/sync/${r.code}`;
      else if (!r.cancelled) ctx.toast('That passkey didn’t have a sync code. Paste your code or open your sync link instead.');
    });
    if ($('#passkeySaveBtn')) $('#passkeySaveBtn').addEventListener('click', async () => {
      const r = await A.saveToPasskey();
      if (r === 'saved') { ctx.toast('Saved to a passkey. On a new device, choose Use a passkey instead.'); ctx.route(); }
      else if (r === 'failed') ctx.toast('Couldn’t save a passkey on this device. Copy the code into your passwords instead.');
    });
    const st = A.status();
    if (!st.on) return;
    const link = A.linkFor(st.code);
    $('#copyCodeBtn').addEventListener('click', async () => ctx.toast(await copyText(st.code) ? 'Sync code copied' : 'Couldn’t copy. Select the code and copy it instead.'));
    $('#syncCopyBtn').addEventListener('click', async () => ctx.toast(await copyText(link) ? 'Sync link copied' : 'Couldn’t copy the link.'));
    if ($('#savedBtn')) {
      $('#savedBtn').addEventListener('click', () => { A.markSaved(); ctx.toast('Great. Now open your sync link on your other devices.'); ctx.route(); });
      return;
    }
    const svg = window.QR ? window.QR.svg(link, { label: 'QR code for your automatic sync link' }) : '';
    $('#syncQr').innerHTML = svg || '';
    $('#syncQr').classList.toggle('has-code', !!svg);
    const show = s => {
      const el = $('#syncStatus');
      if (!el) return false;
      el.textContent = s.busy ? 'Syncing...' : s.error ? SYNC_ERR[s.error] || SYNC_ERR.failed : s.last ? `Synced ${ago(s.last)}` : 'Waiting to sync...';
      return true;
    };
    show(A.status());
    const off = A.onChange(s => { if (!show(s)) off(); });
    const tick = setInterval(() => { if (!show(A.status())) clearInterval(tick); }, 30000);
    $('#syncNowBtn').addEventListener('click', () => A.syncNow());
    $('#syncOffBtn').addEventListener('click', () => {
      if (!confirm('Turn off automatic sync on this device? Your watched marks stay here, and your other devices keep syncing with each other.')) return;
      A.turnOff();
      ctx.toast('Automatic sync is off on this device');
      ctx.route();
    });
  }

  // #/sync/<code>: join this device to someone's automatic sync
  function renderJoin(ctx, code) {
    const { $, esc } = ctx, A = window.EPAutoSync;
    ctx.setTheme(ctx.DEFAULT_ACCENT);
    ctx.setBar('Backup & sync', 'Automatic sync', true);
    history.replaceState(null, '', `${location.pathname}${location.search}#/backup`);
    code = decodeURIComponent(String(code || '').trim());
    const st = A && A.status();
    const fail = msg => {
      ctx.view().innerHTML = `<section class="card backup"><h2>That sync link didn’t work</h2><p>${esc(msg)}</p>
        <div class="btn-row"><button class="ghost" id="cancelBtn" type="button">Backup & sync</button><a class="ghost" href="#/">Back to your shows</a></div></section>`;
      $('#cancelBtn').addEventListener('click', () => toBackup(ctx));
    };
    if (!st || !st.available) return fail('Automatic sync isn’t set up in this version of the app yet.');
    if (!A.CODE_RE.test(code)) return fail('That link is damaged. Copy the whole link and try again.');
    if (st.on && st.code === code) { ctx.toast('This device is already syncing with that link'); return toBackup(ctx); }
    ctx.view().innerHTML = `
      <section class="card backup" aria-labelledby="joinHead">
        <h2 id="joinHead">Turn on automatic sync?</h2>
        <p>This device will keep in step with your other devices from now on. Watched marks already here are combined with theirs, and nothing is lost.
        After that, marking or unmarking an episode on any of them does the same everywhere.</p>
        ${st.on ? '<p><b>This device already syncs with a different link.</b> It will switch to this one.</p>' : ''}
        <div class="btn-row">
          <button class="pick-btn small" id="joinBtn" type="button">Turn on</button>
          <button class="ghost" id="cancelBtn" type="button">Cancel</button>
        </div>
      </section>`;
    $('#cancelBtn').addEventListener('click', () => toBackup(ctx));
    $('#joinBtn').addEventListener('click', () => {
      if (!A.turnOn(code)) { ctx.toast('Couldn’t turn on sync: this device is out of storage space.'); return; }
      ctx.toast('Automatic sync is on');
      toBackup(ctx);
    });
  }

  // the confirm screens sit on #/backup already, so going "back" there means re-rendering, not a hash change
  const toBackup = ctx => { if (location.hash === '#/backup') ctx.route(); else location.hash = '#/backup'; };

  // #/backup
  async function renderScreen(ctx) {
    const { $, esc, view } = ctx;
    ctx.setTheme(ctx.DEFAULT_ACCENT);
    ctx.setBar('Backup & sync', 'Your watched marks, saved and shared', true);
    const nShows = Object.values(ctx.state.shows).filter(s => (s.watched || []).length).length;
    const nCustom = Object.keys(ctx.custom).length;
    const tally = [`${fmtNum(watchedTotal(ctx.state))} watched across ${nShows} show${nShows === 1 ? '' : 's'}`, nCustom && `${nCustom} added show${nCustom === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    const syncOn = !!(window.EPAutoSync && window.EPAutoSync.status().on);
    view().innerHTML = `${syncCard(ctx)}
      <section class="card backup" aria-labelledby="fileHead">
        <h2 id="fileHead">Backup file</h2>
        <p>Save your watched marks, settings and the shows you added to a file. Keep it in Files or iCloud Drive, and restore it here if this browser is ever cleared.</p>
        <div class="pool">On this device: ${esc(tally)}</div>
        <div class="btn-row">
          <button class="pick-btn small" id="exportBtn" type="button">Save backup file</button>
          <label class="ghost file-btn" for="importFile">Restore from file<input type="file" id="importFile" accept=".json,application/json" class="sr"></label>
        </div>
      </section>
      <section class="card backup" aria-labelledby="linkHead">
        <h2 id="linkHead">Move to another device</h2>
        <p>Open this link on your other phone or computer, or scan the code with its camera. It shows what’s inside and asks before changing anything.</p>
        <div class="qr" id="qr"><div class="status">Making your link...</div></div>
        <div class="btn-row">
          <button class="pick-btn small" id="copyBtn" type="button" disabled>Copy link</button>
          ${navigator.share ? '<button class="ghost" id="shareBtn" type="button" disabled>Share link</button>' : ''}
        </div>
        <div class="pool" id="linkInfo"></div>
      </section>
      <p class="note">${syncOn ? 'With automatic sync on, your watched marks, settings and the names of shows you added are kept on the sync server under your sync code, so your devices can share them. Nothing else is sent.'
        : 'Your data never leaves this device except in the file or link you make.'} The link carries everything after the #,
      which browsers don’t send to any server, but anyone you give it to can see your watched list.
      A link brings shows you added by name: the other device gets their episode lists from TVmaze again.</p>`;

    wireSync(ctx);

    // export file: share sheet on phones (straight to Files / iCloud Drive), download everywhere else
    $('#exportBtn').addEventListener('click', async () => {
      const name = `episode-picker-backup-${today()}.json`;
      const blob = new Blob([JSON.stringify(snapshot(ctx.state, ctx.custom), null, 1)], { type: 'application/json' });
      const file = new File([blob], name, { type: 'application/json' });
      if (coarse() && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Episode Picker backup' }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      ctx.toast('Backup saved to your downloads');
    });

    $('#importFile').addEventListener('change', async ev => {
      const f = ev.target.files[0]; ev.target.value = '';
      if (!f) return;
      let inc;
      try {
        if (f.size > MAX_FILE) throw bad('That file is too big to be an Episode Picker backup.');
        let obj;
        try { obj = JSON.parse(await f.text()); } catch (_) { throw bad(NOT_OURS); }
        inc = normalize(obj);
      } catch (err) { ctx.toast(err instanceof BackupError ? err.message : 'Couldn’t read that file.'); return; }
      renderConfirm(ctx, inc, 'file');
    });

    // sync link + QR
    let link = '';
    try {
      link = `${location.origin}${location.pathname}#/import/${await toCode(snapshot(ctx.state, ctx.custom, { full: false }), filmIds(ctx))}`;
    } catch (_) { $('#qr').innerHTML = '<div class="status">Couldn’t make a link in this browser. Use a backup file instead.</div>'; return; }
    if (!$('#qr')) return; // left the screen meanwhile
    const svg = window.QR && link.length <= 1800 ? window.QR.svg(link, { label: 'QR code for your sync link' }) : '';
    $('#qr').innerHTML = svg || '<div class="status">This link is too long for a QR code. Copy or share it instead.</div>';
    $('#qr').classList.toggle('has-code', !!svg);
    $('#linkInfo').textContent = `${fmtNum(link.length)} characters · made just now from what’s on this device`;
    $('#copyBtn').disabled = false;
    $('#copyBtn').dataset.link = link;
    $('#copyBtn').addEventListener('click', async () => {
      ctx.toast(await copyText(link) ? 'Link copied. Open it on your other device.' : 'Couldn’t copy. Try Share link instead.');
    });
    if ($('#shareBtn')) {
      $('#shareBtn').disabled = false;
      $('#shareBtn').addEventListener('click', () => navigator.share({ title: 'Episode Picker sync link', url: link }).catch(() => {}));
    }
  }

  // #/import/<code>
  async function renderLink(ctx, code) {
    ctx.setTheme(ctx.DEFAULT_ACCENT);
    ctx.setBar('Backup & sync', 'Opening a sync link', true);
    // keep the code out of the address bar and history once it's read, so a reload can't apply it twice
    history.replaceState(null, '', `${location.pathname}${location.search}#/backup`);
    ctx.view().innerHTML = '<div class="status">Reading the link...</div>';
    let inc;
    try { inc = await fromCode(code, filmIds(ctx)); } catch (err) {
      ctx.view().innerHTML = `<section class="card backup"><h2>That link didn’t work</h2><p>${ctx.esc(err instanceof BackupError ? err.message : 'That link is damaged. Copy the whole link and try again.')}</p>
        <div class="btn-row"><button class="ghost" id="cancelBtn" type="button">Backup & sync</button><a class="ghost" href="#/">Back to your shows</a></div></section>`;
      ctx.$('#cancelBtn').addEventListener('click', () => toBackup(ctx));
      return;
    }
    renderConfirm(ctx, inc, 'link');
  }

  // what's inside + Merge / Replace. Nothing changes until a button is pressed.
  function renderConfirm(ctx, inc, from) {
    const { $, esc } = ctx;
    ctx.setBar('Backup & sync', from === 'file' ? 'Restore from a file' : 'Opening a sync link', true);
    const nameOf = slug => (inc.custom[slug] && inc.custom[slug].name) || (ctx.metaFor(slug) && ctx.shortName(slug)) || slug;
    const rows = Object.entries(inc.state.shows).filter(([, s]) => s.watched.length)
      .sort((a, b) => b[1].watched.length - a[1].watched.length)
      .map(([slug, s]) => `<li><span>${esc(nameOf(slug))}</span><b>${fmtNum(s.watched.length)} watched</b></li>`).join('');
    const added = Object.values(inc.custom);
    const preview = merged(ctx.state, ctx.custom, inc);
    const when = inc.exported ? new Date(inc.exported).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    ctx.view().innerHTML = `
      <section class="card backup" aria-labelledby="incHead">
        <h2 id="incHead">${from === 'file' ? 'In this backup' : 'In this link'}</h2>
        ${when ? `<div class="pool">Made ${esc(when)}</div>` : ''}
        <ul class="inc-list">${rows || '<li><span>No watched marks</span></li>'}
          ${inc.lost ? `<li><span>${inc.lost} film${inc.lost === 1 ? '' : 's'} this device doesn’t have yet, left out</span></li>` : ''}
          ${added.length ? `<li><span>${added.length} added show${added.length === 1 ? '' : 's'}: ${esc(added.map(c => c.name).join(', '))}</span></li>` : ''}
        </ul>
        <div class="choice">
          <button class="pick-btn small" id="mergeBtn" type="button">Merge</button>
          <p>Adds ${preview.added ? `<b>${fmtNum(preview.added)}</b> watched mark${preview.added === 1 ? '' : 's'}` : 'nothing new'}${preview.newShows.length ? ` and ${preview.newShows.length} show${preview.newShows.length === 1 ? '' : 's'}` : ''} to this device. Everything already here stays, settings included.</p>
        </div>
        <div class="choice">
          <button class="ghost danger" id="replaceBtn" type="button">Replace</button>
          <p>Makes this device match the ${from} exactly. Watched marks and added shows that aren’t in it are removed.</p>
        </div>
        <div class="btn-row"><button class="ghost" id="cancelBtn" type="button">Cancel</button></div>
        <div class="pool" id="applyStatus" role="status"></div>
      </section>`;
    const busy = on => { ['#mergeBtn', '#replaceBtn'].forEach(s => { $(s).disabled = on; }); };
    const go = async mode => {
      if (mode === 'replace' && !confirm(`Replace everything on this device with this ${from}? This can’t be undone.`)) return;
      busy(true);
      const plan = mode === 'merge' ? merged(ctx.state, ctx.custom, inc) : replaced(ctx.custom, inc);
      // shows that came by link without episode lists: fetch them all first, so nothing is half-applied
      try {
        for (const slug of plan.newShows) {
          const c = plan.custom[slug];
          if (c.episodes) continue;
          $('#applyStatus').textContent = `Getting ${c.name} from TVmaze...`;
          const fresh = await ctx.fetchFromTVmaze(c.tvmaze);
          plan.custom[slug] = { ...fresh, slug, name: c.name, color: c.color || fresh.color };
        }
      } catch (_) {
        busy(false);
        $('#applyStatus').textContent = 'Couldn’t reach TVmaze to get the shows you added. Nothing was changed. Check your connection and try again.';
        return;
      }
      if (!ctx.commit(plan.state, plan.custom)) {
        busy(false);
        $('#applyStatus').textContent = 'This device is out of storage space. Nothing was changed.';
        return;
      }
      ctx.toast(mode === 'merge' ? `Merged · ${fmtNum(plan.added)} new watched mark${plan.added === 1 ? '' : 's'}` : 'Replaced · this device now matches the backup');
      location.hash = '#/';
    };
    $('#cancelBtn').addEventListener('click', () => toBackup(ctx));
    $('#mergeBtn').addEventListener('click', () => go('merge'));
    $('#replaceBtn').addEventListener('click', () => go('replace'));
  }

  window.EPBackup = { VERSION, READS, snapshot, normalize, merged, replaced, toCode, fromCode, renderScreen, renderLink, renderJoin };
})();
