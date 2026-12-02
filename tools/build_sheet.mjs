// Refreshes the saved copy of a film list that the app reads live from a published Google Sheet.
// The app always tries the live sheet first; this copy is what it shows offline or if the sheet can't be reached.
//
//   node tools/build_sheet.mjs halloweenies               # reads the "sheet" link in shows/halloweenies.json
//   node tools/build_sheet.mjs halloweenies list.csv      # or a CSV file you exported yourself
//   add --force to save a list that is much shorter than the saved one (after deleting films on purpose)
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { filmsFromCSV, checkSize } = createRequire(import.meta.url)(path.join(root, 'filmsheet.js'));

const args = process.argv.slice(2);
const force = args.includes('--force');
const [slug, csvPath] = args.filter(a => a !== '--force');
if (!slug) { console.error('Usage: node tools/build_sheet.mjs <slug> [file.csv]'); process.exit(1); }
const file = path.join(root, 'shows', `${slug}.json`);
const show = JSON.parse(await readFile(file, 'utf8'));
let text;
if (csvPath) text = await readFile(csvPath, 'utf8');
else {
  if (!show.sheet) { console.error(`${file} has no "sheet" link`); process.exit(1); }
  const r = await fetch(show.sheet);
  if (!r.ok) { console.error(`The sheet answered ${r.status}`); process.exit(1); }
  text = await r.text();
}
let films;
try {
  films = filmsFromCSV(text);
  if (!force) checkSize(films, (show.episodes || []).length);
} catch (err) {
  const sizeOnly = /films where it had/.test(err.message);
  console.error(`Not saved. The sheet looks off: ${err.message}. Fix it or restore it from File > Version history${sizeOnly ? ', or add --force if the films were removed on purpose' : ''}.`);
  process.exit(1);
}
const before = new Set((show.episodes || []).map(e => e.id));
const added = films.filter(f => !before.has(f.id)).map(f => f.title);
const gone = (show.episodes || []).filter(e => !films.some(f => f.id === e.id)).map(e => e.title);
show.episodes = films;
show.count = films.length;
show.updated = new Date().toISOString().slice(0, 10);
await writeFile(file, JSON.stringify(show, null, 1) + '\n');

// keep the home-page count in shows/index.json in step
const idxFile = path.join(root, 'shows', 'index.json');
const idx = JSON.parse(await readFile(idxFile, 'utf8'));
const entry = idx.find(s => s.slug === slug);
if (entry) { entry.count = films.length; entry.updated = show.updated; await writeFile(idxFile, JSON.stringify(idx, null, 1) + '\n'); }

console.log(`${films.length} films saved to shows/${slug}.json`);
if (added.length) console.log('New or renamed:', added.join('; '));
if (gone.length) console.log('No longer in the sheet (watched marks on these drop off):', gone.join('; '));
