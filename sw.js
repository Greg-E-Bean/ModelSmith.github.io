// ModelSmith service worker — keeps a full copy of the app so it runs offline.
// The next two values are written by build.js from the files the app really
// uses, so a renamed or missing file is a build error instead of a silent loss
// of offline support. CACHE_NAME changes whenever any of those files change,
// which is what makes browsers drop the old copy (see 'activate' below).
/* build:begin */
const CACHE_NAME = 'modelsmith-v1.11-cfb5ada40c';
const APP_SHELL = [
  './index.html',
  './manifest.json',
  './icon-180.png',
  './js/01-fonts-data.js',
  './js/02-keybindings.js',
  './js/02a-ask.js',
  './js/02b-menus.js',
  './js/03-storage.js',
  './js/04-version-and-font-cleanup.js',
  './js/05-psd-parser.js',
  './js/vendor/three.min.js',
  './js/vendor/OrbitControls.js',
  './js/vendor/TransformControls.js',
  './js/06-opentype.js',
  './js/07-csg-engine.js',
  './css/styles.css',
  './js/08-builder-3d.js',
  './js/09-sidebar-toggle.js',
  './js/10-paint-studio.js',
  './js/11-history-panel.js',
  './js/12-shortcuts-dialog.js',
  './js/13-tool-chevrons.js',
  './js/14-menu-bar-3d.js',
  './js/15-builder-dialogs.js',
  './js/16-simple-advanced-mode.js',
  './js/17-tooltips.js',
  './js/18-command-search.js',
  './js/19-tool-dialogs.js',
  './js/21-export-dialog.js',
  './js/23-panel-manager.js',
  './js/24-inline-rename.js',
  './js/25-sidebar-resize.js',
  './js/26-qr-encoder.js',
  './js/27-qr-panel-3d.js',
  './js/28-qr-panel-2d.js',
  './js/29-text-to-image.js',
  './js/30-text-to-image-dialog.js',
  './css/fonts/inter-latin-wght-normal.woff2',
  './css/fonts/jetbrains-mono-latin-wght-normal.woff2',
  './icon-192.png',
  './icon-512.png',
  './js/vendor/manifold/manifold.js',
  './js/vendor/manifold/manifold.wasm'
];
/* build:end */

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // 'reload' skips the browser's HTTP cache, so a release never mixes versions.
      cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

// Other apps on the same web address have caches of their own: leave those alone.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('modelsmith-') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first for the app HTML, JS and CSS (so edits are picked up when
// online), cache-first for everything else (icons, fonts, etc).
// Only successful GET responses are cached, so a 404/500 can't get stuck in
// the cache, and a missing script/style is never answered with index.html.
const cacheable = (res) => res && res.ok;
const store = (req, res) => {
  if (cacheable(res)) {
    const copy = res.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
  }
  return res;
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Only our own files: a local AI server's replies must never be cached.
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const isPage = req.mode === 'navigate' || req.destination === 'document';
  if (isPage || req.destination === 'script' || req.destination === 'style') {
    event.respondWith(
      fetch(req)
        .then((res) => store(req, res))
        .catch(() => caches.match(req).then((res) =>
          res || (isPage ? caches.match('./index.html') : Response.error())))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => store(req, res));
    })
  );
});
