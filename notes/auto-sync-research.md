# Automatic sync for Episode Picker: free options (research, 2026-12-02)

Nothing built, no accounts made. Scale assumed: a handful of people, a few devices each, maybe tens of syncs per person per day. Data is small (the backup branch's sync code already packs watched marks into a few KB).

## Short answer

**Recommended: a tiny Cloudflare Worker with KV storage, keyed by a secret "sync code".** No sign-in at all: one device makes a random code, the other devices join by scanning the QR or opening the link the backup branch already builds. Free plan needs no card, and our use is about 1% of the daily limits.

**No-new-account fallback: Google Apps Script** bound to a Sheet in Alex's Google account. Same "sync code" design, slower (1 to 3 s per call), and Google says its quotas can change without notice.

## Comparison

| Option | Free, no card? | Free limits that matter | Sign-in on iPhone home-screen app | Data sits | Main risk |
|---|---|---|---|---|---|
| **Cloudflare Worker + KV** | Yes | 100k Worker requests/day; KV 100k reads, 1,000 writes/day, 1 write/s per key | None (sync code) | Cloudflare, Alex's account | Over a limit = calls fail until 00:00 UTC (no bill) |
| Cloudflare Worker + D1 | Yes | 5M rows read, 100k rows written/day, 5 GB | None (sync code) | Same | Same; enforced since 2026-09-01 |
| Google Apps Script + Sheet | Yes (Alex's existing Google account) | Per-owner quotas; "subject to change at any time, without notice" | None (sync code) | Alex's Google Drive | Slow, CORS needs a `text/plain` POST trick, quota changes |
| GitHub Gist + personal token | Yes | 5,000 API calls/hour per token | Paste a token into each device | A secret gist in each person's GitHub | Every friend needs a GitHub account and a token; token lives in localStorage |
| GitHub device-flow OAuth | Yes | Same | Code-entry flow, but GitHub's OAuth endpoints don't allow browser calls (CORS), so it needs a proxy anyway | Same | Needs a server, which brings us back to the Worker |
| Firebase (Spark) | Yes, no payment info | Firestore 50k reads, 20k writes/day, 1 GiB | Anonymous auth works; Google sign-in popups are fragile in standalone iOS web apps | Google Cloud | Google pricing changes (Cloud Storage now needs billing for new buckets per one third-party report) |
| Supabase (Free) | Yes (third-party sources say no card) | 500 MB DB, 2 projects | Email magic link opens Safari, not the home-screen app | Supabase | **Pauses after about a week of low activity.** Bad fit for a TV app used in bursts |
| PocketBase on PocketHost | Free tier, 1 project | "Fair use", hibernates when idle | PocketBase auth, same magic-link problem | PocketHost | Pricing and free tier changing with PocketHost 3.0 |
| iCloud (CloudKit JS) | **No** in practice | Apple publishes no free-tier numbers | Apple ID sign-in dialog | iCloud | Needs a CloudKit container, which needs the paid Apple Developer Program |

Others considered and dropped: jsonbin-style hosted JSON stores (small vendors, shutdown risk, keys in the page), Deno Deploy KV (not checked; Cloudflare covers the same ground with better-documented limits).

## Why the Worker wins

- **Free and safe:** the free plan has hard daily caps that fail requests instead of billing, so a bug can't cost money.
- **No logins:** friends never make an account. The sync code is the only secret, like a shared-album link. Each person or household gets its own code.
- **Fits the backup branch:** the payload is the same `{app, version, exported, state, custom}` object. `normalize()` validates what comes back, and `merged()` already does the union.
- **Easy to undo:** if Cloudflare changes terms, the client-side half still works with export/import, and the Worker is about 60 lines that could move to Apps Script.

KV is eventually consistent (another device can see an old copy for up to about a minute) and allows 1 write per second per key. That's fine here because the client keeps its own marks and merges again on the next sync, so nothing is lost, only delayed. If that delay ever bothers us, D1 is a drop-in swap on the same free plan.

## Conflicts: union is not quite enough

Union of watched marks is right for adding. But with a pure union, **un-marking an episode never syncs**: the other device puts it back. Proposal for backup format **version 2**:

- Per show, keep `watched` (as now) plus `unwatched: {"3x9": "<ISO time>"}` tombstones for marks removed on this device, and a `marked` time per key (or one `changed` map holding both).
- Merge per episode: the newest change wins (marked vs unmarked). With no times (a v1 file), fall back to today's union.
- Settings (season filter, pick-from, skip-watched, accent): newest `exported` wins per show, simple last-writer-wins.
- Added (custom) shows: union by slug; on a clash, newest wins.
- `normalize()` keeps accepting v1, so old backup files and codes still import.

## Rough build plan (after the backup branch lands)

1. **Format v2** in `backup.js`: tombstones and times, v1 still readable. Unit-test the merge with Node (mark on A, unmark on B, both offline, then sync).
2. **Worker** (`tools/sync-worker/`, deployed by Alex with `wrangler`): `GET /s/:code` returns the stored backup; `PUT /s/:code` merges the incoming backup into the stored one with the same merge function and returns the result. CORS allowed only for the GitHub Pages origin. Codes are 128-bit random, so they can't be guessed. Reject bodies over about 64 KB.
3. **App:** a "Turn on auto-sync" switch on the Backup & sync screen: makes a code, shows the existing QR/link for other devices. Sync on app open, on `visibilitychange`, and a few seconds after a change (debounced). Offline: queue and retry. Show "Synced 2 min ago".
4. **Tests:** Playwright (silent, per the house rules) with the Worker stubbed through `page.route`, Chromium and WebKit; plus one run against `wrangler dev` locally.
5. **Alex's one-time setup:** make a free Cloudflare account (no card), create one KV namespace, run `wrangler deploy` once. About 10 minutes, which I can walk through.

Write budget check: KV allows 1,000 writes/day across the account. Debounced, a heavy evening is maybe 20 writes per person. Ten active people is about 200/day.

## Questions to settle with Alex

1. One code per person, or a shared household code (everyone's marks mixed)?
2. Is a Cloudflare account OK, or would he rather stay inside Google (Apps Script, slower, no new account)?
3. Should un-marking sync (needs format v2), or is union-only fine for a first cut?

## What I checked (two sources each)

- **Cloudflare Workers free:** 100k requests/day from developers.cloudflare.com/workers/platform/limits and the Workers pricing page; DEV Community post agrees. No card: cloudflare.com "Start building for free, no credit card required" and the docs saying accounts start on Workers Free by default.
- **Workers KV:** 100k reads, 1,000 writes/day, 1 write/s per key from developers.cloudflare.com/kv/platform/limits; the Cloudflare blog post introducing the KV free tier gives the same daily numbers.
- **D1:** 5M reads, 100k writes/day, 5 GB from developers.cloudflare.com/d1/platform/pricing and the 2026-09-01 changelog on free-tier enforcement.
- **Apps Script:** quota table and "subject to change without notice" from developers.google.com/apps-script/guides/services/quotas; per-owner counting from the google-apps-script-community group. CORS trick (`text/plain` body, follow redirect) from tanaikech's write-up and Stack Overflow answers; **not tested**, would prototype first.
- **GitHub:** api.github.com allows CORS from any origin (GitHub docs, "Using CORS and JSONP"); 5,000 calls/hour (GitHub rate-limit docs and a KodeKloud summary). OAuth endpoints don't support browser calls: GitHub's OAuth docs (no CORS preflight) and the octocus/github-oauth-proxy README; device flow in the browser needing a server from Andrea Zonca's 2025 post.
- **Firebase:** no payment info needed and 50k/20k/1 GiB from firebase.google.com/docs/projects/billing/firebase-pricing-plans and cloud.google.com/firestore/pricing. Cloud Storage billing change is one third-party source only.
- **Supabase:** pausing after a week of low activity from supabase.com/docs/guides/platform/free-project-pausing and supabase.com/pricing; 500 MB and 2 projects from the pricing page. No-card claim is only from third parties (Medium, Neon).
- **PocketHost:** 1 free project and fair use from pockethost.io/docs/faq and /docs/usage-limits; a DEV comparison has numbers I couldn't confirm.
- **CloudKit:** Apple's CloudKit JS docs require an existing CloudKit app (container); Apple forum threads say no free-tier numbers are published. I did not find a free path without the $99/year program, but only had Apple's docs plus forums, so this is the least verified row.
- Not checked against sources: the iOS standalone-app sign-in fragility for Google and magic links. That's from general knowledge of how home-screen web apps open links in Safari; worth a quick simulator test if we go that way.

## Decisions (Alex, 2026-12-02) and what's built

- Cloudflare Worker + KV. One sync code per person. Un-marking syncs.
- Branch `claude/autosync` (worktree `.claude/worktrees/autosync`, off main 9f761a0), committed locally, not pushed:
  - `sync-merge.js` (repo root, classic script, `globalThis.EpisodeSync`): `stamp(sync, seen, state, custom, now)` records changes since the last stamp as signed clocks; `merge(a, b)` gives the newest change per episode (ties go to watched), newest show settings, newest top-level settings, added shows with their own clock (removal syncs). Undated data (v1, pre-sync marks) is time 0, so it unions.
  - Synced backup = backup format **version 2** plus `sync: { marks, showAt, stateAt, customAt }`.
  - `tools/sync-worker/` contains worker.mjs, wrangler.toml (KV id placeholder), README with Alex's setup, and test.mjs (12 Node checks, all pass). Not yet run under wrangler: that needs `npx wrangler` (a download) and Alex's account.
- **For the backup session / whoever merges:** backup.js `normalize()` should accept version 2 and keep `sync`; its `VERSION` stays 1 for files until the app wiring lands. Nothing on this branch touches backup.js, app.js or sw.js.
- Left for after the backup branch lands: app wiring (load sync-merge.js, call `stamp` in `saveState`, keep `seen` + `sync` in a new localStorage key, a "Turn on auto-sync" switch on Backup & sync, sync on open, on visibilitychange and debounced after changes, Playwright with the Worker stubbed) and the sw.js cache bump.

## Update: app wiring done (branch claude/autosync, rebased on main 4977a1b, commits 33dd1e6 + 8f6f6d6, local only)

Merge notes for main:
- New files: autosync.js, sync-merge.js, tools/sync-worker/ (worker.mjs, wrangler.toml, README.md, test.mjs).
- app.js: writeJSON notifies sync on state/custom saves (`syncChanged`); commitAll(newState, newCustom, opts) also notifies; loadBackup also loads sync-merge.js + autosync.js and calls EPAutoSync.init(syncCtx); route() accepts `#/sync/<code>` (B.renderJoin); at start, if `episode-picker-sync-v1` is in storage, loadBackup() runs in the background.
- backup.js: VERSION stays 1 for files and links, READS = 2; normalize() keeps `sync`; new Automatic sync card (first on #/backup, only when a Worker URL is set), renderJoin, copyText helper (the link copy button uses it too); the privacy note changes wording when sync is on.
- sw.js: CACHE v8 -> v9, SHELL adds sync-merge.js and autosync.js.
- README: "Automatic sync" subsection under Backup & sync, plus a Files bullet.
- `DEFAULT_URL` in autosync.js is '' until Alex deploys the Worker, so the card is hidden and the live app is unchanged. Tests set window.EP_SYNC_URL.
- .claude/launch.json in the worktree has an uncommitted "autosync" entry on port 8434, serving the app plus the real Worker with in-memory KV.

Tests: tools/sync-worker/test.mjs has 12 checks. The e2e test (scratchpad e2e-autosync.mjs, Node Playwright from Lofty Wings) has 10 checks x Chromium (--mute-audio) + WebKit = 20, all pass. They run two browser "devices" through the real Worker code: join by link, un-mark propagates, mark comes back on visibilitychange, no write when nothing changed, server down then catch-up, v2 import and v3 refused, turn off, bad link.
Not run: Alex's existing suites (they live in other sessions' scratch folders).
Known limit (fixed 2026-12-02, branch claude/sync-keep-pick-bdeca8): when another device's changes land, the current screen redraws. The open pick now stays: each view records `openPick` ({ slug, key }) and a `reopenPick` that puts it back after `route()` in `syncCtx.applied` (home ticket, show page ticket with its watched button, a selected episode on a watch order page). If the pick is gone, the ticket resets as before. No new wording.
