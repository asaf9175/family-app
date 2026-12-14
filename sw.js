// Service worker: lets the app open fast and be installed on the home screen.
// "Network first": always try to load the newest version, and use the saved copy only when offline.
const CACHE = "family-app-v2";
const APP_FILES = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "event-form.js",
  "google-api.js",
  "firebase-config.js",
  "manifest.webmanifest",
  "privacy.html",
  "icons/icon-192.png",
  "icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // Only our own files. Google and Firebase requests go straight to the network.
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request))
  );
});
