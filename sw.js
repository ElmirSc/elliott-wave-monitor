/* Service Worker: App-Hülle offline verfügbar halten + Push-Nachrichten anzeigen. */
const CACHE = "ew-monitor-v1";
const SHELL = [
  "./", "index.html", "style.css", "elliott.js", "app.js", "manifest.webmanifest",
  "vendor/lightweight-charts-4.2.3.js", "icons/icon.svg", "icons/icon-192.png", "icons/icon-180.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Eigene Dateien: erst Netz (immer aktuell), bei Funkloch aus dem Cache. Kursdaten nie cachen.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
        return res;
      })
      .catch(() => caches.match(e.request).then((m) => m || caches.match("index.html")))
  );
});

self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data && e.data.text() }; }
  const title = data.title || "EW Monitor";
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || "Status geändert",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: data.tag || "ew-status",
    data: { url: data.url || "./" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data && e.notification.data.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.focus(); return c.navigate(target); }
    return self.clients.openWindow(target);
  }));
});
