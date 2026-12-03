// Episode Picker service worker: works offline, but always prefers fresh files when online.
const CACHE = 'episode-picker-v12';
const SHELL = [
  './', 'index.html', 'app.css', 'app.js', 'filmsheet.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'qr.js', 'backup.js', 'sync-merge.js', 'autosync.js',
  'shows/index.json', 'shows/watch-orders.json', 'shows/holidays.json', 'shows/ghibli.json', 'shows/halloweenies.json',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    // Cache every built-in show so they all work offline.
    try {
      const shows = await (await fetch('shows/index.json', { cache: 'no-cache' })).json();
      await cache.addAll(shows.map(s => `shows/${encodeURIComponent(s.slug)}.json`));
    } catch (_) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Network first for our own files (so updates show up right away), cache when offline.
// Requests to other sites (TVmaze, the Halloweenies sheet, the sync Worker) are left alone: the app keeps its own copy of the sheet.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (_) {
      return (await cache.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? await cache.match('index.html') : undefined)
        || Response.error();
    }
  })());
});
