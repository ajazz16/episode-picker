# Simpsons session hand-over (branch claude/simpsons-b91345, commit 3cd6f27)

## Merge notes for main
- Shared files touched: app.js (1 line: `dense` class on #seasonChips), app.css (dense chip rules + `content-visibility` on `.season`), sw.js (CACHE v3 -> v4), shows/index.json (simpsons entry appended), README.md (table row, new "Holidays" section, Files bullet). If Ghibli also bumps CACHE, take the higher number.
- tools/build_show.py: anthology episodes (NumParts without EpisodeNumber2_1) are now one episode with joined segment credits; html.unescape for titles. Doesn't change any existing show's output logic.

## Data
- 812 episodes, S1 to S38 (810 aired by 2026-12-02). Wikipedia per-season counts match for S1 to S35. Wikipedia total 826: S36 +4 and S37 +4 Disney+ exclusives ("not a part of the normal season"), S38 +6 (Disney+ and episodes TVmaze doesn't list yet, S38E12 to E15).
- 34 title spelling differences, Wikipedia wins, TVmaze kept as alt.

## Holidays (86 entries, 85 episodes)
New Year's 1, Valentine's Day 8, St. Patrick's Day 2, Easter 3, Whacking Day 1, Mother's Day 3, Father's Day 1, Treehouse of Horror 41, Thanksgiving 6, Christmas 20.
Sources: simpsons.fandom.com categories, simpsonswiki.com (Wikisimpsons) categories/pages, TVmaze summaries, Wikipedia episode articles + "Simpsons Christmas episodes" navbox.

## Left out
Only one source:
- Principal Charming (Valentine's, Fandom only)
- Gone Boy (Christmas, Fandom only; Wikipedia says couch gag only)
- Eternal Moonshine of the Simpson Mind (Christmas, Wikisimpsons only)
- Pay Pal (Mother's Day, Wikisimpsons only)
- Top Goon (Valentine's / St. Patrick's, Wikisimpsons only)
- Them, Robot; You Kent Always Say What You Want; Sashes to Sashes (St. Patrick's, Wikisimpsons only)
- 'Tis the Fifteenth Season as Thanksgiving (Wikisimpsons only; kept as Christmas)
- Step Brother from the Same Planet (Thanksgiving, one web mention; Wikipedia doesn't say so)
Two sources but judged a gag or a side scene, not the episode's holiday:
- The Burns and the Bees (Fandom + WhatCulture call it Christmas; Wikisimpsons and Wikipedia: couch gag only)
- How Munched Is That Birdie in the Window? (blackboard gag only)
- Holidays of Future Passed, 'Tis the 30th Season (open at Thanksgiving dinner; kept as Christmas only)
- Kill Gil (has a Valentine's scene; kept as Christmas only)
- Homer vs. Dignity as Christmas (Thanksgiving parade with Santa; kept as Thanksgiving only)
Not in the data (Disney+ exclusive, not on TVmaze): O C'mon All Ye Faithful (Christmas).

## Update: Disney+ exclusives added (commit 451caa1, at Alex's request)
- 820 episodes now. S36E19-22 and S37E16-19 are the 8 Disney+ exclusives (no S38 ones released yet). In-season numbers are ours (after the broadcast episodes, release order); neither wiki assigns one. Overall "#" now follows Wikipedia (e.g. S37E10 = #800).
- build_show.py has `--extras "Disney+"`; rows get `"via": "Disney+"`. App shows a Disney+ label and "Released on Disney+".
- Holidays: O C'mon All Ye Faithful (36x19, 36x20) added to Christmas (now 22); new `earth-day` chip with Yellow Planet (36x22).
- More shared-file lines: app.js (ticket wording, search text, row label), app.css (.badge.via). CACHE stays v4 (not yet deployed).

## Update 2026-12-02: S38 brought up to date (branch claude/simpsons-s38-d6cff3)
- 824 episodes now (all shows 1,391). CACHE v10 -> v11 in sw.js (if another session also bumped it, take the next number).
- Added S38E12 to E15 (#821 to #824), each title and air date matched on Wikipedia's season 38 page, the Simpsons Wiki (Fandom, episode page and Season 38 table) and Wikisimpsons. TVmaze doesn't list them yet, so no TVmaze id, runtime or synopsis (Wikipedia's ShortSummary is still empty): The Offendables (2026-12-20), Lock, Stock and One Stupid Narrator (2026-12-27), Billionaire on the Bayou (2027-01-03), Lenny Goes Squiggy (2027-01-03). Existing keys and order unchanged, no Disney+ exclusives in S38 yet.
- Fixed S38E10 Don't Marge with Texas: writer Rob LaZebnik (TVmaze guest crew, Fandom, Wikisimpsons). The old director value "|WrittenBy = Dan Castellanetta & Deb Lacusta" was a parser bug, now blank (no source names a director yet).
- Fixed S38E11 Bog: writer Dan Vebber (TVmaze guest crew, Fandom, Wikisimpsons); same director parser junk removed.
- tools/build_show.py: an empty wiki field (like `|DirectedBy = `) no longer swallows the next line. That's what caused the two bad credits.
- S38E1 to E9 rechecked: titles and dates match TVmaze and Wikipedia; credits match Wikipedia and TVmaze guest crew (TVmaze only differs in writer order on E4 and "Matthew C. Faughnan" on E5/E9, kept Wikipedia's form).
- Holidays: none of the new episodes has a holiday in any source (plots for E13 to E15 aren't out; The Offendables is a Fat Tony mob-movie story). Nothing added to holidays.json.

Left out, one source only (or two wikis both copying the same WGA directory entry, with Wikipedia and TVmaze silent):
- The Offendables writer Loni Steele Sosthand (Fandom + Wikisimpsons, both citing the WGA directory)
- Lock, Stock and One Stupid Narrator writer Nick Dahan (Fandom only)
- Billionaire on the Bayou writer Ryan Koh (Fandom only)
- Lenny Goes Squiggy writer Broti Gupta (Fandom only)
- The Offendables synopsis (Fandom, from The Futon Critic; not TVmaze or Wikipedia)
- Directors for E10 to E15 (TBA everywhere)
