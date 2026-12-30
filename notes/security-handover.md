Security fixes hand-over (2026-12-22, branch claude/security-fixes)

What changed
- app.js: EPClean rebuilds every added show from known, type-checked fields. Used when the app starts, after an import, on
  what sync brings back and on TVmaze's answers. Shows saved earlier are cleaned and saved again on the first open; an honest
  one comes out byte for byte the same. Every value put on the page is escaped, and links out must be https.
- A show whose slug matches a built-in one no longer replaces it (the app has only ever made `tvm-<id>` slugs).
- index.html: content policy tag. build-site.mjs: security headers, with the policy copied from index.html.
- sync Worker: 400 day expiry renewed by use, 192 KB limit checked before and while reading.
- sw.js: cache v14, so installed copies switch over by themselves.

Decisions
- Unknown settings in `state` are still kept (they never reach the page as HTML); unknown fields on added shows are not.
- A bad optional field is dropped and the show still imports. A show with no TVmaze id or name, or an episode with no season,
  number or title, makes the whole file invalid, as before.
- style-src allows inline styles because show colours are set with style attributes.
- The policy lists https://*.googleusercontent.com because Google redirects a published sheet there.
- Cloudflare adds its Web Analytics script to episodes.alexzarnoski.com and the policy blocks it. Alex chose to keep it blocked
  (2026-12-22), so the "blocked" message for static.cloudflareinsights.com in the browser console is expected.

Checked against the real thing: the sheet and TVmaze through the policy (Chromium and WebKit), the Worker and the site's headers
in `wrangler dev`. The live sync storage was not read, so the size limit comes from worked-out records.

Added 2026-12-30 (branch claude/beta-cleanup)
- The sync Worker limits requests per visitor with Cloudflare's rate limiting binding, so it stays on its workers.dev address.
  Tried in `wrangler dev`: 30 of 40 writes and 80 of the next 100 reads got through in one minute, and the next minute was normal.
- The audit's point about friends' first names was wrong: "picker" is empty in all 77 rows of shows/halloweenies.json, in every
  version in git, and the live sheet has no such column. Nothing to remove. If the group ever adds a "Picked By" column, the
  names would show in the public app and, after a refresh of the saved copy, in this repo.
- "We've moved" notice on the two old addresses, live 2026-12-30. Next step, only when Alex says so: switch them off after people have had
  a couple of weeks (workers_dev false in wrangler.jsonc, GitHub Pages off). A passkey saved at an old address doesn't work at the new
  one; the sync code does. The Home Screen steps were tested with a stand-in for iOS's app mode, not on an iPhone.
