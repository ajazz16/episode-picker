// Runs every Episode Picker test suite and prints a summary.
//   npm test               against a local server of this folder (started here, random port)
//   npm run test:live      against https://episodes.alexzarnoski.com (the Cloudflare app)
//   node tests/run.mjs --base <url>        against any other copy
//   node tests/run.mjs ghibli simpsons     only the suites whose names match
// Browsers run headless with sound off. Screenshots and temp files go to a temp folder, printed at the end.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LIVE = 'https://episodes.alexzarnoski.com';
const args = process.argv.slice(2);
const baseArg = args.includes('--live') ? LIVE : args.includes('--base') ? args[args.indexOf('--base') + 1] : null;
const only = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--base');

// name, file, extra args, runs only against a local copy (serves its own files or swaps them)
const SUITES = [
  ['main (chromium)', 'main.test.mjs', ['chromium']],
  ['main (webkit)', 'main.test.mjs', ['webkit']],
  ['scroll', 'scroll.test.mjs'],
  ['season-button', 'season-button.test.mjs'],
  ['ghibli', 'ghibli.test.mjs'],
  ['simpsons (chromium)', 'simpsons.test.cjs', ['chromium']],
  ['simpsons (webkit)', 'simpsons.test.cjs', ['webkit']],
  ['synopses', 'synopses.test.mjs'],
  ['backup', 'backup.test.cjs'],
  ['halloweenies', 'halloweenies.test.cjs'],
  ['auto-update', 'auto-update.test.mjs', [], true],
  ['autosync', 'autosync.test.mjs', [], true],
  ['security', 'security.test.mjs', [], true],
  ['moved', 'moved.test.mjs', [], true],
  ['sync-worker unit', '../tools/sync-worker/test.mjs', [], true],
].filter(([name]) => !only.length || only.some(o => name.includes(o)));

// local static server for this folder, unless testing a deployed copy
let server, BASE = baseArg && baseArg.replace(/\/$/, '');
if (!BASE) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.csv': 'text/csv' };
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('File not found'); }
    // send a length like a real host does: streamed (chunked) responses sometimes kept Chromium's service
    // worker from taking over a quick reload, which made the synopses offline check flaky
    const body = fs.readFileSync(f);
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
    res.end(body);
  });
  const port = await new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server.address().port)));
  BASE = `http://127.0.0.1:${port}`;
}
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'episode-picker-tests-'));
console.log(`Testing ${BASE}\n`);

const results = [];
for (const [name, file, extra = [], localOnly] of SUITES) {
  if (localOnly && baseArg) { results.push([name, 'skipped (local only)']); continue; }
  const started = Date.now();
  const out = await new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(HERE, file), ...extra], { cwd: ROOT, env: { ...process.env, BASE, OUT } });
    let text = '';
    child.stdout.on('data', d => text += d); child.stderr.on('data', d => text += d);
    child.on('close', code => resolve({ code, text }));
  });
  const failures = out.text.split('\n').filter(l => /^\s*FAIL\b/.test(l));
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  if (out.code === 0) results.push([name, `passed (${secs}s)`]);
  else {
    results.push([name, `FAILED (${secs}s)`]);
    console.log(`--- ${name} failed ---\n${failures.length ? failures.join('\n') : out.text.split('\n').slice(-15).join('\n')}\n`);
  }
}
server?.close();
console.log('Summary');
for (const [name, r] of results) console.log(`  ${name.padEnd(22)} ${r}`);
console.log(`\nScreenshots and temp files: ${OUT}`);
process.exit(results.some(([, r]) => r.startsWith('FAILED')) ? 1 : 0);
