// Episode Picker: every episode of your shows, searchable, with a random picker.
(() => {
  'use strict';

  // ---------- small helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const pad = n => String(n).padStart(2, '0');
  // Films (shows with kind "films") have no seasons: they show their year and are keyed by a stable id.
  const code = e => e.id ? String(e.year ?? '') : `S${pad(e.s)}E${pad(e.e)}`;
  const epKey = e => e.id || `${e.s}x${e.e}`;
  const isFilms = s => !!s && s.kind === 'films';
  const unit = (s, n) => isFilms(s) ? (n === 1 ? 'film' : 'films') : (n === 1 ? 'episode' : 'episodes');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtDate = iso => {
    if (!iso) return 'Air date unknown';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };
  // Films from a group's sheet have no release date: they count as out.
  const aired = e => e.id && !e.airdate ? true : !!e.airdate && e.airdate <= localToday();
  const PALETTE = ['#2f6f8f', '#4f7a2c', '#7a4fa0', '#b5651d', '#1f6f5c', '#8a2f6b', '#3d4f9e', '#9c3d2c', '#5e6b2a', '#a23e5a'];
  const colorFor = name => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
  const shade = (hex, f) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = s => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
    return '#' + [16, 8, 0].map(s => ch(s).toString(16).padStart(2, '0')).join('');
  };
  const DEFAULT_ACCENT = '#c8362b';
  // Links out of the page: https only, so data can never turn one into a script.
  const safeUrl = (u, fallback = '') => /^https:\/\//i.test(typeof u === 'string' ? u : '') ? u : fallback;

  // ---------- check an added show ----------
  // Added shows can come from a backup file, a sync link, the sync server, TVmaze or an older copy of this app.
  // Every one of them is rebuilt here from the fields below, each with its type checked; anything else is dropped.
  // A new field on added shows has to be listed here, or it won't be kept. backup.js and autosync.js use this too.
  const EPClean = (() => {
    const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
    const isStr = v => typeof v === 'string';
    const isCount = v => Number.isSafeInteger(v) && v >= 0;
    const isDate = v => isStr(v) && /^(\d{4}-\d\d-\d\d)?$/.test(v);
    const slug = v => isStr(v) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(v);
    const color = v => isStr(v) && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
    // field -> check, in the order they are saved. A field that fails is left out.
    const EPISODE = { n: isCount, s: isCount, e: isCount, title: isStr, alt: isStr, airdate: isDate, writer: isStr, director: isStr,
      runtime: v => v === null || isCount(v), tv: v => v === null || isCount(v), synopsis: isStr, synopsisSource: v => v === 'tvmaze' || v === 'wikipedia' };
    const episode = e => {
      if (!isObj(e) || !isCount(e.s) || !isCount(e.e) || !isStr(e.title)) return null;
      const out = {};
      for (const [k, good] of Object.entries(EPISODE)) if (good(e[k])) out[k] = e[k];
      return out;
    };
    // The show under this slug, or null when it isn't one. Without a list of episodes (sync links) it has none here either.
    const show = (key, c) => {
      if (!slug(key) || !isObj(c) || !Number.isSafeInteger(c.tvmaze) || c.tvmaze < 1 || !isStr(c.name) || !c.name.trim()) return null;
      const episodes = Array.isArray(c.episodes) ? c.episodes.map(episode).filter(Boolean) : null;
      const out = { slug: key, name: c.name };
      for (const k of ['years', 'network']) if (isStr(c[k])) out[k] = c[k];
      out.tvmaze = c.tvmaze;
      if (color(c.color)) out.color = c.color;
      if (episodes) { out.count = episodes.length; out.seasons = new Set(episodes.map(e => e.s)).size; }
      if (isStr(c.source)) out.source = c.source;
      if (isDate(c.updated)) out.updated = c.updated;
      if (episodes) out.episodes = episodes;
      return out;
    };
    return { isObj, slug, color, episode, show };
  })();
  window.EPClean = EPClean;

  // ---------- storage ----------
  const STATE_KEY = 'episode-picker-v2';
  const CUSTOM_KEY = 'episode-picker-custom-v1';
  const readJSON = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (_) { return fallback; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { return false; } if (k === STATE_KEY || k === CUSTOM_KEY) syncChanged(); return true; };
  // automatic sync (autosync.js) hears about every save of watched marks, settings or added shows
  const syncChanged = opts => { if (window.EPAutoSync) window.EPAutoSync.changed(opts); };

  const state = readJSON(STATE_KEY, { shows: {}, pickFrom: 'all' });
  state.shows = state.shows || {};
  // Added shows are checked every time they're read, so one saved before these checks existed is cleaned too.
  const readCustom = () => {
    const raw = readJSON(CUSTOM_KEY, {}), out = {};
    for (const [slug, c] of Object.entries(EPClean.isObj(raw) ? raw : {})) {
      const s = EPClean.isObj(c) && EPClean.show(slug, { ...c, episodes: Array.isArray(c.episodes) ? c.episodes : [] });
      if (s) out[slug] = s;
    }
    return { out, changed: JSON.stringify(out) !== JSON.stringify(raw) };
  };
  const saved = readCustom();
  const custom = saved.out;
  if (saved.changed) writeJSON(CUSTOM_KEY, custom);
  const saveState = () => writeJSON(STATE_KEY, state);
  const showState = slug => (state.shows[slug] ||= { watched: [], seasons: null, skipWatched: false });

  // ---------- data ----------
  let builtIn = [];
  let orders = [];
  const loaded = {};
  const xIndex = new Map(); // "slug:SxE" -> [{ order, group, i }]
  async function loadIndex() {
    try {
      const r = await fetch('shows/index.json', { cache: 'no-cache' });
      builtIn = await r.json();
    } catch (_) { builtIn = []; }
    try {
      const r = await fetch('shows/watch-orders.json', { cache: 'no-cache' });
      orders = r.ok ? await r.json() : [];
    } catch (_) { orders = []; }
    xIndex.clear();
    for (const o of orders) for (const g of o.crossovers || []) g.eps.forEach(([slug, s, e], i) => {
      const k = `${slug}:${s}x${e}`;
      if (!xIndex.has(k)) xIndex.set(k, []);
      xIndex.get(k).push({ order: o, group: g, i });
    });
    try {
      const r = await fetch('shows/holidays.json', { cache: 'no-cache' });
      holidays = r.ok ? await r.json() : {};
    } catch (_) { holidays = {}; }
    await migrateV1();
  }
  // holidays: { slug: [{ id, name, eps: ['3x9', ...] }] }, in calendar order
  let holidays = {};
  const holidaysFor = slug => Array.isArray(holidays[slug]) ? holidays[slug] : [];
  const holidayOf = (slug, e) => holidaysFor(slug).filter(h => h.eps.includes(epKey(e)));
  const activeHoliday = slug => holidaysFor(slug).find(h => h.id === showState(slug).holiday) || null;
  // Chip filters a film collection can turn on with "filters": [...] in its JSON, instead of the Director chips.
  // Each is single-choice; the choice is kept per show in state as { key: value }.
  const FACETS = {
    night: { label: 'Halloweenies', value: e => e.night || 0, name: v => +v ? String(v) : 'Not watched yet', sort: (a, b) => (+b || 1e4) - (+a || 1e4) },
    rating: { label: 'Rating', value: e => e.ghosts || 'special', name: v => v === 'special' ? 'Specials 🏆' : '👻'.repeat(+v), sort: (a, b) => (b === 'special' ? -1 : +b) - (a === 'special' ? -1 : +a) },
    decade: { label: 'Released', value: e => e.year ? Math.floor(e.year / 10) * 10 : 0, name: v => +v ? `${v}s` : 'Unknown', sort: (a, b) => a - b },
  };
  const facetsOf = show => isFilms(show) && Array.isArray(show.filters) ? show.filters.filter(k => FACETS[k]) : [];
  // Does a film pass the show's director or facet filters?
  const filmFilter = (show, st) => {
    const dir = isFilms(show) ? st.director : null;
    const fs = facetsOf(show).filter(k => st.facets && st.facets[k] != null);
    return e => (!dir || e.director === dir) && fs.every(k => String(FACETS[k].value(e)) === String(st.facets[k]));
  };
  const xoversFor = (slug, e) => xIndex.get(`${slug}:${epKey(e)}`) || [];
  const ordersFor = slug => orders.filter(o => o.shows.includes(slug));
  const shortName = slug => {
    const m = metaFor(slug);
    if (!m) return slug;
    return ({ 'Buffy the Vampire Slayer': 'Buffy' })[m.name] || m.name;
  };
  const epRef = ([slug, s, e]) => `${shortName(slug)} S${pad(s)}E${pad(e)}`;
  const epHref = ([slug, s, e]) => `#/show/${encodeURIComponent(slug)}/${s}x${e}`;
  async function epTitle([slug, s, e]) {
    try { const sh = await loadShow(slug); const x = sh.episodes.find(y => y.s === s && y.e === e); return x ? x.title : ''; } catch (_) { return ''; }
  }
  // Crossover / guest notes for the ticket. Fills titles of the other episodes in the background.
  function xoverHTML(slug, e) {
    return xoversFor(slug, e).map(({ group: g, i }) => {
      if (g.tier === 'guest') return `<div class="xo-note"><span class="badge guest">Guest</span> ${esc(g.note)}</div>`;
      const steps = g.eps.map((ref, j) => j === i
        ? `<li class="here"><b>${esc(epRef(ref))}</b> (this one)</li>`
        : `<li><a href="${epHref(ref)}" data-ref="${esc(ref.join('|'))}">${esc(epRef(ref))}</a></li>`).join('');
      return `<div class="xo-note"><span class="badge xo">Crossover</span> <b>${esc(g.title)}</b>, part ${i + 1} of ${g.eps.length}
        <div>${esc(g.note)}</div><ol class="xo-steps">${steps}</ol></div>`;
    }).join('');
  }
  function fillRefTitles(root) {
    root.querySelectorAll('a[data-ref]').forEach(async a => {
      const [slug, s, e] = a.dataset.ref.split('|');
      const t = await epTitle([slug, +s, +e]);
      if (t && a.isConnected) a.textContent = `${epRef([slug, +s, +e])}: ${t}`;
    });
  }
  const isBuiltIn = slug => builtIn.some(s => s.slug === slug); // an added show never stands in for one of these
  const allShows = () => {
    const ids = new Set(builtIn.map(s => s.tvmaze));
    const mine = Object.values(custom).filter(s => !ids.has(s.tvmaze) && !isBuiltIn(s.slug)).map(s => ({ ...s, custom: true }));
    return [...builtIn, ...mine];
  };
  const metaFor = slug => allShows().find(s => s.slug === slug);
  async function loadShow(slug) {
    if (loaded[slug]) return loaded[slug];
    if (custom[slug] && !isBuiltIn(slug)) return (loaded[slug] = { ...custom[slug], custom: true });
    const r = await fetch(`shows/${encodeURIComponent(slug)}.json`);
    if (!r.ok) throw new Error('missing show');
    const show = await r.json();
    if (show.sheet) await readSheet(show);
    return (loaded[slug] = show);
  }
  // A film list the group keeps in a published Google Sheet: read it live, remember the last good read on
  // this device, and fall back to that (or the saved copy in shows/) when offline.
  const SHEET_KEY = slug => `episode-picker-sheet-${slug}`;
  // A sheet that looks broken (a required column gone, or a big drop in films) is refused, and the
  // last good list stays up until the sheet is fixed or restored from Google's version history.
  async function readSheet(show) {
    show.from = 'saved'; show.problem = '';
    // Compare against the saved copy in shows/, not this device's last read, so a deliberate big cut
    // goes through once that copy is refreshed (node tools/build_sheet.mjs <slug> --force).
    const savedCount = show.episodes.length;
    const last = readJSON(SHEET_KEY(show.slug), null);
    const lastGood = last && Array.isArray(last.episodes) && last.episodes.length && last.at >= (show.updated || '') ? last : null;
    if (lastGood) { show.episodes = lastGood.episodes; show.updated = lastGood.at; }
    try {
      if (!window.FilmSheet) throw new Error('no parser');
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch(show.sheet, { signal: ctl.signal, cache: 'no-cache' }).finally(() => clearTimeout(t));
      if (!r.ok) throw new Error('sheet ' + r.status);
      const eps = FilmSheet.filmsFromCSV(await r.text());
      FilmSheet.checkSize(eps, savedCount);
      show.episodes = eps; show.from = 'live'; show.updated = localToday();
      writeJSON(SHEET_KEY(show.slug), { at: show.updated, episodes: eps });
    } catch (err) {
      if (window.FilmSheet && err instanceof FilmSheet.SheetProblem) { show.from = 'refused'; show.problem = err.message; }
    }
    show.count = show.episodes.length;
  }

  // The first version of this app (Bob's Burgers only) stored watched episodes by overall number.
  async function migrateV1() {
    const old = readJSON('bobs-burgers-guide-v1', null);
    if (!old || state.migratedV1) return;
    try {
      const show = await loadShow('bobs-burgers');
      const byN = new Map(show.episodes.map(e => [e.n, epKey(e)]));
      const st = showState('bobs-burgers');
      st.watched = [...new Set([...st.watched, ...(old.watched || []).map(n => byN.get(n)).filter(Boolean)])];
      if (old.seasons && old.seasons.length && old.seasons.length < 16) st.seasons = old.seasons;
      st.skipWatched = !!old.skipWatched;
      state.migratedV1 = true;
      saveState();
    } catch (_) {}
  }

  // ---------- theme + top bar ----------
  // A show's colour, mixed toward white or black until it reads as text on the dark or light page
  // (and on the paper ticket), plus a bright version for the marquee bulbs.
  const lum = hex => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [16, 8, 0].map(s => { const v = ((n >> s) & 255) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const mix = (hex, to, f) => {
    const a = parseInt(hex.slice(1), 16), b = parseInt(to.slice(1), 16);
    return '#' + [16, 8, 0].map(s => Math.round(((a >> s) & 255) * (1 - f) + ((b >> s) & 255) * f).toString(16).padStart(2, '0')).join('');
  };
  const toward = (hex, to, ok) => { for (let f = 0; f <= 1; f += 0.05) { const c = mix(hex, to, f); if (ok(lum(c))) return c; } return to; };
  function setTheme(color) {
    const c = /^#[0-9a-f]{6}$/i.test(color || '') ? color : DEFAULT_ACCENT;
    const root = document.documentElement.style;
    root.setProperty('--accent', c);
    root.setProperty('--accent-deep', shade(c, 0.7));
    root.setProperty('--acc-on-dark', toward(c, '#ffffff', L => L >= 0.3));   // 7:1 or better on the dark page
    root.setProperty('--acc-on-light', toward(c, '#000000', L => L <= 0.15)); // 4.5:1 or better on paper
    root.setProperty('--bulb-c', c === DEFAULT_ACCENT ? '#ffd77a' : toward(c, '#ffffff', L => L >= 0.45));
    root.setProperty('--bulb-l', c === DEFAULT_ACCENT ? '#e8a530' : toward(c, '#ffffff', L => L >= 0.12));
  }
  function setBar(title, sub, back) {
    $('#barTitle').innerHTML = title === 'Episode Picker' ? 'Episode <span>Picker</span>' : esc(title);
    $('#barSub').textContent = sub || '';
    $('#barSub').hidden = !sub;
    $('#backBtn').hidden = !back;
    document.title = title === 'Episode Picker' ? title : `${title} · Episode Picker`;
  }
  $('#backBtn').addEventListener('click', () => { location.hash = '#/'; });

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- the ticket + spin, shared by home and show pages ----------
  function ticketHTML(idle) {
    // A paper admit-one ticket under a row of marquee bulbs; the season and episode sit on the stub.
    return `<div class="marquee"><div class="bulbs" aria-hidden="true"></div>
    <div class="ticket empty" data-ticket aria-live="polite">
      <div class="adm"><span class="show-name" data-show hidden></span><span class="admit" aria-hidden="true">Admit one</span></div>
      <div class="title" data-title>${esc(idle.title)}</div>
      <div class="meta" data-meta>${esc(idle.meta)}</div>
      <div class="about" data-about hidden>
        <button type="button" class="about-btn" aria-expanded="false" aria-controls="synopsis">What’s it about?</button>
        <div class="synopsis" id="synopsis" hidden><p data-syn></p><p class="credit" data-credit></p></div>
      </div>
      <div class="links" data-links></div>
      <div class="perf" aria-hidden="true"></div>
      <div class="stub"><span class="code" data-code>${esc(idle.code)}</span><b class="big" data-big aria-hidden="true"></b></div>
    </div></div>`;
  }
  function fillTicket(root, show, e, { withShow = false } = {}) {
    const t = $('[data-ticket]', root);
    t.classList.remove('empty', 'spinning', 'landed');
    const sn = $('[data-show]', t);
    sn.hidden = !withShow; sn.textContent = withShow ? show.name : '';
    $('[data-code]', t).textContent = e.id ? [e.year, e.runtime && e.runtime + ' min', e.tag, e.night && 'Halloweenies ' + e.night].filter(Boolean).join(' · ')
      : `Season ${e.s} · Episode ${e.e}${e.n ? ' · #' + e.n : ''}`;
    $('[data-title]', t).textContent = e.title;
    $('[data-big]', t).textContent = e.id ? '' : code(e);
    const credits = [
      e.writer ? `Written by <b>${esc(e.writer)}</b>` : '',
      e.director ? `Directed by <b>${esc(e.director)}</b>` : '',
      e.note ? `<i>${esc(e.note)}</i>` : '',
      e.night ? `${e.rating ? `<span class="rating">${esc(e.rating)}</span> at ` : 'Watched at '}Halloweenies ${esc(e.night)}${e.picker ? ', picked by ' + esc(e.picker) : ''}` : '',
    ].filter(Boolean).join('<br>');
    $('[data-meta]', t).innerHTML = e.id
      ? [credits, e.airdate && `${e.tag === 'TV film' ? 'First aired' : 'Released in Japan'} ${esc(fmtDate(e.airdate))}`].filter(Boolean).join('<br>')
      : `${e.via ? `Released on ${esc(e.via)}` : aired(e) ? 'Aired' : 'Airs'} ${esc(fmtDate(e.airdate))}${credits ? '<br>' + credits : ''}`;
    const links = [];
    if (!fillAbout(t, e)) { // no synopsis: link out instead
      if (safeUrl(e.link)) links.push(`<a href="${esc(e.link)}" target="_blank" rel="noopener">What's it about?</a>`);
      else if (e.id) links.push(`<a href="https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(`${e.title} ${e.year || ''} film`)}" target="_blank" rel="noopener">What's it about?</a>`);
      else if (e.tv) links.push(`<a href="https://www.tvmaze.com/episodes/${encodeURIComponent(e.tv)}" target="_blank" rel="noopener">What's it about?</a>`);
    }
    if (withShow) links.push(`<a href="#/show/${encodeURIComponent(show.slug)}">Open ${esc(show.name)}</a>`);
    $('[data-links]', t).innerHTML = links.join('') + xoverHTML(show.slug, e);
    fillRefTitles(t);
    void t.offsetWidth;
    t.classList.add('landed');
  }
  // "What's it about?": the synopsis sits collapsed under the credits, with a credit line for its source
  // (TVmaze and Wikipedia text is CC BY-SA 4.0). Returns false when the item has no synopsis.
  function fillAbout(t, e) {
    const box = $('[data-about]', t), btn = $('.about-btn', box), panel = $('.synopsis', box);
    btn.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    box.hidden = !e.synopsis;
    if (!e.synopsis) return false;
    $('[data-syn]', box).textContent = e.synopsis;
    const tvm = e.synopsisSource !== 'wikipedia';
    const url = tvm ? (e.tv ? `https://www.tvmaze.com/episodes/${encodeURIComponent(e.tv)}` : 'https://www.tvmaze.com/') : safeUrl(e.synopsisUrl, safeUrl(e.link, 'https://en.wikipedia.org/'));
    $('[data-credit]', box).innerHTML = `Summary from <a href="${esc(url)}" target="_blank" rel="noopener">${tvm ? 'TVmaze' : 'Wikipedia'}</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>`;
    btn.onclick = () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
    };
    return true;
  }
  let spinTimer = null;
  function spin(root, faces, onDone) {
    const t = $('[data-ticket]', root);
    clearTimeout(spinTimer);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || faces.length < 2) { onDone(); return; }
    t.classList.remove('empty', 'landed');
    t.classList.add('spinning');
    $('[data-links]', t).innerHTML = '';
    $('[data-about]', t).hidden = true;
    $('[data-meta]', t).textContent = 'Shuffling the deck...';
    $('[data-big]', t).textContent = '';
    let i = 0;
    const steps = 16;
    const tick = () => {
      if (i >= steps) { spinTimer = null; onDone(); return; }
      const f = faces[Math.floor(Math.random() * faces.length)];
      $('[data-code]', t).textContent = f.code;
      $('[data-title]', t).textContent = f.title;
      i++;
      spinTimer = setTimeout(tick, 40 + i * i * 1.1);
    };
    tick();
  }
  const isSpinning = () => spinTimer !== null;

  // Long lists skip layout for off-screen sections (content-visibility), so a row's position changes
  // as sections above it get laid out. Jump, then re-check over a few frames until it stays centered.
  function scrollToRow(row) {
    let tries = 0;
    const go = () => {
      row.scrollIntoView({ block: 'center' });
      const r = row.getBoundingClientRect();
      if (tries++ < 10 && Math.abs(r.top + r.height / 2 - innerHeight / 2) > 8) requestAnimationFrame(go);
    };
    go();
  }

  // pool for one show, honoring its holiday or season filter and skip-watched toggle.
  // A chosen holiday replaces the season filter (holiday episodes span every season).
  function poolFor(show) {
    const st = showState(show.slug);
    const hol = activeHoliday(show.slug);
    const only = hol ? new Set(hol.eps) : null;
    const seasons = !hol && st.seasons ? new Set(st.seasons) : null;
    const keep = filmFilter(show, st); // films narrow by director or their own filters instead of season
    const watched = new Set(st.watched);
    return show.episodes.filter(e => aired(e) && (!only || only.has(epKey(e))) && (!seasons || seasons.has(e.s)) && keep(e) && !(st.skipWatched && watched.has(epKey(e))));
  }

  // ---------- views ----------
  const view = () => $('#view');
  let cleanup = () => {};
  // The pick on the ticket ({ slug, key }, set by each view), and how that view puts it back, so a sync
  // redraw keeps it (see syncCtx.applied). Both reset on every route.
  let openPick = null, reopenPick = () => {};

  async function route() {
    cleanup(); cleanup = () => {};
    openPick = null; reopenPick = () => {};
    clearTimeout(spinTimer); spinTimer = null;
    const h = location.hash.replace(/^#/, '') || '/';
    const m = h.match(/^\/show\/([^/?]+)(?:\/(\d+x\d+|[a-z0-9-]+))?/);
    const o = h.match(/^\/order\/([^/?]+)/);
    window.scrollTo(0, 0);
    if (m) return renderShow(decodeURIComponent(m[1]), m[2]);
    if (o) return renderOrder(decodeURIComponent(o[1]));
    if (h.startsWith('/add')) return renderAdd();
    const bk = h.match(/^\/(backup|import\/(.+)|sync\/(.+))/);
    if (bk) return loadBackup().then(B => bk[2] ? B.renderLink(backupCtx, bk[2]) : bk[3] ? B.renderJoin(backupCtx, bk[3]) : B.renderScreen(backupCtx))
      .catch(() => { view().innerHTML = '<div class="status">Couldn’t open Backup & sync. Check your connection and try again.</div>'; });
    return renderHome();
  }

  // ----- "we've moved" notice, only on the old addresses -----
  const NEW_HOME = 'https://episodes.alexzarnoski.com/';
  const OLD_HOSTS = ['ajazz16.github.io', 'episode-picker.ajazz16.workers.dev'];
  const hasMoved = OLD_HOSTS.includes(location.host);
  // An app added to the Home Screen (or the Mac's Dock) from Safari keeps its own storage: a link opened from it can't
  // reach the new app's list. So there the list travels by sync code; everywhere else one link carries it.
  const ownStorage = () => navigator.standalone === true
    || (/Apple/.test(navigator.vendor) && matchMedia('(display-mode: standalone)').matches);
  function movedHTML() {
    const marks = Object.values(state.shows).reduce((n, s) => n + ((s && s.watched) || []).length, 0);
    const added = Object.keys(custom).length;
    const synced = !!(readJSON('episode-picker-sync-v1', null) || {}).code;
    const where = `<b>${esc(new URL(NEW_HOME).host)}</b>`;
    const list = [marks && `${marks.toLocaleString('en-US')} watched mark${marks === 1 ? '' : 's'}`, added && `${added} added show${added === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    let body;
    if (ownStorage()) {
      const spot = navigator.maxTouchPoints > 0 ? 'Home Screen' : 'Dock';
      const add = `Open ${where} in Safari and add it to your ${spot}.`;
      body = list || synced ? `<p>This old copy will be switched off soon. Three steps bring your ${list || 'list'} along:</p>
        <ol class="moved-steps">
          <li><span>Copy your sync code.${synced ? '' : ' This also turns on automatic sync, which keeps your list on the app’s sync server.'}</span>
            <button class="pick-btn small" id="moveCodeBtn" type="button">Copy my sync code</button></li>
          <li><span>${add}</span></li>
          <li><span>In the new app, open <b>Backup & sync</b>, paste the code and tap <b>Use code</b>.</span></li>
        </ol>` : `<p>This old copy will be switched off soon. ${add} There’s nothing saved here to bring along.</p>`;
    } else if (list || synced) {
      body = `<p>The new address is ${where}. This old one will be switched off soon, so bring your ${list || 'list'} along. Nothing here is deleted.</p>
        <div class="btn-row"><button class="pick-btn small" id="moveBtn" type="button">Take my list there</button></div>`;
    } else {
      body = `<p>The new address is ${where}. This old one will be switched off soon. There’s nothing saved here to bring along.</p>
        <div class="btn-row"><a class="pick-btn small" href="${esc(NEW_HOME)}">Go to the new address</a></div>`;
    }
    return `<section class="card backup moved" aria-labelledby="movedHead"><h2 id="movedHead">Episode Picker has moved</h2>${body}<div class="pool" id="moveStatus" role="status"></div></section>`;
  }
  function wireMoved() {
    const say = t => { const el = $('#moveStatus'); if (el) el.textContent = t; };
    const link = $('#moveBtn'), codeBtn = $('#moveCodeBtn');
    // sends this device's latest changes first; false when the server couldn't be reached
    const syncUp = async A => { await A.syncNow(); await A.syncNow(); return !A.status().error; };
    if (link) link.addEventListener('click', async () => {
      link.disabled = true; say('Getting your list ready...');
      try {
        const B = await loadBackup(), A = window.EPAutoSync, st = A.status();
        if (st.on && !await syncUp(A)) throw 0;
        const ids = slug => loadShow(slug).then(sh => sh.episodes.map(e => e.id).filter(Boolean));
        location.href = NEW_HOME + (st.on ? `#/sync/${st.code}` : `#/import/${await B.toCode(B.snapshot(state, custom, { full: false }), ids)}`);
        setTimeout(() => { link.disabled = false; say(''); }, 3000); // still here, or back again
      } catch (_) { link.disabled = false; say('Couldn’t get your list ready. Check your connection and try again.'); }
    });
    if (codeBtn) {
      loadBackup().catch(() => {}); // ready before the tap: Safari only allows copying right after one
      codeBtn.addEventListener('click', async () => {
        codeBtn.disabled = true;
        try {
          await loadBackup();
          const A = window.EPAutoSync;
          if (!A.status().on && !A.turnOn()) throw 0;
          const code = A.status().code;
          const copied = await navigator.clipboard.writeText(code).then(() => true, () => false);
          say('Saving your list...');
          const ok = await syncUp(A);
          say(!ok ? 'Couldn’t reach the sync server. Check your connection and tap the button again.'
            : copied ? 'Copied, and your list is saved. Now do step 2.'
            : `Your list is saved. Copy this code yourself: ${code}`);
        } catch (_) { say('That didn’t work. Check your connection and try again.'); }
        codeBtn.disabled = false;
      });
    }
  }

  // ----- home -----
  function renderHome() {
    setTheme(DEFAULT_ACCENT);
    const shows = allShows();
    const total = films => shows.filter(s => isFilms(s) === films).reduce((a, s) => a + (s.count || 0), 0);
    setBar('Episode Picker', [`${shows.length} show${shows.length === 1 ? '' : 's'}`, total(false) && `${total(false)} episodes`, total(true) && `${total(true)} films`].filter(Boolean).join(' · '), false);
    // Home picker draws from all shows, or from just one: state.pickFrom is 'all' or a show slug.
    if (!state.pickFrom || (state.pickFrom !== 'all' && !shows.some(s => s.slug === state.pickFrom))) state.pickFrom = 'all';
    const included = () => state.pickFrom === 'all' ? shows : shows.filter(s => s.slug === state.pickFrom);
    const cards = shows.map(s => {
      const w = (showState(s.slug).watched || []).length;
      const pct = s.count ? Math.round((w / s.count) * 100) : 0;
      return `<a class="show-card" href="#/show/${encodeURIComponent(s.slug)}" style="--c:${esc(s.color || colorFor(s.name))}">
        <div class="band"><span>${esc(s.name)}</span></div>
        <div class="info">
          <div>${esc(s.years || '')}${s.network ? ' · ' + esc(s.network) : ''}${s.custom ? '<span class="tag" title="Added in the app, saved on this device">This device</span>' : ''}</div>
          <div><b>${esc(s.count)}</b> ${unit(s, s.count)}${w ? ` · <b>${w}</b> watched` : ''}</div>
          <div class="progress" aria-label="${pct}% watched"><i style="width:${pct}%"></i></div>
        </div>
      </a>`;
    }).join('');

    view().innerHTML = `${hasMoved ? movedHTML() : ''}
      <section class="card picker" aria-label="Surprise me from any show">
        ${ticketHTML({ code: "Can't decide?", title: 'Surprise me', meta: 'Pick from all your shows, or choose one show below.' })}
        <button class="pick-btn" id="surpriseBtn" type="button"></button>
        <div class="options">
          <div class="label" id="pickFromLabel">Pick from</div>
          <div class="chips" id="showChips"></div>
          <div class="pool" id="surprisePool"></div>
        </div>
      </section>
      ${orders.filter(o => o.shows.every(sl => shows.some(x => x.slug === sl))).map(o => `
      <div class="section-head"><h2>Watch in order</h2></div>
      <a class="order-card" href="#/order/${encodeURIComponent(o.slug)}" data-order="${esc(o.slug)}">
        <div class="stripes">${o.shows.map(sl => `<i style="background:${esc((metaFor(sl) || {}).color || colorFor(sl))}"></i>`).join('')}</div>
        <div class="oc-body">
          <div class="oc-name">${esc(o.name)}</div>
          <div class="oc-next" data-next>Loading...</div>
          <div class="progress"><i data-prog style="width:0%"></i></div>
        </div>
        <span class="oc-go" aria-hidden="true">&#8594;</span>
      </a>`).join('')}
      <div class="section-head"><h2>Your shows</h2></div>
      <div class="shows">
        ${cards}
        <a class="add-card" href="#/add"><span><span class="plus">+</span>Add a show</span></a>
      </div>
      <a class="order-link" href="#/backup"><span><b>Backup & sync</b> Save your watched marks to a file, or move them to another device.</span><span aria-hidden="true">&#8594;</span></a>
      <p class="note">Shows marked “This device” were added in the app and live in this browser only.
      Built-in shows come from TVmaze and Wikipedia. Watched marks are saved in this browser.</p>`;

    if (hasMoved) wireMoved();

    const renderChips = () => {
      const wrap = $('#showChips');
      const opt = (slug, name, color) => `<button type="button" role="radio" class="chip show-chip" data-slug="${esc(slug)}" aria-checked="${state.pickFrom === slug}" aria-pressed="${state.pickFrom === slug}" style="--c:${esc(color)}">${esc(name)}</button>`;
      wrap.setAttribute('role', 'radiogroup');
      wrap.setAttribute('aria-labelledby', 'pickFromLabel');
      wrap.innerHTML = opt('all', 'All shows', 'var(--ink)') + shows.map(s => opt(s.slug, s.name, s.color || colorFor(s.name))).join('');
      const one = state.pickFrom !== 'all' && shows.find(s => s.slug === state.pickFrom);
      $('#surprisePool').textContent = one ? `Only ${one.name}` : `Any of your ${shows.length} show${shows.length === 1 ? '' : 's'}`;
      $('#surpriseBtn').disabled = !shows.length;
      const inc = included();
      $('#surpriseBtn').textContent = inc.every(isFilms) ? 'Pick a random film' : inc.some(isFilms) ? 'Pick something to watch' : 'Pick a random episode';
    };
    $('#showChips').addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b || isSpinning()) return;
      state.pickFrom = b.dataset.slug;
      saveState(); renderChips();
    });
    renderChips();

    $('#surpriseBtn').addEventListener('click', async () => {
      if (isSpinning()) return;
      const btn = $('#surpriseBtn');
      btn.disabled = true;
      let candidates = [];
      try {
        const loadedShows = await Promise.all(included().map(s => loadShow(s.slug).catch(() => null)));
        candidates = loadedShows.filter(Boolean).map(s => ({ show: s, pool: poolFor(s) })).filter(c => c.pool.length);
      } catch (_) {}
      if (!candidates.length) {
        btn.disabled = false;
        toast('Nothing to pick. Check each show’s filters and watched marks.');
        return;
      }
      const c = candidates[Math.floor(Math.random() * candidates.length)];
      const e = c.pool[Math.floor(Math.random() * c.pool.length)];
      const faces = candidates.flatMap(x => x.pool.slice(0, 40).map(p => ({ code: x.show.name, title: p.title })));
      spin(view(), faces, () => {
        setTheme(c.show.color || colorFor(c.show.name));
        fillTicket(view(), c.show, e, { withShow: true });
        openPick = { slug: c.show.slug, key: epKey(e) };
        btn.disabled = false;
      });
    });
    reopenPick = async p => {
      if (!metaFor(p.slug)) return;
      const s = await loadShow(p.slug).catch(() => null);
      const e = s && s.episodes.find(x => epKey(x) === p.key);
      if (!e) return;
      setTheme(s.color || colorFor(s.name));
      fillTicket(view(), s, e, { withShow: true });
      openPick = p;
    };
    cleanup = () => setTheme(DEFAULT_ACCENT);
    document.querySelectorAll('.order-card').forEach(async card => {
      const o = orders.find(x => x.slug === card.dataset.order);
      try {
        const seq = await orderSequence(o);
        const done = seq.filter(isWatchedRef).length;
        const next = seq.find(x => !isWatchedRef(x));
        $('[data-next]', card).innerHTML = next
          ? `Next up: <b>${esc(shortName(next.slug))} ${esc(code(next.e))}</b> ${esc(next.e.title)}`
          : 'You’ve finished both shows.';
        $('[data-prog]', card).style.width = `${Math.round(done / seq.length * 100)}%`;
        $('.progress', card).setAttribute('aria-label', `${done} of ${seq.length} watched`);
      } catch (_) { $('[data-next]', card).textContent = 'Couldn’t load the episode lists.'; }
    });
  }

  // ----- combined watch order -----
  const isWatchedRef = x => showState(x.slug).watched.includes(epKey(x.e));
  async function orderSequence(o) {
    const data = await Promise.all(o.shows.map(sl => loadShow(sl)));
    const lists = data.map((sh, i) => sh.episodes.map(e => ({ slug: o.shows[i], e })));
    const at = lists.map(() => 0), out = [];
    // Each show stays in its own episode order; the shows interleave by air date.
    // On a tie the show listed first wins (Buffy aired before Angel on shared nights).
    for (;;) {
      let best = -1;
      lists.forEach((l, i) => {
        if (at[i] >= l.length) return;
        if (best < 0 || (l[at[i]].e.airdate || '9999') < (lists[best][at[best]].e.airdate || '9999')) best = i;
      });
      if (best < 0) break;
      out.push(lists[best][at[best]++]);
    }
    return out;
  }

  async function renderOrder(slug) {
    const o = orders.find(x => x.slug === slug);
    if (!o) { location.hash = '#/'; return; }
    let seq;
    try { seq = await orderSequence(o); } catch (_) {
      setBar(o.name, '', true);
      view().innerHTML = '<div class="status">Couldn’t load the episode lists. Check your connection and try again.</div>';
      return;
    }
    const first = metaFor(o.shows[0]);
    setTheme(first ? first.color : DEFAULT_ACCENT);
    const nX = (o.crossovers || []).filter(g => g.tier === 'crossover').length;
    setBar(o.name, `${seq.length} episodes · ${nX} crossovers`, true);
    const ost = (state.orders ||= {})[slug] ||= { filter: 'all' };
    let selected = null;

    // Section labels by TV year: each season belongs to the broadcast year (August to July)
    // its first episode aired in, and a section lists every show's season from that year.
    const tvYear = d => { const [y, m] = (d || '0000-00').split('-').map(Number); return m >= 8 ? y : y - 1; };
    const seasonYear = {};
    seq.forEach(x => { const k = `${x.slug}:${x.e.s}`; if (!(k in seasonYear)) seasonYear[k] = tvYear(x.e.airdate); });
    const yearLabel = {};
    o.shows.forEach(sl => Object.entries(seasonYear).forEach(([k, y]) => {
      const [slug, s] = k.split(':');
      if (slug === sl) (yearLabel[y] ||= []).push(`${shortName(sl)} S${s}`);
    }));
    const eras = seq.map(x => yearLabel[seasonYear[`${x.slug}:${x.e.s}`]].join(' · '));

    view().innerHTML = `
      <section class="card picker" aria-label="Next up">
        ${ticketHTML({ code: '', title: '', meta: '' })}
        <div class="btn-row">
          <button class="pick-btn" id="doneBtn" type="button">Mark watched</button>
        </div>
        <div class="btn-row">
          <button class="ghost" id="backToNext" type="button" hidden>Back to next up</button>
          <button class="ghost" id="findBtn" type="button">Show in list</button>
        </div>
        <div class="pool" id="orderProgress" style="margin-top:12px"></div>
      </section>
      <p class="note">${esc(o.about)}</p>
      <section aria-label="Watch order">
        <div class="section-head">
          <h2>Watch order</h2>
          <div class="chips" role="radiogroup" aria-label="Show">
            <button type="button" class="chip" role="radio" data-f="all">Everything</button>
            <button type="button" class="chip" role="radio" data-f="xo">Crossovers and guests</button>
          </div>
        </div>
        <div id="orderList"></div>
      </section>
      <p class="note">${esc(o.sources)}</p>`;

    const nextUp = () => seq.find(x => !isWatchedRef(x));
    const showTicket = () => {
      const x = selected || nextUp();
      openPick = selected ? { slug: selected.slug, key: epKey(selected.e) } : null;
      const tk = $('[data-ticket]');
      $('#backToNext').hidden = !selected;
      const done = seq.filter(isWatchedRef).length;
      $('#orderProgress').textContent = `${done} of ${seq.length} watched · ${seq.length - done} to go`;
      if (!x) {
        tk.classList.add('empty');
        $('[data-show]', tk).hidden = true;
        $('[data-code]', tk).textContent = 'All done';
        $('[data-big]', tk).textContent = '';
        $('[data-title]', tk).textContent = 'You’ve finished both shows';
        $('[data-meta]', tk).textContent = 'Untick an episode below to watch it again.';
        $('[data-links]', tk).innerHTML = '';
        $('[data-about]', tk).hidden = true;
        $('#doneBtn').hidden = true;
        return;
      }
      $('#doneBtn').hidden = false;
      fillTicket(view(), metaFor(x.slug) ? { ...metaFor(x.slug), slug: x.slug } : { slug: x.slug, name: x.slug }, x.e, { withShow: true });
      $('[data-code]', tk).textContent = `${selected ? 'Selected' : 'Next up'} · ${shortName(x.slug)}`;
      const w = isWatchedRef(x);
      $('#doneBtn').textContent = w ? 'Watched ✓ (tap to undo)' : 'Mark watched';
      $('#doneBtn').classList.toggle('done', w);
      document.querySelectorAll('.row.current').forEach(r => r.classList.remove('current'));
      const row = document.querySelector(`.row[data-id="${x.slug}:${epKey(x.e)}"]`);
      if (row) row.classList.add('current');
    };
    const toggle = x => {
      const st = showState(x.slug), k = epKey(x.e);
      st.watched = st.watched.includes(k) ? st.watched.filter(y => y !== k) : [...st.watched, k];
      saveState();
      const row = document.querySelector(`.row[data-id="${x.slug}:${k}"]`);
      if (row) { const on = isWatchedRef(x); row.classList.toggle('watched', on); const c = $('.check', row); c.textContent = on ? '✓' : ''; c.setAttribute('aria-pressed', on); }
    };
    $('#doneBtn').addEventListener('click', () => {
      const x = selected || nextUp(); if (!x) return;
      toggle(x);
      if (!selected) toast(`Marked ${shortName(x.slug)} ${code(x.e)} watched`);
      selected = null;
      showTicket();
    });
    $('#backToNext').addEventListener('click', () => { selected = null; showTicket(); });
    $('#findBtn').addEventListener('click', () => {
      const x = selected || nextUp(); if (!x) return;
      if (ost.filter === 'xo' && !xoversFor(x.slug, x.e).length) { ost.filter = 'all'; saveState(); renderList(); }
      const row = document.querySelector(`.row[data-id="${x.slug}:${epKey(x.e)}"]`);
      if (row) { scrollToRow(row); row.focus({ preventScroll: true }); }
    });

    const renderList = () => {
      document.querySelectorAll('[data-f]').forEach(b => { const on = b.dataset.f === ost.filter; b.setAttribute('aria-pressed', on); b.setAttribute('aria-checked', on); });
      let html = '', era = null, open = false;
      // rows per section, for the off-screen size guess (see .season in app.css)
      const shown = seq.map((x, idx) => !(ost.filter === 'xo' && !xoversFor(x.slug, x.e).length));
      const perEra = {}; seq.forEach((x, idx) => { if (shown[idx]) perEra[eras[idx]] = (perEra[eras[idx]] || 0) + 1; });
      const rowGuess = matchMedia('(max-width: 560px)').matches ? 86 : 64;
      seq.forEach((x, idx) => {
        const xs = xoversFor(x.slug, x.e);
        if (!shown[idx]) return;
        if (eras[idx] !== era) {
          if (open) html += '</div></div>';
          era = eras[idx];
          html += `<div class="season" style="contain-intrinsic-size: auto ${60 + perEra[era] * rowGuess}px"><h3>${esc(era)}</h3><div class="rows">`;
          open = true;
        }
        const m = metaFor(x.slug) || {};
        const w = isWatchedRef(x);
        const xo = xs.find(y => y.group.tier === 'crossover'), gu = xs.find(y => y.group.tier === 'guest');
        const sub = xo ? `<span class="sub"><span class="badge xo">Crossover</span> ${esc(xo.group.title)}, part ${xo.i + 1} of ${xo.group.eps.length}</span>`
          : gu ? `<span class="sub"><span class="badge guest">Guest</span> ${esc(gu.group.note)}</span>` : '';
        html += `<div class="row${w ? ' watched' : ''}${xo ? ' xo' : ''}" data-id="${esc(`${x.slug}:${epKey(x.e)}`)}" tabindex="0" role="button" aria-label="${esc(shortName(x.slug) + ' ' + code(x.e) + ' ' + x.e.title)}">
          <span class="se"><span class="pill-show" style="--c:${esc(m.color || colorFor(x.slug))}">${esc(shortName(x.slug))}</span>${esc(code(x.e))}</span>
          <span class="t">${esc(x.e.title)}${sub}</span>
          <span class="d">${esc(fmtDate(x.e.airdate))}</span>
          <button class="check" type="button" aria-label="Watched" aria-pressed="${w}" title="Mark as watched">${w ? '✓' : ''}</button>
        </div>`;
      });
      if (open) html += '</div></div>';
      $('#orderList').innerHTML = html;
      showTicket();
    };
    const byId = new Map(seq.map(x => [`${x.slug}:${epKey(x.e)}`, x]));
    reopenPick = p => { const x = byId.get(`${p.slug}:${p.key}`); if (x) { selected = x; showTicket(); } };
    $('#orderList').addEventListener('click', ev => {
      const row = ev.target.closest('.row'); if (!row) return;
      const x = byId.get(row.dataset.id);
      if (ev.target.closest('.check')) { toggle(x); showTicket(); return; }
      selected = x; showTicket();
      $('[data-ticket]').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('#orderList').addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('row')) { ev.preventDefault(); ev.target.click(); }
    });
    document.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { ost.filter = b.dataset.f; saveState(); renderList(); }));
    renderList();
  }

  // ----- show page -----
  async function renderShow(slug, preKey) {
    const meta = metaFor(slug);
    let show;
    try { show = await loadShow(slug); } catch (_) { show = null; }
    if (!show) {
      setTheme(DEFAULT_ACCENT);
      setBar('Show not found', '', true);
      view().innerHTML = `<div class="status">That show isn’t here. It may have been added on another device.<br><br><a class="ghost" href="#/">Back to your shows</a></div>`;
      return;
    }
    const color = show.color || colorFor(show.name);
    setTheme(color);
    const films = isFilms(show);
    setBar(show.name, `${show.years || ''}${show.network ? ' · ' + show.network : ''} · ${show.episodes.length} ${unit(show, 2)}`, true);
    const st = showState(slug);
    // Director chips for films, most films first.
    const directors = films ? Object.entries(show.episodes.reduce((a, e) => (a[e.director] = (a[e.director] || 0) + 1, a), {}))
      .sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })) : [];
    if (st.director && !directors.some(d => d.name === st.director)) st.director = null;
    // Films with their own filters (Halloweenies year, rating, decade) show those instead of Director chips.
    const facets = facetsOf(show).map(key => {
      const f = FACETS[key], counts = new Map();
      show.episodes.forEach(e => { const v = String(f.value(e)); counts.set(v, (counts.get(v) || 0) + 1); });
      return { key, f, values: [...counts.keys()].sort(f.sort).map(v => ({ v, n: counts.get(v) })) };
    });
    st.facets = st.facets || {};
    facets.forEach(({ key, values }) => { if (st.facets[key] != null && !values.some(x => x.v === String(st.facets[key]))) delete st.facets[key]; });
    const useDirectors = films && !facets.length;
    if (!useDirectors) st.director = null;
    const keep = e => filmFilter(show, st)(e); // re-read the filters each time, they change with the chips
    const seasons = [...new Set(show.episodes.map(e => e.s))].sort((a, b) => a - b);
    let current = null;

    view().innerHTML = `
      <section class="card picker" aria-label="Random episode picker">
        ${ticketHTML({ code: 'Up next', title: 'What are we watching?', meta: 'Hit the button and let fate decide.' })}
        <button class="pick-btn" id="pickBtn" type="button">Pick a random ${unit(show, 1)}</button>
        <div class="btn-row" id="watchRow" hidden><button class="ghost" id="watchBtn" type="button">Mark as watched</button></div>
        <div class="options">
          ${holidaysFor(slug).length ? `<div class="label">Holidays</div>
          <div class="chips" id="holidayChips" role="radiogroup" aria-label="Holiday"></div>` : ''}
          ${facets.map(({ key, f }) => `<div class="label" id="facetLabel-${key}">${esc(f.label)}</div>
          <div class="chips facet-chips" data-facet="${key}" role="radiogroup" aria-labelledby="facetLabel-${key}"></div>`).join('')}
          ${useDirectors ? `<div class="label" id="directorLabel">Director</div>
          <div class="chips" id="directorChips" role="radiogroup" aria-labelledby="directorLabel"></div>` : films ? '' : `<div class="label" id="seasonLabel">Pick from seasons</div>
          <div class="chips${seasons.length > 20 ? ' dense' : ''}" id="seasonChips"></div>`}
          <div class="toggles"><label><input type="checkbox" id="skipWatched"> Skip ${unit(show, 2)} I've watched</label></div>
          <div class="pool" id="pool"></div>
        </div>
      </section>
      ${ordersFor(slug).map(o => `<a class="order-link" href="#/order/${encodeURIComponent(o.slug)}">
        <span><b>Watching ${esc(o.shows.map(shortName).join(' and '))} together?</b> See the combined watch order with every crossover marked.</span>
        <span aria-hidden="true">&#8594;</span></a>`).join('')}
      <section aria-label="All episodes">
        <div class="section-head">
          <h2>All ${unit(show, 2)}</h2>
          <input class="search" id="search" type="search" placeholder="${facets.length ? 'Search title, director, year or note' : films ? 'Search title, director or year' : 'Search title, writer, year or S5E3'}" autocomplete="off" enterkeyhint="search">
          <div class="count" id="count"></div>
        </div>
        <div id="list"></div>
      </section>
      <div class="foot-actions">
        <button class="ghost" id="csvBtn" type="button">Download list (CSV)</button>
        ${show.custom ? `<button class="ghost" id="refreshBtn" type="button">Check for new episodes</button>
        <button class="ghost danger" id="removeBtn" type="button">Remove show</button>` : ''}
      </div>
      <p class="note">${show.custom
        ? `Added from TVmaze on ${esc(fmtDate(show.updated))}. Saved on this device only.`
        : show.sheet ? (show.from === 'live' ? `Read live from ${esc(show.source)}. Edits there show up here within a few minutes.`
          : show.from === 'refused' ? `<span class="sheet-problem"><b>The sheet looks off:</b> ${esc(show.problem)}. Showing the list from ${esc(fmtDate(show.updated))} until it’s fixed. To undo a bad edit, use File > Version history in the sheet.</span>`
          : `Couldn’t reach ${esc(show.source)}, so this is the copy saved on ${esc(fmtDate(show.updated))}.`)
        : `${films ? 'Film' : 'Episode'} data from ${esc(show.source || 'TVmaze')}, updated ${esc(fmtDate(show.updated))}.`}</p>`;

    // picker
    const renderPool = () => {
      const p = poolFor(show);
      $('#pool').textContent = p.length
        ? `${p.length} ${unit(show, p.length)} in the pot`
        : films ? `Nothing left in the pot. Pick another ${facets.length ? 'filter' : 'director'} or unmark some watched films.`
        : activeHoliday(slug) ? 'Nothing left in the pot. Pick another holiday or unmark some watched episodes.'
        : 'Nothing left in the pot. Pick more seasons or unmark some watched episodes.';
      $('#pickBtn').disabled = p.length === 0 || isSpinning();
    };
    const renderChips = () => {
      facets.forEach(({ key, f, values }) => {
        const cur = st.facets[key] != null ? String(st.facets[key]) : '';
        $(`.facet-chips[data-facet="${key}"]`).innerHTML = [{ v: '', n: show.episodes.length }, ...values].map(({ v, n }) => {
          const on = cur === v;
          return `<button type="button" class="chip hol-chip" role="radio" data-v="${esc(v)}" aria-checked="${on}" aria-pressed="${on}">${esc(v ? f.name(v) : 'Any')} <span class="n">${n}</span></button>`;
        }).join('');
      });
      if (useDirectors) {
        $('#directorChips').innerHTML = [{ name: '', label: 'Any director', n: show.episodes.length }, ...directors].map(d => {
          const on = (st.director || '') === d.name;
          return `<button type="button" class="chip hol-chip" role="radio" data-d="${esc(d.name)}" aria-checked="${on}" aria-pressed="${on}">${esc(d.label || d.name)} <span class="n">${d.n}</span></button>`;
        }).join('');
      }
      if (films) return;
      const on = st.seasons ? new Set(st.seasons) : new Set(seasons);
      const allOn = on.size === seasons.length;
      const hol = activeHoliday(slug);
      $('#seasonChips').classList.toggle('muted', !!hol);
      $('#seasonLabel').textContent = hol ? `Pick from seasons (off while ${hol.name} is on)` : 'Pick from seasons';
      if ($('#holidayChips')) $('#holidayChips').innerHTML = [{ id: '', name: 'Any episode' }, ...holidaysFor(slug)].map(h => {
        const on = (hol ? hol.id : '') === h.id;
        return `<button type="button" class="chip hol-chip" role="radio" data-h="${esc(h.id)}" aria-checked="${on}" aria-pressed="${on}">${esc(h.name)}${h.eps ? ` <span class="n">${h.eps.length}</span>` : ''}</button>`;
      }).join('');
      $('#seasonChips').innerHTML = seasons.map(s => `<button type="button" class="chip" data-s="${esc(s)}" aria-pressed="${on.has(s)}" aria-label="Season ${esc(s)}">${esc(s)}</button>`).join('')
        + `<button type="button" class="chip small" data-all>${allOn ? 'None' : 'All'}</button>`;
    };
    if ($('#holidayChips')) $('#holidayChips').addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b || isSpinning()) return;
      st.holiday = b.dataset.h || null;
      saveState(); renderChips(); renderPool(); renderList();
    });
    document.querySelectorAll('.facet-chips').forEach(el => el.addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b || isSpinning()) return;
      if (b.dataset.v) st.facets[el.dataset.facet] = b.dataset.v; else delete st.facets[el.dataset.facet];
      saveState(); renderChips(); renderPool(); renderList();
    }));
    if (useDirectors) $('#directorChips').addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b || isSpinning()) return;
      st.director = b.dataset.d || null;
      saveState(); renderChips(); renderPool(); renderList();
    });
    if (!films) $('#seasonChips').addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b) return;
      if (st.holiday) { st.holiday = null; saveState(); renderChips(); renderPool(); renderList(); return; } // first tap just switches seasons back on
      const on = st.seasons ? new Set(st.seasons) : new Set(seasons);
      if (b.hasAttribute('data-all')) {
        if (on.size === seasons.length) on.clear(); else seasons.forEach(s => on.add(s));
      } else {
        const s = +b.dataset.s; on.has(s) ? on.delete(s) : on.add(s);
      }
      st.seasons = on.size === seasons.length ? null : [...on];
      saveState(); renderChips(); renderPool();
    });
    $('#skipWatched').checked = !!st.skipWatched;
    $('#skipWatched').addEventListener('change', ev => { st.skipWatched = ev.target.checked; saveState(); renderPool(); });

    const isWatched = e => st.watched.includes(epKey(e));
    const renderWatchBtn = () => {
      if (!current) return;
      const on = isWatched(current), b = $('#watchBtn');
      b.textContent = on ? 'Watched ✓' : 'Mark as watched';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    };
    const show1 = e => {
      current = e;
      openPick = { slug, key: epKey(e) };
      fillTicket(view(), show, e);
      $('#watchRow').hidden = false;
      renderWatchBtn();
      document.querySelectorAll('.row.current').forEach(r => r.classList.remove('current'));
      const row = document.querySelector(`.row[data-k="${epKey(e)}"]`);
      if (row) row.classList.add('current');
    };
    $('#pickBtn').addEventListener('click', () => {
      const p = poolFor(show);
      if (!p.length || isSpinning()) return;
      const choices = p.length > 1 && current ? p.filter(e => epKey(e) !== epKey(current)) : p;
      const win = choices[Math.floor(Math.random() * choices.length)];
      $('#pickBtn').disabled = true;
      spin(view(), p.map(e => ({ code: code(e), title: e.title })), () => { show1(win); renderPool(); });
    });
    const toggleWatched = e => {
      const k = epKey(e);
      st.watched = isWatched(e) ? st.watched.filter(x => x !== k) : [...st.watched, k];
      saveState();
      const row = document.querySelector(`.row[data-k="${k}"]`);
      if (row) {
        const on = isWatched(e);
        row.classList.toggle('watched', on);
        const c = $('.check', row); c.textContent = on ? '✓' : ''; c.setAttribute('aria-pressed', on);
      }
      renderWatchBtn(); renderPool();
    };
    $('#watchBtn').addEventListener('click', () => current && toggleWatched(current));

    // search + list
    const xoText = e => xoversFor(slug, e).map(x => x.group.tier === 'crossover' ? 'crossover ' + x.group.title : 'guest ' + x.group.note).join(' ');
    const holText = e => holidayOf(slug, e).map(h => 'holiday ' + h.name).join(' ');
    const index = show.episodes.map(e => ({ e, text: norm([e.title, e.alt, e.note, e.writer, e.director, (e.airdate || '').slice(0, 4) || e.year, e.tag, e.night && 'halloweenies ' + e.night, e.picker, xoText(e), holText(e), e.via].join(' | ')) }));
    const matches = q => {
      const hol = activeHoliday(slug);
      const res = matchQuery(q);
      if (films) return res.filter(keep);
      return hol ? res.filter(e => hol.eps.includes(epKey(e))) : res;
    };
    const matchQuery = q => {
      q = norm(q.trim());
      if (!q) return show.episodes;
      const m = !films && q.match(/^s(?:eason)?\s*(\d{1,4})\s*(?:e(?:p(?:isode)?)?\s*(\d{1,3}))?$/) || q.match(/^(\d{1,4})x(\d{1,3})$/);
      if (m) { const s = +m[1], ep = m[2] ? +m[2] : null; return show.episodes.filter(e => e.s === s && (ep === null || e.e === ep)); }
      if (!films && /^#\d+$/.test(q)) return show.episodes.filter(e => e.n === +q.slice(1));
      const words = q.split(/\s+/);
      return index.filter(x => words.every(w => x.text.includes(w))).map(x => x.e);
    };
    const hl = (text, q) => {
      text = String(text || '');
      const words = norm(q.trim()).split(/\s+/).filter(w => w.length > 1 && !/^s\d|^\d+x\d|^#/.test(w));
      if (!words.length) return esc(text);
      const src = norm(text);
      if (src.length !== text.length) return esc(text);
      const marks = new Array(text.length).fill(false);
      words.forEach(w => { let i = src.indexOf(w); while (i !== -1) { for (let k = i; k < i + w.length; k++) marks[k] = true; i = src.indexOf(w, i + 1); } });
      let out = '', open = false;
      for (let i = 0; i < text.length; i++) {
        if (marks[i] && !open) { out += '<mark>'; open = true; }
        if (!marks[i] && open) { out += '</mark>'; open = false; }
        out += esc(text[i]);
      }
      return out + (open ? '</mark>' : '');
    };
    const yearsOf = s => {
      const ys = show.episodes.filter(e => e.s === s && e.airdate).map(e => e.airdate.slice(0, 4));
      if (!ys.length) return '';
      const a = ys[0], b = ys[ys.length - 1];
      return a === b ? a : `${a}–${b}`;
    };
    const xoLine = e => xoversFor(slug, e).map(({ group: g, i }) => {
      if (g.tier === 'guest') return `<span class="sub"><span class="badge guest">Guest</span> ${esc(g.note)}</span>`;
      const others = g.eps.filter((_, j) => j !== i).map(epRef).join(', ');
      return `<span class="sub"><span class="badge xo">Crossover</span> ${esc(g.title)}, with ${esc(others)}</span>`;
    }).join('');
    const holLine = e => {
      const hs = holidayOf(slug, e);
      const tags = (e.via ? [`<span class="badge via">${esc(e.via)}</span>`] : []).concat(hs.map(h => `<span class="badge hol" data-hol="${esc(h.id)}">${esc(h.name)}</span>`));
      return tags.length ? `<span class="sub">${tags.join(' ')}</span>` : '';
    };
    const renderList = () => {
      const q = $('#search').value;
      const res = matches(q);
      const hol = activeHoliday(slug);
      if (films) {
        const of = show.episodes.filter(keep).length;
        $('#count').textContent = q.trim() ? `${res.length} of ${of} films match` : st.director ? `${of} ${unit(show, of)} by ${st.director}` : `${of} ${unit(show, of)}`;
      } else $('#count').textContent = hol
        ? (q.trim() ? `${res.length} of ${hol.eps.length} ${hol.name} episodes match` : `${hol.eps.length} ${hol.name} episode${hol.eps.length === 1 ? '' : 's'}`)
        : q.trim() ? `${res.length} of ${show.episodes.length} episodes match` : `${show.episodes.length} episodes`;
      if (!res.length) { $('#list').innerHTML = `<div class="none">No ${unit(show, 2)} match that. Try a different word.</div>`; return; }
      const by = new Map();
      const byNight = show.groupBy === 'night';
      const group = e => byNight ? e.night || 0 : films ? Math.floor(e.year / 10) * 10 : e.s; // films group by decade
      res.forEach(e => { const g = group(e); if (!by.has(g)) by.set(g, []); by.get(g).push(e); });
      let html = '';
      const rowGuess = matchMedia('(max-width: 560px)').matches ? 86 : 64; // measured row heights, phone and desktop
      for (const [s, eps] of by) {
        // one button per season (or group, for films): marks every aired item shown in this group, or unmarks them if all are watched
        const keys = eps.filter(aired).map(epKey);
        const allW = keys.length && keys.every(k => st.watched.includes(k));
        const seasonBtn = keys.length ? `<button type="button" class="season-all${allW ? ' on' : ''}" data-keys="${esc(keys.join(','))}" aria-pressed="${!!allW}">${allW ? 'Unmark all' : 'Mark all watched'}</button>` : '';
        // size guess for off-screen groups (see .season in app.css), so short groups don't leave gaps while scrolling
        const est = `style="contain-intrinsic-size: auto ${60 + eps.length * rowGuess}px"`;
        html += byNight ? `<div class="season" ${est}><h3 class="decade">${s ? 'Halloweenies ' + esc(s) : 'Not watched yet'} <span>${eps.length} ${unit(show, eps.length)}</span>${seasonBtn}</h3><div class="rows">`
          : films ? `<div class="season" ${est}><h3 class="decade">${esc(s)}s <span>${eps.length} ${unit(show, eps.length)}</span>${seasonBtn}</h3><div class="rows">` : `<div class="season" ${est}><h3>Season ${esc(s)} <span>${esc(yearsOf(s))}</span>${seasonBtn}</h3><div class="rows">`;
        for (const e of eps) {
          const w = isWatched(e), up = !aired(e);
          const credit = films ? (e.director ? 'Directed by ' + e.director : '')
            : [e.writer && 'Written by ' + e.writer, e.director && 'directed by ' + e.director].filter(Boolean).join(', ');
          const noteLine = e.note ? `<span class="sub film-note">${hl(e.note, q)}</span>` : '';
          const pickLine = e.picker ? `<span class="sub">Picked by ${hl(e.picker, q)}</span>` : '';
          const tagLine = e.tag ? `<span class="sub"><span class="badge guest">${esc(e.tag)}</span></span>` : '';
          const altLine = e.alt && q.trim() && norm(e.alt).includes(norm(q.trim())) ? `<span class="sub">also listed as ${hl(e.alt, q)}</span>` : '';
          html += `<div class="row${w ? ' watched' : ''}${up ? ' upcoming' : ''}${xoversFor(slug, e).some(x => x.group.tier === 'crossover') ? ' xo' : ''}${current && epKey(current) === epKey(e) ? ' current' : ''}" data-k="${esc(epKey(e))}" tabindex="0" role="button" aria-label="${esc(code(e) + ' ' + e.title)}">
            <span class="se">${esc(code(e))}</span>
            <span class="t">${hl(e.title, q)}${altLine}${noteLine}${tagLine}${holLine(e)}${xoLine(e)}${credit ? `<span class="sub">${hl(credit, q)}</span>` : ''}${pickLine}</span>
            <span class="d${e.rating ? ' rating' : ''}"${e.rating ? ` aria-label="Rated ${esc(e.ghosts ? e.ghosts + ' ghosts' : e.rating)}"` : ''}>${e.rating ? esc(e.rating) : films ? (e.runtime ? esc(e.runtime) + ' min' : '') : up ? 'Upcoming' : esc(fmtDate(e.airdate))}</span>
            <button class="check" type="button" aria-label="Watched" aria-pressed="${w}" title="Mark as watched">${w ? '✓' : ''}</button>
          </div>`;
        }
        html += '</div></div>';
      }
      $('#list').innerHTML = html;
    };
    const byKey = new Map(show.episodes.map(e => [epKey(e), e]));
    reopenPick = p => { const e = p.slug === slug && byKey.get(p.key); if (e) show1(e); };
    $('#list').addEventListener('click', ev => {
      const sa = ev.target.closest('.season-all');
      if (sa) {
        const keys = sa.dataset.keys.split(',');
        const unmark = keys.every(k => st.watched.includes(k));
        st.watched = unmark ? st.watched.filter(k => !keys.includes(k)) : [...new Set([...st.watched, ...keys])];
        saveState(); renderList(); renderWatchBtn(); renderPool();
        toast(`${keys.length} ${unit(show, keys.length)} ${unmark ? 'unmarked' : 'marked watched'}`);
        return;
      }
      const row = ev.target.closest('.row'); if (!row) return;
      const e = byKey.get(row.dataset.k);
      if (ev.target.closest('.check')) { toggleWatched(e); return; }
      if (isSpinning()) return;
      show1(e);
      $('[data-ticket]').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('#list').addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('row')) { ev.preventDefault(); ev.target.click(); }
    });
    let tmr;
    $('#search').addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(renderList, 80); });

    // footer actions
    $('#csvBtn').addEventListener('click', () => {
      const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = show.sheet ? [['Title', 'Note', 'Release Year', 'Director', 'Year Watched', 'Rating', 'Picked by', 'I watched it'].map(cell).join(',')]
        .concat(show.episodes.map(e => [e.title, e.note, e.year, e.director, e.night, e.rating, e.picker, isWatched(e) ? 'yes' : ''].map(cell).join(',')))
        : films ? [['Title', 'Year', 'Released', 'Directed by', 'Runtime (min)', 'Note', 'Watched'].map(cell).join(',')]
        .concat(show.episodes.map(e => [e.title, e.year, e.airdate, e.director, e.runtime, e.tag, isWatched(e) ? 'yes' : ''].map(cell).join(','))) : [['Overall', 'Season', 'Episode', 'Title', 'Air date', 'Written by', 'Directed by', 'Watched'].map(cell).join(',')]
        .concat(show.episodes.map(e => [e.n, e.s, e.e, e.title, e.airdate, e.writer, e.director, isWatched(e) ? 'yes' : ''].map(cell).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }));
      a.download = `${show.slug}-${unit(show, 2)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    if (show.custom) {
      $('#refreshBtn').addEventListener('click', async () => {
        const b = $('#refreshBtn'); b.disabled = true; b.textContent = 'Checking...';
        try {
          const fresh = await fetchFromTVmaze(show.tvmaze, show);
          const added = fresh.episodes.length - show.episodes.length;
          custom[slug] = { ...fresh, color: show.color };
          if (!writeJSON(CUSTOM_KEY, custom)) throw new Error('storage');
          delete loaded[slug];
          toast(added > 0 ? `${added} new episode${added === 1 ? '' : 's'} added` : 'Already up to date');
          route();
        } catch (_) {
          b.disabled = false; b.textContent = 'Check for new episodes';
          toast('Couldn’t reach TVmaze. Check your connection.');
        }
      });
      $('#removeBtn').addEventListener('click', () => {
        if (!confirm(`Remove ${show.name} from this device? Your watched marks for it are kept in case you add it again.`)) return;
        delete custom[slug]; delete loaded[slug];
        writeJSON(CUSTOM_KEY, custom);
        if (state.pickFrom === slug) { state.pickFrom = 'all'; saveState(); }
        location.hash = '#/';
      });
    }

    renderChips(); renderPool(); renderList();
    if (meta && meta.count !== show.episodes.length) meta.count = show.episodes.length;
    if (preKey && byKey.has(preKey)) {
      show1(byKey.get(preKey));
      const row = document.querySelector(`.row[data-k="${preKey}"]`);
      if (row) scrollToRow(row);
    }
  }

  // ----- add a show -----
  async function fetchFromTVmaze(id, base) {
    const [info, eps] = await Promise.all([
      base ? Promise.resolve(null) : fetch(`https://api.tvmaze.com/shows/${id}`).then(r => { if (!r.ok) throw 0; return r.json(); }),
      fetch(`https://api.tvmaze.com/shows/${id}/episodes`).then(r => { if (!r.ok) throw 0; return r.json(); }),
    ]);
    const s = info || {};
    const episodes = eps.filter(e => e.number && (e.type || 'regular') === 'regular')
      .sort((a, b) => a.season - b.season || a.number - b.number)
      .map(e => {
        const synopsis = e.summary ? new DOMParser().parseFromString(e.summary, 'text/html').body.textContent.replace(/\s+/g, ' ').trim() : '';
        return EPClean.episode({ n: 0, s: Number(e.season), e: Number(e.number), title: e.name || `Episode ${e.number}`, alt: '', airdate: e.airdate || '', writer: '', director: '', runtime: e.runtime, tv: e.id,
          ...(synopsis && { synopsis, synopsisSource: 'tvmaze' }) });
      }).filter(Boolean);
    episodes.forEach((e, i) => { e.n = i + 1; });
    const years = base ? base.years : yearsLabel(s.premiered, s.ended);
    const slug = base ? base.slug : `tvm-${id}`;
    const show = EPClean.show(slug, {
      name: base ? base.name : s.name,
      years,
      network: base ? base.network : ((s.network || s.webChannel || {}).name || ''),
      tvmaze: id,
      color: base ? base.color : colorFor(s.name || String(id)),
      count: episodes.length,
      seasons: new Set(episodes.map(e => e.s)).size,
      source: 'TVmaze',
      updated: localToday(),
      episodes,
    });
    if (!show) throw new Error('not a show');
    return show;
  }
  const yearsLabel = (a, b) => {
    const y1 = (a || '').slice(0, 4), y2 = (b || '').slice(0, 4);
    if (!y1) return '';
    if (!b) return `${y1}–`;
    return y1 === y2 ? y1 : `${y1}–${y2}`;
  };

  function renderAdd() {
    setTheme(DEFAULT_ACCENT);
    setBar('Add a show', 'Search any TV show', true);
    view().innerHTML = `
      <section class="card">
        <label class="label" for="showSearch">Show name</label>
        <div class="section-head" style="margin:8px 0 0">
          <input class="search" id="showSearch" type="search" placeholder="e.g. Parks and Recreation" autocomplete="off" enterkeyhint="search" autofocus>
        </div>
        <div class="results" id="results"></div>
      </section>
      <p class="note">Episode lists come from TVmaze. Shows you add here are saved on this device.
      To have a show on every device, ask for it to be built in.</p>`;
    let tmr, seq = 0;
    const have = new Map(allShows().map(s => [s.tvmaze, s.slug]));
    const search = async () => {
      const q = $('#showSearch').value.trim();
      const box = $('#results');
      if (q.length < 2) { box.innerHTML = ''; return; }
      const my = ++seq;
      box.innerHTML = '<div class="status">Searching...</div>';
      try {
        const r = await fetch(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);
        if (!r.ok) throw 0;
        const data = await r.json();
        if (my !== seq) return;
        if (!data.length) { box.innerHTML = '<div class="status">No shows found. Try another spelling.</div>'; return; }
        box.innerHTML = data.slice(0, 10).map(({ show: s }) => {
          const net = (s.network || s.webChannel || {});
          const country = (net.country || {}).name || '';
          const facts = [yearsLabel(s.premiered, s.ended), net.name, country, (s.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · ');
          const inApp = have.get(s.id);
          return `<div class="result">
            <div><div class="name">${esc(s.name)}</div><div class="facts">${esc(facts)}</div></div>
            ${inApp ? `<a class="go" href="#/show/${encodeURIComponent(inApp)}" style="text-decoration:none">Open</a>` : `<button class="go" type="button" data-id="${esc(s.id)}">Add</button>`}
          </div>`;
        }).join('');
      } catch (_) {
        if (my === seq) box.innerHTML = '<div class="status">Couldn’t reach TVmaze. Check your connection and try again.</div>';
      }
    };
    $('#showSearch').addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(search, 300); });
    $('#results').addEventListener('click', async ev => {
      const b = ev.target.closest('button.go'); if (!b) return;
      b.disabled = true; b.textContent = 'Adding...';
      try {
        const show = await fetchFromTVmaze(+b.dataset.id);
        if (!show.episodes.length) throw new Error('empty');
        custom[show.slug] = show;
        if (!writeJSON(CUSTOM_KEY, custom)) { delete custom[show.slug]; throw new Error('storage'); }
        toast(`Added ${show.name} · ${show.episodes.length} episodes`);
        location.hash = `#/show/${encodeURIComponent(show.slug)}`;
      } catch (err) {
        b.disabled = false; b.textContent = 'Add';
        toast(err && err.message === 'empty' ? 'TVmaze has no episodes listed for that show yet.' : 'Couldn’t add it. Check your connection and try again.');
      }
    });
  }

  // ----- backup & sync (backup.js, loaded on first use) -----
  let backupLoad = null;
  const loadScript = src => new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  const loadBackup = () => backupLoad ||= Promise.all([loadScript('qr.js'), loadScript('backup.js'), loadScript('sync-merge.js')])
    .then(() => loadScript('autosync.js')).then(() => { window.EPAutoSync.init(syncCtx); return window.EPBackup; })
    .catch(err => { backupLoad = null; throw err; });
  // Saves a whole new state + custom shows, or neither (storage full), then reloads them in memory.
  function commitAll(newState, newCustom, opts) {
    const before = [localStorage.getItem(STATE_KEY), localStorage.getItem(CUSTOM_KEY)];
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(newCustom));
      localStorage.setItem(STATE_KEY, JSON.stringify(newState));
    } catch (_) {
      [STATE_KEY, CUSTOM_KEY].forEach((k, i) => { try { before[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, before[i]); } catch (_) {} });
      return false;
    }
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, readJSON(STATE_KEY, {}));
    state.shows = state.shows || {};
    for (const k of Object.keys(custom)) delete custom[k];
    Object.assign(custom, readCustom().out);
    // Only added shows can change here; built-in ones stay loaded (no refetch, and no re-read of a sheet-backed list)
    for (const k of Object.keys(loaded)) if (loaded[k].custom || custom[k]) delete loaded[k];
    syncChanged(opts);
    return true;
  }
  const backupCtx = { $, esc, view, setBar, setTheme, toast, route, metaFor, shortName, loadShow, fetchFromTVmaze, state, custom, commit: commitAll, DEFAULT_ACCENT };
  // What automatic sync needs. applied(): another device's changes just landed, so redraw where we are.
  const syncCtx = { state, custom, commit: commitAll, fetchFromTVmaze, loadBackup,
    applied: async () => {
      if (/^#\/(backup|import|sync)/.test(location.hash)) return;
      const y = window.scrollY, pick = openPick;
      await route();
      if (pick) await reopenPick(pick); // the same pick stays on the ticket; it just resets if it's gone
      window.scrollTo(0, y);
    } };

  // ---------- start ----------
  window.addEventListener('hashchange', route);
  loadIndex().then(route);
  // automatic sync is on for this device: start it (the scripts load in the background)
  if (readJSON('episode-picker-sync-v1', null)) loadBackup().catch(() => {});

  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !/[?&]nosw\b/.test(location.search)) {
    // An iPhone home screen app resumes the copy in memory instead of reloading, so a new version would
    // never show. Check for one whenever the app comes back to the front; when the new service worker
    // takes over (it skips waiting), reload once so the new files run. Not on first install, when
    // nothing controlled the page before.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      const go = () => location.reload();
      if (isSpinning()) setTimeout(go, 1500); else go();
    });
    navigator.serviceWorker.register('sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
    }).catch(() => {});
  }
})();
