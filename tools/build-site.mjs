// Copies only the site's own files into dist/ so Cloudflare serves them and nothing else
// (not node_modules, tests, tools, notes or worktrees). Run with `npm run build`.
// The security test builds into its own temporary folder: node tools/build-site.mjs <folder>
import { rm, mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = process.argv[2] || join(root, 'dist');
const files = ['index.html', 'app.css', 'app.js', 'autosync.js', 'backup.js', 'filmsheet.js',
  'qr.js', 'sync-merge.js', 'sw.js', 'manifest.webmanifest'];
const folders = ['icons', 'shows'];

if (!process.argv[2]) await rm(dist, { recursive: true, force: true }); // only ever clears our own dist/
await mkdir(dist, { recursive: true });
for (const f of files) await cp(join(root, f), join(dist, f));
for (const d of folders) await cp(join(root, d), join(dist, d), { recursive: true });
// The same security headers Family Recipes sends. The content policy is the one in index.html (the only copy to edit),
// plus frame-ancestors, which browsers only accept in a header.
const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(await readFile(join(root, 'index.html'), 'utf8'))?.[1];
if (!policy) throw new Error('index.html has no Content-Security-Policy tag');
// The service worker must always be revalidated so updates show up on the next open.
await writeFile(join(dist, '_headers'), `/*
  Content-Security-Policy: ${policy}; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: geolocation=(), microphone=(), payment=()
  X-Frame-Options: DENY
/sw.js
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
`);
console.log('Built dist/');
