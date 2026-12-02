# Episode Picker

Every episode of your shows, searchable, with a random episode picker. Installable on iPhone (Share > Add to Home Screen) and works offline.

Live: https://ajazz16.github.io/episode-picker/

## What it does

- **Random picker** on the home screen: pick from all shows, or choose one show. Each show's page has its own picker with season filters and "skip watched".
- **Search** every episode by title, writer, director, year, or codes like `S5E16`, `5x16`, `season 8`, `#300`.
- **Watched marks** and settings are saved in the browser.
- **Add a show** from TVmaze right in the app. Those shows are saved on that device only.

## Built-in shows

Built-in shows live in `shows/` and are on every device. To add one:

```bash
python3 tools/build_show.py "Buffy the Vampire Slayer" --wiki "Buffy the Vampire Slayer season {n}" --slug buffy --color "#5b1a2e"
```

It pulls the episode list from TVmaze, reads writer and director credits from Wikipedia's season pages, and prints every title or air date the two sources disagree on so they can be checked. Plot summaries are never copied.

| Show | Episodes | Notes |
| --- | --- | --- |
| Bob's Burgers | 313 (S1 to S16) | |
| Buffy the Vampire Slayer | 144 (S1 to S7) | Air dates follow Wikipedia where TVmaze differs ("Earshot", "Teacher's Pet") |

## Files

- `index.html`, `app.js`, `app.css`: the app
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and Home Screen install
- `shows/`: built-in show data (`index.json` lists them)
- `tools/build_show.py`: builds a show file

Run locally with `python3 -m http.server 8417` and open http://localhost:8417.
