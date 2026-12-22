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
