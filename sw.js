// Cache-first app shell. A new version installs next to the old one and waits until the page
// asks it to take over (the "Reload" button in the update bar). Bump CACHE_NAME with every change to a cached file.
const CACHE_NAME = 'tab-player-v68';
const SHELL = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'tuner.js',
  'voice.js',
  'score.js',
  'random.js',
  'fretboard.js',
  'library.js',
  'sync.js',
  'transcribe.js',
  'record.js',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'manifest.webmanifest',
  'demo/new-riff-in-d.gp',
  ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'and', 'e', 'a', 'ta', 'ti', 'ki', 'tri', 'o', 'la', 'tum', 'tim', 'ka', 'taa', 'syn', 'co', 'pa', 'sh', 'h', 'trip', 'plet'].map((w) => `voice/${w}.wav`),
  'vendor/alphatab/alphaTab.min.js',
  'vendor/alphatab/font/Bravura.woff2',
  'vendor/alphatab/font/Bravura.woff',
  'vendor/alphatab/font/Bravura.otf',
  'vendor/alphatab/soundfont/sonivox.sf2',
];

self.addEventListener('install', (e) => {
  // fetch fresh copies, not ones from the browser's HTTP cache
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      // v1-v3 had no update bar, so their pages cannot ask to switch: take over directly once
      .then(() => caches.keys())
      .then((keys) => { if (keys.some((k) => /^tab-player-v[1-3]$/.test(k))) return self.skipWaiting(); })
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tab-player-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The origin is shared with other apps: read and delete this app's caches only.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE_NAME).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
