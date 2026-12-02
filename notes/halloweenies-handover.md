Halloweenies session handover (branch claude/halloweenies-6e763d, commits 22a8cd2..HEAD, built on ghibli bf148e9)

What it is: a films show (`kind: "films"`) whose list is read live from the group's Google Sheet (MOVIES tab published as CSV).
The `sheet` link now points at the group's MASTER sheet (MOVIES tab only; other tabs verified not exposed).
Three corrections (Cemetery Man director, Deadtime Stories "Delman", New Nightmare 1994) are in the saved copy but were only made in Alex's test duplicate; until Alex copies them into the master, the live app shows the old values. Don't refresh the saved copy from the master before that, or the fixes in it get undone.
Resolved 2026-12-02: the master sheet has all three corrections; `node tools/build_sheet.mjs halloweenies` gives 77 films and no change to the saved copy, so refreshing from the master is safe again.
Safeguards (commit 8b450bd): a missing required column, an empty list, or >25% fewer films than the saved copy is refused; the last good list stays with a note. build_sheet.mjs refuses the same (--force for deliberate cuts).

Shared-file changes to watch when merging:
- sw.js: CACHE v4 -> v5; 'filmsheet.js' and 'shows/halloweenies.json' added to SHELL; comment on cross-origin. If Simpsons also bumps, take the next number.
- index.html: `<script src="filmsheet.js"></script>` before app.js.
- shows/index.json: Halloweenies entry appended after Ghibli.
- app.js: `code` null-safe year; `aired` treats films with no airdate as out; new FACETS/facetsOf/filmFilter (JSON `filters`), readSheet in loadShow (live CSV, 5 s timeout, last good read in localStorage `episode-picker-sheet-<slug>`); poolFor uses filmFilter instead of the inline director check; ticket shows note, rating, Halloweenies year, Wikipedia search link for films without `link`; renderShow facet chips, `groupBy: "night"`, rating column, film-note line, sheet CSV export, live/saved footer note.
- app.css: three lines at the end (.film-note, .d.rating, .ticket .rating).
- README.md: new "Halloweenies" section before "Watch orders", two file-list lines.
- New files: filmsheet.js, tools/build_sheet.mjs, shows/halloweenies.json.
- .claude/launch.json has an uncommitted "halloweenies" entry on port 8432 (not committed on purpose).

Tests: Node Playwright (Lofty Wings node_modules), 78 checks over Chromium (--mute-audio) + WebKit, all pass; sheet is stubbed with page.route (live / down / edited). Ghibli director chips and Bob's season chips re-checked.
