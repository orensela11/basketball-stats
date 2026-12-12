// Keeps a copy of the app on the device so it opens without internet.
// Serves the saved copy immediately and refreshes it in the background,
// so a new version appears the second time the app is opened online.
const CACHE = "bbstats-v11";
const FILES = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "stats.js",
  "court.js",
  "rotation.js",
  "export.js",
  "manifest.json",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const refresh = caches.open(CACHE).then((cache) =>
    fetch(event.request).then((response) => {
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    })
  );
  event.waitUntil(refresh.catch(() => {}));
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || refresh)
  );
});
