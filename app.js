// Episode Picker: every episode of your shows, searchable, with a random picker.
(() => {
  'use strict';

  // ---------- small helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const pad = n => String(n).padStart(2, '0');
  const code = e => `S${pad(e.s)}E${pad(e.e)}`;
  const epKey = e => `${e.s}x${e.e}`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtDate = iso => {
    if (!iso) return 'Air date unknown';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };
  const aired = e => !!e.airdate && e.airdate <= localToday();
  const PALETTE = ['#2f6f8f', '#4f7a2c', '#7a4fa0', '#b5651d', '#1f6f5c', '#8a2f6b', '#3d4f9e', '#9c3d2c', '#5e6b2a', '#a23e5a'];
  const colorFor = name => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
  const shade = (hex, f) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = s => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
    return '#' + [16, 8, 0].map(s => ch(s).toString(16).padStart(2, '0')).join('');
  };
  const DEFAULT_ACCENT = '#c8362b';

  // ---------- storage ----------
  const STATE_KEY = 'episode-picker-v2';
  const CUSTOM_KEY = 'episode-picker-custom-v1';
  const readJSON = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (_) { return fallback; } };
  const writeJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };

  const state = readJSON(STATE_KEY, { shows: {}, pickFrom: 'all' });
  state.shows = state.shows || {};
  const custom = readJSON(CUSTOM_KEY, {});
  const saveState = () => writeJSON(STATE_KEY, state);
  const showState = slug => (state.shows[slug] ||= { watched: [], seasons: null, skipWatched: false });

  // ---------- data ----------
  let builtIn = [];
  const loaded = {};
  async function loadIndex() {
    try {
      const r = await fetch('shows/index.json', { cache: 'no-cache' });
      builtIn = await r.json();
    } catch (_) { builtIn = []; }
    await migrateV1();
  }
  const allShows = () => {
    const ids = new Set(builtIn.map(s => s.tvmaze));
    const mine = Object.values(custom).filter(s => !ids.has(s.tvmaze)).map(s => ({ ...s, custom: true }));
    return [...builtIn, ...mine];
  };
  const metaFor = slug => allShows().find(s => s.slug === slug);
  async function loadShow(slug) {
    if (loaded[slug]) return loaded[slug];
    if (custom[slug]) return (loaded[slug] = { ...custom[slug], custom: true });
    const r = await fetch(`shows/${encodeURIComponent(slug)}.json`);
    if (!r.ok) throw new Error('missing show');
    return (loaded[slug] = await r.json());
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
  function setTheme(color) {
    const c = color || DEFAULT_ACCENT;
    document.documentElement.style.setProperty('--accent', c);
    document.documentElement.style.setProperty('--accent-deep', shade(c, 0.7));
    $('meta[name="theme-color"]').setAttribute('content', c);
  }
  function setBar(title, sub, back) {
    $('#barTitle').textContent = title;
    $('#barSub').textContent = sub || '';
    $('#barSub').hidden = !sub;
    // keep the button's grid slot even when hidden so the title stays centered
    $('#backBtn').style.visibility = back ? 'visible' : 'hidden';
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
    return `<div class="ticket empty" data-ticket aria-live="polite">
      <span class="show-name" data-show hidden></span>
      <span class="code" data-code>${esc(idle.code)}</span>
      <div class="title" data-title>${esc(idle.title)}</div>
      <div class="meta" data-meta>${esc(idle.meta)}</div>
      <div class="links" data-links></div>
    </div>`;
  }
  function fillTicket(root, show, e, { withShow = false } = {}) {
    const t = $('[data-ticket]', root);
    t.classList.remove('empty', 'spinning', 'landed');
    const sn = $('[data-show]', t);
    sn.hidden = !withShow; sn.textContent = withShow ? show.name : '';
    $('[data-code]', t).textContent = `Season ${e.s} · Episode ${e.e}${e.n ? ' · #' + e.n : ''}`;
    $('[data-title]', t).textContent = e.title;
    const credits = [
      e.writer ? `Written by <b>${esc(e.writer)}</b>` : '',
      e.director ? `Directed by <b>${esc(e.director)}</b>` : '',
    ].filter(Boolean).join('<br>');
    $('[data-meta]', t).innerHTML = `${aired(e) ? 'Aired' : 'Airs'} ${esc(fmtDate(e.airdate))}${credits ? '<br>' + credits : ''}`;
    const links = [];
    if (e.tv) links.push(`<a href="https://www.tvmaze.com/episodes/${encodeURIComponent(e.tv)}" target="_blank" rel="noopener">What's it about?</a>`);
    if (withShow) links.push(`<a href="#/show/${encodeURIComponent(show.slug)}">Open ${esc(show.name)}</a>`);
    $('[data-links]', t).innerHTML = links.join('');
    void t.offsetWidth;
    t.classList.add('landed');
  }
  let spinTimer = null;
  function spin(root, faces, onDone) {
    const t = $('[data-ticket]', root);
    clearTimeout(spinTimer);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || faces.length < 2) { onDone(); return; }
    t.classList.remove('empty', 'landed');
    t.classList.add('spinning');
    $('[data-links]', t).innerHTML = '';
    $('[data-meta]', t).textContent = 'Shuffling the deck...';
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

  // pool for one show, honoring its season filter and skip-watched toggle
  function poolFor(show) {
    const st = showState(show.slug);
    const seasons = st.seasons ? new Set(st.seasons) : null;
    const watched = new Set(st.watched);
    return show.episodes.filter(e => aired(e) && (!seasons || seasons.has(e.s)) && !(st.skipWatched && watched.has(epKey(e))));
  }

  // ---------- views ----------
  const view = () => $('#view');
  let cleanup = () => {};

  async function route() {
    cleanup(); cleanup = () => {};
    clearTimeout(spinTimer); spinTimer = null;
    const h = location.hash.replace(/^#/, '') || '/';
    const m = h.match(/^\/show\/([^/?]+)/);
    window.scrollTo(0, 0);
    if (m) return renderShow(decodeURIComponent(m[1]));
    if (h.startsWith('/add')) return renderAdd();
    return renderHome();
  }

  // ----- home -----
  function renderHome() {
    setTheme(DEFAULT_ACCENT);
    const shows = allShows();
    setBar('Episode Picker', `${shows.length} show${shows.length === 1 ? '' : 's'} · ${shows.reduce((a, s) => a + (s.count || 0), 0)} episodes`, false);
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
          <div><b>${s.count}</b> episodes${w ? ` · <b>${w}</b> watched` : ''}</div>
          <div class="progress" aria-label="${pct}% watched"><i style="width:${pct}%"></i></div>
        </div>
      </a>`;
    }).join('');

    view().innerHTML = `
      <section class="card picker" aria-label="Surprise me from any show">
        ${ticketHTML({ code: "Can't decide?", title: 'Surprise me', meta: 'Pick from all your shows, or choose one show below.' })}
        <button class="pick-btn" id="surpriseBtn" type="button">Pick a random episode</button>
        <div class="options">
          <div class="label" id="pickFromLabel">Pick from</div>
          <div class="chips" id="showChips"></div>
          <div class="pool" id="surprisePool"></div>
        </div>
      </section>
      <div class="section-head"><h2>Your shows</h2></div>
      <div class="shows">
        ${cards}
        <a class="add-card" href="#/add"><span><span class="plus">+</span>Add a show</span></a>
      </div>
      <p class="note">Shows marked “This device” were added in the app and live in this browser only.
      Built-in shows come from TVmaze and Wikipedia. Watched marks are saved in this browser.</p>`;

    const renderChips = () => {
      const wrap = $('#showChips');
      const opt = (slug, name, color) => `<button type="button" role="radio" class="chip show-chip" data-slug="${esc(slug)}" aria-checked="${state.pickFrom === slug}" aria-pressed="${state.pickFrom === slug}" style="--c:${esc(color)}">${esc(name)}</button>`;
      wrap.setAttribute('role', 'radiogroup');
      wrap.setAttribute('aria-labelledby', 'pickFromLabel');
      wrap.innerHTML = opt('all', 'All shows', 'var(--ink)') + shows.map(s => opt(s.slug, s.name, s.color || colorFor(s.name))).join('');
      const one = state.pickFrom !== 'all' && shows.find(s => s.slug === state.pickFrom);
      $('#surprisePool').textContent = one ? `Only ${one.name}` : `Any of your ${shows.length} show${shows.length === 1 ? '' : 's'}`;
      $('#surpriseBtn').disabled = !shows.length;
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
        toast('Nothing to pick. Check each show’s season filters and watched marks.');
        return;
      }
      const c = candidates[Math.floor(Math.random() * candidates.length)];
      const e = c.pool[Math.floor(Math.random() * c.pool.length)];
      const faces = candidates.flatMap(x => x.pool.slice(0, 40).map(p => ({ code: x.show.name, title: p.title })));
      spin(view(), faces, () => {
        setTheme(c.show.color || colorFor(c.show.name));
        fillTicket(view(), c.show, e, { withShow: true });
        btn.disabled = false;
      });
    });
    cleanup = () => setTheme(DEFAULT_ACCENT);
  }

  // ----- show page -----
  async function renderShow(slug) {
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
    setBar(show.name, `${show.years || ''}${show.network ? ' · ' + show.network : ''} · ${show.episodes.length} episodes`, true);
    const st = showState(slug);
    const seasons = [...new Set(show.episodes.map(e => e.s))].sort((a, b) => a - b);
    let current = null;

    view().innerHTML = `
      <section class="card picker" aria-label="Random episode picker">
        ${ticketHTML({ code: 'Up next', title: 'What are we watching?', meta: 'Hit the button and let fate decide.' })}
        <button class="pick-btn" id="pickBtn" type="button">Pick a random episode</button>
        <div class="btn-row" id="watchRow" hidden><button class="ghost" id="watchBtn" type="button">Mark as watched</button></div>
        <div class="options">
          <div class="label">Pick from seasons</div>
          <div class="chips" id="seasonChips"></div>
          <div class="toggles"><label><input type="checkbox" id="skipWatched"> Skip episodes I've watched</label></div>
          <div class="pool" id="pool"></div>
        </div>
      </section>
      <section aria-label="All episodes">
        <div class="section-head">
          <h2>All episodes</h2>
          <input class="search" id="search" type="search" placeholder="Search title, writer, year or S5E3" autocomplete="off" enterkeyhint="search">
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
        : `Episode data from ${esc(show.source || 'TVmaze')}, updated ${esc(fmtDate(show.updated))}.`}</p>`;

    // picker
    const renderPool = () => {
      const p = poolFor(show);
      $('#pool').textContent = p.length
        ? `${p.length} episode${p.length === 1 ? '' : 's'} in the pot`
        : 'Nothing left in the pot. Pick more seasons or unmark some watched episodes.';
      $('#pickBtn').disabled = p.length === 0 || isSpinning();
    };
    const renderChips = () => {
      const on = st.seasons ? new Set(st.seasons) : new Set(seasons);
      const allOn = on.size === seasons.length;
      $('#seasonChips').innerHTML = seasons.map(s => `<button type="button" class="chip" data-s="${s}" aria-pressed="${on.has(s)}" aria-label="Season ${s}">${s}</button>`).join('')
        + `<button type="button" class="chip small" data-all>${allOn ? 'None' : 'All'}</button>`;
    };
    $('#seasonChips').addEventListener('click', ev => {
      const b = ev.target.closest('.chip'); if (!b) return;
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
    const index = show.episodes.map(e => ({ e, text: norm([e.title, e.alt, e.writer, e.director, (e.airdate || '').slice(0, 4)].join(' | ')) }));
    const matches = q => {
      q = norm(q.trim());
      if (!q) return show.episodes;
      const m = q.match(/^s(?:eason)?\s*(\d{1,4})\s*(?:e(?:p(?:isode)?)?\s*(\d{1,3}))?$/) || q.match(/^(\d{1,4})x(\d{1,3})$/);
      if (m) { const s = +m[1], ep = m[2] ? +m[2] : null; return show.episodes.filter(e => e.s === s && (ep === null || e.e === ep)); }
      if (/^#\d+$/.test(q)) return show.episodes.filter(e => e.n === +q.slice(1));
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
    const renderList = () => {
      const q = $('#search').value;
      const res = matches(q);
      $('#count').textContent = q.trim() ? `${res.length} of ${show.episodes.length} episodes match` : `${show.episodes.length} episodes`;
      if (!res.length) { $('#list').innerHTML = '<div class="none">No episodes match that. Try a different word.</div>'; return; }
      const by = new Map();
      res.forEach(e => { if (!by.has(e.s)) by.set(e.s, []); by.get(e.s).push(e); });
      let html = '';
      for (const [s, eps] of by) {
        html += `<div class="season"><h3>Season ${s} <span>${yearsOf(s)}</span></h3><div class="rows">`;
        for (const e of eps) {
          const w = isWatched(e), up = !aired(e);
          const credit = [e.writer && 'Written by ' + e.writer, e.director && 'directed by ' + e.director].filter(Boolean).join(', ');
          const altLine = e.alt && q.trim() && norm(e.alt).includes(norm(q.trim())) ? `<span class="sub">also listed as ${hl(e.alt, q)}</span>` : '';
          html += `<div class="row${w ? ' watched' : ''}${up ? ' upcoming' : ''}${current && epKey(current) === epKey(e) ? ' current' : ''}" data-k="${epKey(e)}" tabindex="0" role="button" aria-label="${esc(code(e) + ' ' + e.title)}">
            <span class="se">${code(e)}</span>
            <span class="t">${hl(e.title, q)}${altLine}${credit ? `<span class="sub">${hl(credit, q)}</span>` : ''}</span>
            <span class="d">${up ? 'Upcoming' : esc(fmtDate(e.airdate))}</span>
            <button class="check" type="button" aria-label="Watched" aria-pressed="${w}" title="Mark as watched">${w ? '✓' : ''}</button>
          </div>`;
        }
        html += '</div></div>';
      }
      $('#list').innerHTML = html;
    };
    const byKey = new Map(show.episodes.map(e => [epKey(e), e]));
    $('#list').addEventListener('click', ev => {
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
      const lines = [['Overall', 'Season', 'Episode', 'Title', 'Air date', 'Written by', 'Directed by', 'Watched'].map(cell).join(',')]
        .concat(show.episodes.map(e => [e.n, e.s, e.e, e.title, e.airdate, e.writer, e.director, isWatched(e) ? 'yes' : ''].map(cell).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }));
      a.download = `${show.slug}-episodes.csv`;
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
      .map((e, i) => ({ n: i + 1, s: e.season, e: e.number, title: e.name || `Episode ${e.number}`, alt: '', airdate: e.airdate || '', writer: '', director: '', runtime: e.runtime, tv: e.id }));
    const years = base ? base.years : yearsLabel(s.premiered, s.ended);
    return {
      slug: base ? base.slug : `tvm-${id}`,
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
    };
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
            ${inApp ? `<a class="go" href="#/show/${encodeURIComponent(inApp)}" style="text-decoration:none">Open</a>` : `<button class="go" type="button" data-id="${s.id}">Add</button>`}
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

  // ---------- start ----------
  window.addEventListener('hashchange', route);
  loadIndex().then(route);

  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !/[?&]nosw\b/.test(location.search)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
