// Turns a film list kept in a spreadsheet (published as CSV) into film entries for Episode Picker.
// Used by the app (live sheet) and by tools/build_sheet.mjs (the saved copy in shows/).
// Columns are found by header name, so extra columns and a different column order are fine.
(function (root) {
  'use strict';

  // RFC 4180 CSV: quoted fields, "" escapes, commas and newlines inside quotes.
  function parseCSV(text) {
    const rows = [];
    let row = [], f = '', q = false;
    text = String(text || '').replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows;
  }

  const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const GHOST = '👻';

  // Which header holds what. Matched case-insensitively, ignoring spaces and punctuation.
  const COLS = {
    title: ['title', 'film', 'movie'],
    year: ['releaseyear', 'released', 'year'],
    director: ['director', 'directors', 'directedby'],
    night: ['yearwatched', 'watched', 'halloweenies'],
    rating: ['rating', 'score'],
    picker: ['pickedby', 'picker', 'picked'],
  };
  // Columns the list can't do without. If one goes missing (a renamed or deleted header), the sheet is refused.
  const REQUIRED = { title: 'Title', year: 'Release Year', director: 'Director', night: 'Year Watched', rating: 'Rating' };
  // A list that suddenly loses more than this share of its films is refused too (rows deleted by mistake).
  const MAX_DROP = 0.25;

  class SheetProblem extends Error {}

  function filmsFromCSV(text) {
    const rows = parseCSV(text).filter(r => r.some(c => c.trim()));
    if (!rows.length) throw new SheetProblem('the sheet is empty');
    const head = rows[0].map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
    const col = {};
    for (const [k, names] of Object.entries(COLS)) {
      const i = names.map(n => head.indexOf(n)).find(i => i >= 0);
      if (i !== undefined) col[k] = i;
    }
    const missing = Object.keys(REQUIRED).filter(k => col[k] === undefined).map(k => `"${REQUIRED[k]}"`);
    if (missing.length) throw new SheetProblem(`the ${missing.join(', ')} column${missing.length > 1 ? 's are' : ' is'} missing`);
    const cell = (r, k) => col[k] === undefined ? '' : String(r[col[k]] ?? '').trim();
    const num = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
    const used = new Set();
    const films = [];
    for (const r of rows.slice(1)) {
      const raw = cell(r, 'title');
      if (!raw) continue;
      // "Maniac Cop (35mm - Mahoning Drive-In)": the bracket is a note, shown under the title.
      const m = raw.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
      const title = m && m[1] ? m[1] : raw;
      const night = num(cell(r, 'night'));
      const rating = cell(r, 'rating');
      const ghosts = [...rating].filter(c => c === GHOST).length;
      // Watched marks are keyed by id, so it uses only the title and the night it was watched.
      let id = `${slug(title) || 'film'}-${night || 'next'}`;
      for (let k = 2; used.has(id); k++) id = `${slug(title)}-${night || 'next'}-${k}`;
      used.add(id);
      films.push({
        id, title,
        note: m && m[1] ? m[2].trim() : '',
        year: num(cell(r, 'year')),
        director: cell(r, 'director'),
        night,
        rating: ghosts ? GHOST.repeat(ghosts) : rating,
        ghosts,
        picker: cell(r, 'picker'),
      });
    }
    // Newest Halloweenies first (films not watched yet on top), keeping the sheet's order within a night.
    films.forEach((f, i) => { f._i = i; });
    films.sort((a, b) => (b.night || 9999) - (a.night || 9999) || a._i - b._i);
    films.forEach((f, i) => { delete f._i; f.n = i + 1; });
    return films;
  }

  // Throws a SheetProblem when the new list is much shorter than the last good one.
  function checkSize(films, lastCount) {
    if (!films.length) throw new SheetProblem('the list is empty');
    if (lastCount && films.length < lastCount * (1 - MAX_DROP))
      throw new SheetProblem(`it has ${films.length} films where it had ${lastCount}`);
  }

  const api = { parseCSV, filmsFromCSV, checkSize, SheetProblem, REQUIRED, MAX_DROP };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FilmSheet = api;
})(typeof self !== 'undefined' ? self : this);
