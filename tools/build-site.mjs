// Copies only the site's own files into dist/ so Cloudflare serves them and nothing else
// (not node_modules, tests, tools, notes or worktrees). Run with `npm run build`.
import { rm, mkdir, cp, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const files = ['index.html', 'app.css', 'app.js', 'autosync.js', 'backup.js', 'filmsheet.js',
  'qr.js', 'sync-merge.js', 'sw.js', 'manifest.webmanifest'];
const folders = ['icons', 'shows'];

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
for (const f of files) await cp(join(root, f), join(dist, f));
for (const d of folders) await cp(join(root, d), join(dist, d), { recursive: true });
// The service worker must always be revalidated so updates show up on the next open.
await writeFile(join(dist, '_headers'), '/sw.js\n  Cache-Control: no-cache\n/index.html\n  Cache-Control: no-cache\n');
console.log('Built dist/');
