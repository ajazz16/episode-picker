# Episode Picker

Every episode of your shows, searchable, with a random episode picker. Installable on iPhone (Share > Add to Home Screen) and works offline.

Live: https://episodes.alexzarnoski.com (since 2026-12-14; a Cloudflare Worker with static assets, also still on https://episode-picker.ajazz16.workers.dev; deploy with `npm run deploy`, which builds `dist/` and runs `npx wrangler deploy`). The old GitHub Pages copy at https://ajazz16.github.io/episode-picker/ is still up; its saved data is separate because each address has its own storage. Both old addresses show a "we've moved" notice on the home screen (2026-12-30; `OLD_HOSTS` in `app.js`) that takes a person's list to the new one: by link in a browser, by sync code in an app added to the Home Screen or Dock, because that keeps its own storage. Neither may be switched off without Alex's go-ahead: the service worker passes a 404 page through, so anyone who hasn't moved loses the way to their list. The sync Worker accepts all three addresses (`ALLOWED_ORIGINS` in `tools/sync-worker/wrangler.toml`). Deploy the sync Worker with `npx wrangler deploy --config tools/sync-worker/wrangler.toml` (plain `cd` into its folder deploys the app instead).

## What it does

- **Random picker** on the home screen: pick from all shows, or choose one show. Each show's page has its own picker with season filters and "skip watched".
- **Search** every episode by title, writer, director, year, or codes like `S5E16`, `5x16`, `season 8`, `#300`.
- **Watched marks** and settings are saved in the browser.
- **Add a show** from TVmaze right in the app. Those shows are saved on that device only.
- **Watch orders** for shows that belong together (Buffy + Angel): one combined list in air order, a Next up button, and crossover episodes marked.

## Look

The design is called **Marquee night**: a dark cinema lobby, with each pick printed on a paper admit-one ticket under a row of marquee bulbs, and one gold button. It follows the phone's light or dark setting (the light version is warm paper with amber bulbs).

- Each show's colour (`color` in its JSON) tints the ticket's bulbs, the episode codes in its list and its home card. `setTheme()` in `app.js` also works out a lighter and a darker version of it, so the colour always reads as text on the dark page, the light page and the paper ticket, even for very dark colours like Buffy's.
- Bulb rows only ever show whole bulbs, spaced evenly to fit the width.
- The bulbs flicker while the ticket shuffles. With Reduce Motion on, the shuffle, the flicker and the card animations are off.
- `app.css` starts with the colour tokens for both themes. The ticket's markup is `ticketHTML()` in `app.js`; Backup & sync reuses the same card and button classes.

## Built-in shows

Built-in shows live in `shows/` and are on every device. To add one:

```bash
python3 tools/build_show.py "Buffy the Vampire Slayer" --wiki "Buffy the Vampire Slayer season {n}" --slug buffy --color "#5b1a2e"
```

It pulls the episode list from TVmaze, reads writer and director credits from Wikipedia's season pages, and prints every title or air date the two sources disagree on so they can be checked. It also adds each episode's synopsis (see below).

| Show | Episodes | Notes |
| --- | --- | --- |
| Bob's Burgers | 313 (S1 to S16) | |
| Buffy the Vampire Slayer | 144 (S1 to S7) | Air dates follow Wikipedia where TVmaze differs ("Earshot", "Teacher's Pet") |
| Angel | 110 (S1 to S5) | |
| The Simpsons | 824 (S1 to S38) | Holiday chips, with "Treehouse of Horror" standing in for Halloween. Includes the 8 Disney+ exclusives (built with `--extras "Disney+"`, since TVmaze doesn't have them): they sit after each season's broadcast episodes (S36E19 to E22, S37E16 to E19) with a Disney+ label, and the # numbers follow Wikipedia |

## Films

A built-in entry with `"kind": "films"` is a film collection instead of a TV show: each entry in `episodes` has an `id`, `title`, `year`, `airdate` (release date), `director`, `runtime`, a `link` to its Wikipedia article, and a `synopsis`. The app shows years and directors instead of season codes, groups the list by decade, and has a Director filter in place of season chips. Watched marks are keyed by `id`, so never change an id once it's published.

**Studio Ghibli** (`shows/ghibli.json`): 25 films, from Wikipedia's list of Studio Ghibli works, cross-checked with ghibli.jp (directors, years, runtimes) and TMDb (years). Edge cases are kept in and tagged:

- *Nausicaä of the Valley of the Wind* (1984): made at Topcraft before Ghibli was founded. Tagged "Before Ghibli".
- *Ocean Waves* (1993) and *Earwig and the Witch* (2020): premiered on Japanese TV. Tagged "TV film".
- *The Red Turtle* (2016): a co-production with Wild Bunch, directed by Michaël Dudok de Wit. Tagged "Co-production".

## Synopses

Every built-in episode and film has a short synopsis, bundled in its show file so it works offline. The ticket shows a "What’s it about?" button that opens it, with a credit line linking to where it came from.

- **TV episodes:** TVmaze's episode summary, as plain text. Where TVmaze has none (The Simpsons' Disney+ exclusives), the `ShortSummary` from Wikipedia's season page.
- **Films:** the opening paragraph of the Plot section of the film's Wikipedia article, cut to a few sentences to keep it spoiler-light.
- Each item records `synopsisSource` (`tvmaze` or `wikipedia`) and, for Wikipedia, `synopsisUrl`.
- Shows added in the app get TVmaze's summaries when added or refreshed.

**Licence:** synopsis text is from TVmaze (https://www.tvmaze.com) or Wikipedia, both under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Credit is given on each synopsis with a link back to the TVmaze episode page or the Wikipedia article. Text may be lightly trimmed (HTML removed, cast lists and notes dropped, films cut to a few sentences).

To refresh synopses without rebuilding a show (episode keys and order stay as they are):

```bash
python3 tools/synopses.py simpsons --wiki "The Simpsons season {n}"
python3 tools/synopses.py ghibli
```

## Halloweenies (a list the group keeps in a Google Sheet)

**Halloweenies** (`shows/halloweenies.json`) is the horror films watched at our yearly Halloweenies nights. The list lives in a Google Sheet that the group edits. The app reads it live, so a change there shows up in the app within about 5 minutes. No code change or deploy is needed.

- **How it's connected:** the sheet's MOVIES tab is published as CSV (File > Share > Publish to web, that one tab only, CSV). The link is the `sheet` field in `shows/halloweenies.json`. Only the published tab is public; the other tabs (trivia, filler) are not.
- **Columns** are found by their header names, so you can reorder them or add new ones. These are read: `Title`, `Release Year`, `Director`, `Year Watched`, `Rating`, and `Picked By` if it's added. Renaming one of these headers stops the app from reading that column.
- **Brackets** in a title, like `Maniac Cop (35mm - Mahoning Drive-In)`, are shown as a note under the title.
- **Ratings:** 👻 to 👻👻👻👻👻. Anything else (🏆 🥇 🥈 🥉 👽 🗑️) is shown as it is and filed under "Specials".
- **A row with no Year Watched** is listed at the top as "Not watched yet", so the sheet can double as the nominations list.
- **Filters:** Halloweenies year, rating and release decade replace the Director chips (`"filters"` in the JSON). The list is grouped by Halloweenies year (`"groupBy": "night"`).
- **Offline:** the app remembers the last list it read on each device. The saved copy in `shows/` is the fallback when the sheet has never been reached. Refresh that copy now and then with `node tools/build_sheet.mjs halloweenies`, which also updates the count in `shows/index.json`.
- **Safeguards:** the app refuses a sheet that looks broken and keeps showing the last good list, with a note at the bottom of the page saying what's wrong. A sheet counts as broken if one of the five columns above is missing, if it has no films, or if it has more than a quarter fewer films than the saved copy in `shows/`. The refresh tool refuses the same sheets. To recover, fix the sheet or restore it from File > Version history; the app picks it up within minutes. If films were removed on purpose, run `node tools/build_sheet.mjs halloweenies --force` and publish, so every device accepts the shorter list.
- **In the sheet itself:** protect the header row (Data > Protect sheets and ranges, "Only you") and name a version after each night (File > Version history > Name current version).
- **Watched marks** are keyed by title plus Halloweenies year, so fixing a title's spelling in the sheet clears that one film's watched mark.

`filmsheet.js` holds the sheet reader. Both the app and `tools/build_sheet.mjs` use it.

## Watch orders and crossovers

`shows/watch-orders.json` defines combined watch orders. The app interleaves the shows by air date, keeping each show in its own episode order (the first show listed wins a tie, since Buffy aired before Angel on shared nights).

Each entry in `crossovers` is either:

- `crossover`: a story that runs across both shows. `eps` lists the episodes in the order to watch them; the app shows "part 2 of 3" and links between them.
- `guest`: a character from the other show appears in one episode.

Only add a crossover when at least two sources confirm it (for Buffy + Angel: Doux Reviews' crossover guide, Wikipedia's episode summaries, TVmaze). Notes are written fresh, never copied.

## Holidays

`shows/holidays.json` maps a show to its holiday episodes, in calendar order: `{ "simpsons": [{ "id": "christmas", "name": "Christmas", "eps": ["1x1", ...] }] }`. A show with holidays gets a Holidays chip row that narrows the picker and the list. Ids are shared across shows where they mean the same holiday; The Simpsons uses `treehouse` ("Treehouse of Horror") in place of `halloween`.

Only add an episode when at least two independent sources confirm it (the show's wikis, TVmaze summaries, Wikipedia, published lists). A holiday only mentioned in a gag doesn't count.

## Backup & sync

The **Backup & sync** screen (linked at the bottom of the home page) saves everything on a device, moves it to another one, or keeps a person's devices in step automatically. Without automatic sync, nothing leaves the device except in the file or link you make.

- **Backup file**: a dated `episode-picker-backup-YYYY-MM-DD.json`. On iPhone it opens the share sheet, so it can go straight to Files or iCloud Drive. Restoring shows what's inside first, then offers **Merge** (adds the watched marks, keeps this device's settings) or **Replace** (this device ends up exactly like the file).
- **Sync link + QR code**: the same data, compressed into a link (`#/import/<code>`). Opening it shows the same Merge or Replace choice. Everything sits after the `#`, so it never reaches a server. With every built-in show fully watched the link is about 750 characters.

One format serves both, and is meant for automatic sync later (`backup.js` documents it):

```
{ "app": "episode-picker", "version": 1, "exported": "<ISO date>",
  "state":  <the whole episode-picker-v2 object>,
  "custom": { "<slug>": { "tvmaze": 123, "name": "...", "color": "#...", ... } } }
```

- Files keep the full episode lists of shows added from TVmaze, so a restore works offline. Links carry only each added show's TVmaze id, name and colour, and the other device fetches the episodes again (if TVmaze can't be reached, nothing is changed).
- In links, `watched` is packed by episode key, never by list position: TV marks are one bitset per show, season by season (`{ "n": [eps per season], "b": "<bits>" }`), and film ids travel as 24-bit hashes (`"h"`) matched against the other device's film list. Anything else goes as plain keys (`"x"`).
- Unknown settings are kept, so newer ones survive a trip through an older copy of the app. Added shows are different: they are rebuilt from a fixed list of fields (see Safety).
- Bump `version` only for a change older copies can't read; they then refuse the file with a "newer version" message instead of half-reading it.
- `qr.js` is a small QR encoder written for this app (no outside code).

### Automatic sync

Each person turns it on once and gets a sync code (128 random bits). Their other devices join by opening the sync link (`#/sync/<code>`) or scanning its QR. Nobody signs in: the code is the only secret. The Worker runs at `https://episode-picker-sync.ajazz16.workers.dev` (`DEFAULT_URL` in `autosync.js`; with it empty, the card is hidden).

- A device syncs when the app opens, when it comes back to the front, every 5 minutes while open, and a few seconds after a change.
- It sends backup format **version 2**, which is version 1 plus `sync`: change clocks for every watched mark, each show's settings, the top-level settings and each added show. `sync-merge.js` merges two of them. The newest change wins per episode, so un-marking syncs too. Marks made before sync was on count as undated, so they just combine.
- **Passkey:** the sync code can be kept in a passkey ("Save to a passkey" on the save-your-code step and the sync card; "Use a passkey instead" when sync is off). It isn't a sign-in and the Worker never sees it: the passkey's user id is `EP` + version byte + the code's 16 bytes, and the browser hands it back after Face ID or the device passcode, which leads to the usual "Turn on automatic sync?" screen. Saving again with the same code replaces the passkey. It belongs to the address it was made on and only works there: on `episodes.alexzarnoski.com` or `episode-picker.ajazz16.workers.dev` it is that address's alone; on the old `ajazz16.github.io` copy any page on that host (the other GitHub Pages projects on this account) could ask for it, still behind Face ID. The sync code works on every address. Needs iOS 16 or Safari 16.1 on a Mac; iCloud Keychain or the browser's password manager syncs it.
- The server is `tools/sync-worker/`, a Cloudflare Worker on the free plan with KV storage. It uses the same merge, and its README has the one-time setup. Files and links are still written as version 1.

## Safety

- **Added shows are checked wherever they come from** (a backup file, a sync link, the sync server, TVmaze, or an earlier save on this device). `EPClean` in `app.js` rebuilds each show and episode from a list of known fields with their types checked, and drops the rest. A new field on added shows must be added to that list. Text is escaped where it's put on the page, links out must be `https`, and an added show can't take a built-in show's place.
- **Content policy:** the `Content-Security-Policy` tag in `index.html` limits scripts to the app's own files and network calls to TVmaze, the Google Sheet and the sync server. It's a tag so GitHub Pages gets it too. **If the sync server moves or a new outside address is used, add it to `connect-src` there**, or the browser will block it.
- **Headers:** `tools/build-site.mjs` copies that policy into Cloudflare's `_headers` with the same security headers Family Recipes uses.
- **Sync records** delete themselves after 400 days without a sync, and are limited to 192 KB (see `tools/sync-worker/README.md`).
- `tests/security.test.mjs` tries all of this with made-up bad data.

## Files

- `index.html`, `app.js`, `app.css`: the app
- `backup.js`, `qr.js`: Backup & sync, loaded the first time that screen opens
- `autosync.js`, `sync-merge.js`: automatic sync (loaded with Backup & sync, or at start when it's on); `tools/sync-worker/`: its server
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and Home Screen install
- `shows/`: built-in show and film data (`index.json` lists them, `watch-orders.json` has watch orders and crossovers, `holidays.json` has holiday episodes)
- `filmsheet.js`: reads a film list published from a Google Sheet (Halloweenies)
- `tools/build_show.py`: builds a show file
- `tools/synopses.py`: adds or refreshes synopses in a show or film file
- `tools/build_sheet.mjs`: refreshes the saved copy of a sheet-backed film list

Run locally with `python3 -m http.server 8417` and open http://localhost:8417.
