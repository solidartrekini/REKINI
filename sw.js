// Pakalpojumu skripts: pieņem čekus no Android "Share" (Web Share Target) un nodod tos lapai cekus.html.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  const home = /\/majas\/(index\.html)?$/.test(u.pathname);
  if (r.method === "POST" && (home || u.pathname.endsWith("/cekus-share"))) {
    e.respondWith((async () => {
      const scope = self.registration.scope;
      let n = 0;
      try {
        const fd = await r.formData();
        const files = fd.getAll("files").filter(f => f && typeof f !== "string" && f.size > 0);
        const c = await caches.open("rr-share");
        for (const k of await c.keys()) await c.delete(k);
        for (const f of files) await c.put(new URL("shared/" + n++, scope).href, new Response(f, { headers: { "Content-Type": f.type || "application/octet-stream", "X-Name": encodeURIComponent(f.name || "fails") } }));
      } catch (err) { n = 0; }
      return Response.redirect(new URL((home ? "majas/" : "cekus.html") + "?shared=" + n, scope).href, 303);
    })());
  }
});

// Grāmatvedības paneļa atgādinājumi: serveris sūta push bez satura, teksts tiek paprasīts serverim.
self.addEventListener("push", e => {
  e.waitUntil((async () => {
    const scope = self.registration.scope;
    let n = { title: "Grāmatvedība", body: "Ir lietas, kas jāizdara. Atver paneli.", url: "./" };
    try {
      const s = await self.registration.pushManager.getSubscription();
      const r = await fetch(new URL("api/panel/notice", scope), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: s && s.endpoint }) });
      if (r.ok) { const j = await r.json(); if (j && j.body) n = { ...n, ...j }; }
    } catch (x) {}
    await self.registration.showNotification(n.title, { body: n.body, icon: new URL("icon-192.png", scope).href, badge: new URL("icon-192.png", scope).href, tag: "panel", renotify: true, data: { url: new URL(n.url || "./", scope).href } });
  })());
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
    for (const c of await clients.matchAll({ type: "window", includeUncontrolled: true })) if (c.url.startsWith(self.registration.scope) && "focus" in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return clients.openWindow(url);
  })());
});
