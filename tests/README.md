# Tests

Playwright end-to-end tests for Episode Picker, plus the sync server's unit tests. Every browser runs
headless with sound off, in Chromium and WebKit (Safari's engine), and pages load with `?nosw` unless a
test is checking the service worker.

## Running them

First time on a Mac (or after a Playwright upgrade):

```bash
npm install
```

```bash
npx playwright install chromium webkit
```

Then:

```bash
npm test
```

That starts a local server of this folder on a random port, runs every suite and prints a summary.
Screenshots and temp files go to a temp folder printed at the end. Against the live site after a push:

```bash
npm run test:live
```

Run only some suites by name, for example `node tests/run.mjs ghibli simpsons`, or test another copy with
`node tests/run.mjs --base http://127.0.0.1:8417`.

## The suites

| Suite | What it checks |
| --- | --- |
| `main.test.mjs` | Home, Pick from, show pages, search, watched marks, Buffy + Angel watch order and crossovers, adding and removing a TVmaze show, phone width, CSV, unknown show |
| `scroll.test.mjs` | Deep links and "Show in list" land centred on long lists (off-screen seasons skip layout) |
| `season-button.test.mjs` | Per-season "Mark all watched" / "Unmark all", including inside a holiday filter |
| `ghibli.test.mjs` | Film collection: Director chips, film wording, decade groups, tags, home counts |
| `simpsons.test.cjs` | 824 episodes, holiday chips (Treehouse of Horror), season filter, offline cache |
| `synopses.test.mjs` | "What's it about?" collapsed by default, credits, Disney+ and film synopses, offline |
| `backup.test.cjs` | Backup file, sync link and QR round trips, merge and replace, bad input, size limits |
| `halloweenies.test.cjs` | Sheet-backed list with a stubbed sheet (`fixtures/halloweenies.csv`): live, down, renamed, cut, blank, edited |
| `auto-update.test.mjs` | An installed copy picks up a new deploy by itself when reopened, reloads once, no loop. Local only |
| `autosync.test.mjs` | Two devices syncing through a local copy of the sync Worker (never the real one), and the sync-code passkey (Chromium's virtual authenticator on `localhost`; a stand-in in WebKit). Local only |
| `security.test.mjs` | Crafted backup file, link, saved show, sync record and TVmaze answer never run script; the content policy and headers, at a Pages-style and a Cloudflare-style address. Outside addresses are stubbed. Local only |
| `moved.test.mjs` | The "we've moved" notice on the old addresses: the list arrives by link, by sync and by pasted code; nothing saved; sync server down. Local only |
| `../tools/sync-worker/test.mjs` | Sync merge and Worker unit tests. Local only |

## Keeping them current

- `main` uses the real TVmaze and runs once per engine. The whole set takes a few minutes in a row; suites don't share anything, so
  several `node tests/run.mjs <name>` can run at the same time.
- `autosync.test.mjs` adds its local sync server to the page's content policy as it serves it. The real policy never lists a local address.
- The cache name is read from `sw.js`, so bumping `CACHE` needs no test change.
- Some checks assert real totals: 6 shows, 1,391 episodes, 102 films, 824 Simpsons episodes, holiday
  counts. Adding a show or episodes means updating those numbers, mostly in `main.test.mjs` and
  `ghibli.test.mjs`.
- Long lists skip layout for off-screen sections, so Playwright can't jump to a far-down row by itself in
  WebKit. Tests scroll it into view with `scrollIntoView({ block: 'center' })` a few times first (see
  `centerOn` in `main.test.mjs`), and read text with `textContent` rather than `innerText`.
