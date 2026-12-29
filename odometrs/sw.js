// Odometra atgādinājumi: serveris sūta push bez satura, šeit parāda paziņojumu.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let body = "Laiks nofotografēt odometru (auto un motocikls). Atver un uzņem foto.";
  try { const t = e.data && e.data.text(); if (t) body = t; } catch (x) {}
  e.waitUntil(self.registration.showNotification("Odometrs", { body, icon: "../icon-192.png", badge: "../icon-192.png", tag: "odo", renotify: true, data: { url: self.registration.scope } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
    for (const c of await clients.matchAll({ type: "window", includeUncontrolled: true })) if (c.url.startsWith(self.registration.scope) && "focus" in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return clients.openWindow(url);
  })());
});
