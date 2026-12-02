// Episode Picker auto-sync: change clocks and the two-way merge.
// Shared by the app (classic script, window.EpisodeSync) and the Cloudflare Worker (tools/sync-worker),
// so both sides merge the same way. No DOM, no storage: plain data in, plain data out.
//
// A synced backup is the backup format with version 2 and one extra field, `sync`:
//   { app: "episode-picker", version: 2, exported, state, custom, sync }
//   sync = {
//     marks:    { slug: { "3x9": t } },  // t > 0: marked watched at t; t < 0: unmarked at -t (ms since 1970)
//     showAt:   { slug: t },             // last change to that show's settings (everything but `watched`)
//     stateAt:  t,                       // last change to top-level settings (pickFrom and the like)
//     customAt: { slug: t }              // added show saved at t; negative = removed at -t
//   }
// Anything without a clock (a version 1 backup, marks made before sync was turned on) counts as time 0,
// so it still merges as a plain union and any recorded change beats it.
(function (root) {
  'use strict';
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
  const abs = Math.abs;

  function emptySync() { return { marks: {}, showAt: {}, stateAt: 0, customAt: {} }; }
  function cleanSync(s) {
    const out = emptySync();
    if (!isObj(s)) return out;
    if (isObj(s.marks)) for (const [slug, m] of Object.entries(s.marks)) {
      if (!isObj(m)) continue;
      const mm = {};
      for (const [k, t] of Object.entries(m)) if (num(t)) mm[k] = t;
      if (Object.keys(mm).length) out.marks[slug] = mm;
    }
    if (isObj(s.showAt)) for (const [slug, t] of Object.entries(s.showAt)) if (num(t) > 0) out.showAt[slug] = t;
    out.stateAt = Math.max(0, num(s.stateAt));
    if (isObj(s.customAt)) for (const [slug, t] of Object.entries(s.customAt)) if (num(t)) out.customAt[slug] = t;
    return out;
  }
  const showSettings = st => { const o = { ...(st || {}) }; delete o.watched; return o; };
  const topSettings = st => { const o = { ...(st || {}) }; delete o.shows; return o; };
  const watchedOf = st => (st && Array.isArray(st.watched) ? st.watched.filter(k => typeof k === 'string') : []);

  // Record what changed on this device since `seen` (the { state, custom } stamped last time) as clocks at `now`.
  // Returns a new sync object; `seen` null means "first stamp": nothing is dated, existing data stays at time 0.
  function stamp(sync, seen, state, custom, now) {
    const out = cleanSync(sync);
    if (!seen) return out;
    const oldShows = (seen.state && seen.state.shows) || {}, newShows = (state && state.shows) || {};
    for (const slug of new Set([...Object.keys(oldShows), ...Object.keys(newShows)])) {
      const before = new Set(watchedOf(oldShows[slug])), after = new Set(watchedOf(newShows[slug]));
      for (const k of after) if (!before.has(k)) (out.marks[slug] ||= {})[k] = now;
      for (const k of before) if (!after.has(k)) (out.marks[slug] ||= {})[k] = -now;
      if (slug in newShows && !same(showSettings(oldShows[slug]), showSettings(newShows[slug]))) out.showAt[slug] = now;
    }
    if (!same(topSettings(seen.state), topSettings(state))) out.stateAt = now;
    const oldC = seen.custom || {}, newC = custom || {};
    for (const slug of new Set([...Object.keys(oldC), ...Object.keys(newC)])) {
      if (!(slug in newC)) out.customAt[slug] = -now;
      else if (!same(oldC[slug], newC[slug])) out.customAt[slug] = now;
    }
    return out;
  }

  // Merge two synced backups. `a` is the copy already held (server or this device), `b` the one arriving.
  // Per episode the newest change wins (a tie goes to "watched"); per show and for top-level settings the newest
  // settings win (a tie goes to `b`); added shows follow their own clock, so removing one on a device removes it everywhere.
  function merge(a, b) {
    const A = { state: (a && a.state) || {}, custom: (a && a.custom) || {}, sync: cleanSync(a && a.sync) };
    const B = { state: (b && b.state) || {}, custom: (b && b.custom) || {}, sync: cleanSync(b && b.sync) };
    const sync = emptySync();
    const aShows = isObj(A.state.shows) ? A.state.shows : {}, bShows = isObj(B.state.shows) ? B.state.shows : {};

    const newerTop = num(B.sync.stateAt) >= num(A.sync.stateAt) ? B : A;
    const state = { ...clone(topSettings(newerTop.state)), shows: {} };
    sync.stateAt = Math.max(A.sync.stateAt, B.sync.stateAt);

    for (const slug of new Set([...Object.keys(aShows), ...Object.keys(bShows)])) {
      const sa = aShows[slug], sb = bShows[slug];
      const ta = num(A.sync.showAt[slug]), tb = num(B.sync.showAt[slug]);
      const base = sb && (!sa || tb >= ta) ? sb : sa;
      const show = clone(showSettings(base));
      if (Math.max(ta, tb)) sync.showAt[slug] = Math.max(ta, tb);

      // every key either side knows about, as a signed clock (0 = watched, no date)
      const ev = (st, marks, k) => (marks && k in marks ? marks[k] : watchedOf(st).includes(k) ? 0 : null);
      const ma = A.sync.marks[slug] || {}, mb = B.sync.marks[slug] || {};
      const order = [...watchedOf(sa), ...watchedOf(sb), ...Object.keys(ma), ...Object.keys(mb)];
      const watched = [], marks = {};
      for (const k of new Set(order)) {
        const x = ev(sa, ma, k), y = ev(sb, mb, k);
        let win;
        if (x === null) win = y; else if (y === null) win = x;
        else win = abs(x) > abs(y) ? x : abs(y) > abs(x) ? y : (x >= 0 || y >= 0 ? abs(x) : x);
        if (win === null) continue;
        if (win >= 0) watched.push(k);
        if (win !== 0) marks[k] = win;
      }
      show.watched = watched;
      if (Object.keys(marks).length) sync.marks[slug] = marks;
      state.shows[slug] = show;
    }

    const custom = {};
    for (const slug of new Set([...Object.keys(A.custom), ...Object.keys(B.custom), ...Object.keys(A.sync.customAt), ...Object.keys(B.sync.customAt)])) {
      const ta = num(A.sync.customAt[slug]), tb = num(B.sync.customAt[slug]);
      const pick = abs(tb) >= abs(ta) ? { t: tb, c: B.custom[slug], other: A.custom[slug] } : { t: ta, c: A.custom[slug], other: B.custom[slug] };
      if (pick.t) sync.customAt[slug] = pick.t;
      if (pick.t < 0) continue; // removed after any save we know of
      const c = pick.c !== undefined ? pick.c : pick.other;
      if (c !== undefined) custom[slug] = clone(c);
    }

    const times = [a && a.exported, b && b.exported].filter(t => typeof t === 'string' && !isNaN(Date.parse(t))).sort();
    return { app: 'episode-picker', version: 2, exported: times.pop() || new Date(0).toISOString(), state, custom, sync };
  }

  // Same content, ignoring `exported`: lets the Worker skip a write (and the app skip a save) when nothing changed.
  // Key order and the order of watched marks don't count.
  const canon = v => Array.isArray(v) ? '[' + v.map(canon).sort().join(',') + ']'
    : isObj(v) ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v ?? null);
  const content = x => canon({ s: x && x.state, c: (x && x.custom) || {}, y: cleanSync(x && x.sync) });
  const sameContent = (x, y) => content(x) === content(y);

  const api = { stamp, merge, sameContent, cleanSync, emptySync };
  root.EpisodeSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
