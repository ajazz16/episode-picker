Synopses session handover (branch claude/synopses-094690, commit b91895f, built on main 9f761a0)

Shared-file changes to watch when merging:
- sw.js: CACHE v6 -> v7 only. If another branch also bumps, take the next number.
- app.js: ticketHTML gains a `[data-about]` block (button.about-btn + #synopsis) between meta and links; new fillAbout(t, e) before spin();
  fillTicket's two "What's it about?" link lines are now wrapped in `if (!fillAbout(t, e)) { ... }` (Halloweenies also edits these lines:
  keep its Wikipedia-search fallback inside that block); spin() and the order page "All done" state hide `[data-about]`;
  fetchFromTVmaze's episode map now adds synopsis/synopsisSource from TVmaze `summary` (plain text via DOMParser).
- app.css: one block before `.ticket.empty .title` (.about, .about-btn, .synopsis) and one line in the reduced-motion block.
- README.md: "Plot summaries are never copied" sentence replaced; Films line mentions `synopsis`; new "Synopses" section before "Watch orders"; one Files bullet.
- shows/index.json untouched on purpose (the "Synopses: ... CC BY-SA 4.0" note is in each show file's `source` only).
- New: tools/synopses.py (in-place, asserts keys unchanged). build_show.py calls it. .gitignore: __pycache__/.
- Halloweenies films have no synopsis field, so they keep their link-out fallback unchanged.

Coverage: Bob's 313/313 TVmaze, Buffy 144/144 TVmaze, Angel 110/110 TVmaze, Simpsons 812 TVmaze + 8 Wikipedia (Disney+), Ghibli 25/25 Wikipedia. Nothing missing.
Tests: Node Playwright (Lofty Wings node_modules), 88 checks Chromium (--mute-audio) + WebKit, port 8441. Script: session scratchpad test.mjs.
