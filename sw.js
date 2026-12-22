// Service worker: lets the app open fast and be installed on the home screen.
// "Network first": always try to load the newest version, and use the saved copy only when offline.
const CACHE = "family-app-v10";
const APP_FILES = [
  "./",
  "index.html",
  "style.css",
  "app.js",
  "event-form.js",
  "google-api.js",
  "hebrew-parser.js",
  "voice.js",
  "repeat.js",
  "voice-screen.js",
  "firebase-config.js",
  "manifest.webmanifest",
  "privacy.html",
  "icons/icon-192.png",
  "icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(APP_FILES.map((url) => new Request(url, { cache: "no-cache" })))
    )
  );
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
  // cache: "no-cache" = always ask GitHub whether there is a newer file
  // (otherwise the phone may keep an old copy for up to 10 minutes).
  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request))
  );
});
