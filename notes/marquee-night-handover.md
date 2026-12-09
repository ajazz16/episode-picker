# Marquee night redesign: hand-over (2026-12-03)

Branch: claude/fresh-design-689ac2. Not pushed, not merged.

Alex picked direction A ("Marquee night") from six mocked directions. Review page with every round, the built screens in dark and light, and before/after: https://claude.ai/artifact/RfoN2xmtTrhx5EaH3LGBQh

What changed:
- app.css: rewritten. Dark first, light version under `prefers-color-scheme: light`. Tokens at the top. Every class the markup and tests use is kept.
- app.js: `setTheme()` now also sets `--acc-on-dark`, `--acc-on-light`, `--bulb-c` and `--bulb-l` (the show colour mixed toward white or black until it reads on each background), and no longer changes the theme-color meta. `setBar()` hides the back button instead of reserving its space, and shows "Episode Picker" with "Picker" in gold. `ticketHTML()` is now a marquee frame plus a paper ticket: show name and "Admit one" on top, tear line, and a stub with the old code line plus a big episode code (`data-big`). On Buffy + Angel the code line reads "Next up · Buffy" and the episode code sits on the stub.
- app.js: the off-screen size guess for long lists (`contain-intrinsic-size`) was re-measured for the new rows: 60px per heading, 86px per row on phones, 64px on desktop.
- index.html: theme-color per light and dark, `color-scheme`, a bulb row in the header (hidden on pages that have a ticket).
- sw.js: CACHE v12 -> v13.
- tests/ghibli.test.mjs: four checks read the button and ticket title with `textContent`, since CSS now uppercases them (`innerText` returns the uppercase).
- tests/run.mjs: the local test server sends `Content-Length` instead of streaming. With streamed responses, Chromium's service worker sometimes didn't take over a quick reload, so the synopses offline check failed about half the time. That depended only on timing, which the new CSS changed. Real hosts send a length.

Left as it was: the app icon (Alex didn't ask for a new one), all wording except the Buffy + Angel code line, every feature.

Known and harmless: in WebKit at 390px wide, Playwright's click on row 107 of Buffy can land between rows while off-screen seasons lay out. The old design does the same, and the suite runs at 1200px.

`npm test`: all 12 suites pass.
