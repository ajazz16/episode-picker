Ghibli session handover (branch claude/ghibli-4ce24f, commit bf148e9)

Shared-file changes to watch when merging with the Simpsons branch:
- sw.js: CACHE bumped v3 -> v4, 'shows/ghibli.json' added to SHELL. If Simpsons also bumps to v4, take v5.
- shows/index.json: Ghibli entry appended at the end (kind "films").
- app.js: `code`/`epKey` now use `e.id` for films; new `isFilms`, `unit` helpers; `poolFor` gained a director filter;
  route regex accepts `/show/<slug>/<film-id>`; home bar/card/button wording; show page has films branches.
- app.css: one line, `.season h3.decade { text-transform: none; }`.
- README.md: new "Films" section after the built-in shows table.

Tests: Node Playwright (from a game folder's node_modules, Python Playwright's browsers are missing), 55 checks x Chromium + WebKit, all pass.
Server for this session ran on port 8431.
