# Sync Worker

Free automatic sync for Episode Picker: a Cloudflare Worker on the free plan (no card) with one KV namespace.
Each person has their own sync code (128 random bits, made on their first device). Other devices join with the code's link or QR.
The code is the only secret, and nobody signs in.

- `worker.mjs`: `GET /v1/s/<code>` reads the stored backup. `PUT /v1/s/<code>` merges a backup in and returns the result.
- `../../sync-merge.js`: the merge, shared with the app. The newest change wins per episode, so un-marking syncs. Show settings follow the newest change. Added shows union, and removing one removes it everywhere.
- `test.mjs`: `node tools/sync-worker/test.mjs` (no installs).

Free-plan limits (checked 2026-12-02): 100,000 Worker requests a day, and KV 100,000 reads and 1,000 writes a day with 1 write per second per key.
Over a limit, calls fail until 00:00 UTC and nothing is billed. The Worker skips the write when a sync changes nothing.

Deployed 2026-12-02 to Alex's Cloudflare account, beside his website: https://episode-picker-sync.ajazz16.workers.dev (KV namespace `SYNC`).
To ship a change to the Worker, run `npx wrangler deploy` in this folder (after `npx wrangler login` on a new Mac).

## Setup from scratch (already done)

1. Make a free Cloudflare account at dash.cloudflare.com. No card is needed.
2. In this folder, run `npx wrangler login`, then `npx wrangler kv namespace create SYNC`, and paste the printed id into `wrangler.toml`.
3. Run `npx wrangler deploy`. It prints the Worker's address (`https://episode-picker-sync.<you>.workers.dev`), which goes into the app.

To try it locally: `npx wrangler dev`, with `http://localhost:<port>` added to `ALLOWED_ORIGINS`.
