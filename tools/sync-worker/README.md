# Sync Worker

Free automatic sync for Episode Picker: a Cloudflare Worker on the free plan (no card) with one KV namespace.
Each person has their own sync code (128 random bits, made on their first device). Other devices join with the code's link or QR.
The code is the only secret, and nobody signs in.

- `worker.mjs`: `GET /v1/s/<code>` reads the stored backup. `PUT /v1/s/<code>` merges a backup in and returns the result.
- `../../sync-merge.js`: the merge, shared with the app. The newest change wins per episode, so un-marking syncs. Show settings follow the newest change. Added shows union, and removing one removes it everywhere.
- `test.mjs`: `node tools/sync-worker/test.mjs` (no installs).

Free-plan limits (checked 2026-12-02): 100,000 Worker requests a day, and KV 100,000 reads and 1,000 writes a day with 1 write per second per key.
Over a limit, calls fail until 00:00 UTC and nothing is billed. The Worker skips the write when a sync changes nothing.

- **Expiry:** every write sets a 400 day expiry. KV can only extend one by writing again, so the record carries its write date and a sync that changes nothing renews it only when that is over 30 days old (about 12 extra writes a year per person). Nobody loses anything if a record expires: each device keeps its own list and the next sync makes the record again. Records from before this (2026-12-22) get an expiry the next time their owner syncs; ones nobody syncs again stay until deleted by hand.
- **Size:** 192 KB for a request and for the merged record. Every built-in episode marked is 46 KB; 20 added shows of 150 episodes on top make 131 KB. A request that says it is bigger is refused unread, and one that doesn't say is cut off at the limit.
- **Request limits (2026-12-30):** per visitor, 120 requests a minute and 30 syncs a minute that store something (`[[ratelimits]]` in `wrangler.toml`). Over the limit the Worker answers 429 and the app says the server is busy and tries again at its next sync. Cloudflare counts per location and only roughly, and someone patient or with many addresses can still use up the day's 1,000 writes. That stops syncing until 00:00 UTC; nobody loses their list and nothing is billed. This works on the workers.dev address, so the Worker doesn't have to move.

Deployed 2026-12-02 to Alex's Cloudflare account, beside his website: https://episode-picker-sync.ajazz16.workers.dev (KV namespace `SYNC`).
To ship a change to the Worker, run `npx wrangler deploy --config tools/sync-worker/wrangler.toml` from the repo's main folder (after `npx wrangler login` on a new Mac). Always name the config: without it, even in this folder, Wrangler picks the website's `wrangler.jsonc` (seen with 4.177.0).

## Setup from scratch (already done)

1. Make a free Cloudflare account at dash.cloudflare.com. No card is needed.
2. In this folder, run `npx wrangler login`, then `npx wrangler kv namespace create SYNC --config wrangler.toml`, and paste the printed id into `wrangler.toml`.
3. Run `npx wrangler deploy --config wrangler.toml`. It prints the Worker's address (`https://episode-picker-sync.<you>.workers.dev`), which goes into the app.

To try it locally: `npx wrangler dev --config wrangler.toml`, with `http://localhost:<port>` added to `ALLOWED_ORIGINS`.
