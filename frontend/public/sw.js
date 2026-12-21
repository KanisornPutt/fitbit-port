/* FitBit Port service worker (R14-A07, D-A4). Its only job: when a page can't be loaded
   because the server is unreachable, show offline.html instead of the browser's error.
   It NEVER caches API answers or any other response: only page loads (navigations) are
   handled, always from the network first, and the one stored file is the offline page. */
const CACHE = 'fp-offline-v1'
const OFFLINE_URL = '/offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' }))))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  // Only page loads. API calls, scripts, images and everything else go straight to the
  // network untouched (no respondWith), so nothing else is ever stored.
  if (req.mode !== 'navigate') return
  event.respondWith(
    fetch(req).catch(async () => (await caches.match(OFFLINE_URL, { cacheName: CACHE })) ?? Response.error()),
  )
})
