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
