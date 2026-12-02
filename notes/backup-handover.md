Backup & sync session handover (branch claude/backup-30c977, commit 659e13b, on top of main 9f761a0)

What it is: a "Backup & sync" screen (#/backup, linked at the bottom of home) with a backup file (export / restore)
and a sync link + QR code (#/import/<code>). Restore and link both show a summary, then Merge or Replace.

Shared-file changes to watch when merging:
- sw.js: CACHE v6 -> v7; 'qr.js', 'backup.js' added to SHELL. If another branch also bumps, take the next number and keep both SHELL additions.
- app.js: route() gains a /backup|/import branch (3 lines before `return renderHome()`); home gets one `.order-link` to #/backup after the shows grid;
  a new block before "---------- start ----------": loadScript/loadBackup (lazy-loads qr.js + backup.js), commitAll (atomic save of state+custom), backupCtx.
  Nothing else in app.js changed. backupCtx passes loadShow, so Halloweenies' sheet-backed loadShow is used automatically for film id hashing.
- app.css: one block at the end ("backup & sync").
- README.md: new "Backup & sync" section before "Files", one Files bullet.
- index.html: untouched (scripts load on demand).
- New files: backup.js, qr.js (QR encoder written from the spec, no outside code).
- .claude/launch.json has an uncommitted "backup" entry on port 8433 (not committed on purpose).

Format v1: { app: "episode-picker", version: 1, exported, state: <whole episode-picker-v2>, custom: {slug: {...}} }.
Files keep custom shows' full episode lists; links carry tvmaze id, name, colour only and refetch (abort with nothing changed if TVmaze is down).
Unknown per-show fields (e.g. Halloweenies' st.facets) are kept.
Links: watched packed by key (TV: one bitset per show by season, film ids: 24-bit FNV hash matched against the receiver's film list).

Sizes (link length incl. origin): every built-in show fully watched + 6 added shows: ~745 chars, QR v22.
Random half-watched worst case (incompressible): ~1240 chars, QR v29. Built-ins + Halloweenies (77 films) all watched: code 848 chars.

Tests: Node Playwright (Lofty Wings node_modules), 52 checks x Chromium (--mute-audio) + WebKit = 104, all pass. TVmaze is stubbed in-page
(WebKit's page.route doesn't see the cross-origin fetch). QR checked with Apple Vision at versions 3 to 40 and off the phone screenshot.
