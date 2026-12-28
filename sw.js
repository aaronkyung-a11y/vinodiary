// Vino·Diary 서비스워커 (build.mjs가 만든 파일 — 고칠 때는 src/sw.js)
// 앱 파일은 기기에 담아 두고 바로 연다. 새 배포본은 뒤에서 통째로 받은 다음 한 번에 바꾼다.
const BUILD = "v2.7-3e4bd66557";
const APP = "vinodiary-app-" + BUILD;
const DATA = "vinodiary-data-1";
const CORE = ["./index.html","./assets/vendor-f5d719aa39.js","./assets/app-437b2f08fe.js","./assets/fonts/spectral-500.woff2","./assets/fonts/spectral-600.woff2","./assets/fonts/spectral-ext-500.woff2"];
const EXTRA = ["./manifest.json","./assets/icon-w192.png","./assets/icon-w512.png","./assets/leaflet.js","./assets/leaflet.css"];

const fresh = (u) => fetch(new Request(u, { cache: "reload" })).then((r) => {
  if (!r.ok) throw new Error(u + " " + r.status);
  return r;
});

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    const got = await Promise.all(CORE.map(async (u) => [u, await fresh(u)]));
    // 배포가 퍼지는 중이면 옛 index.html이 올 수 있다 — 그때는 이번 설치를 접고 다음 실행 때 다시
    const html = await got[0][1].clone().text();
    if (!html.includes(BUILD)) throw new Error("index.html이 아직 옛 배포본");
    await Promise.all(got.map(([u, r]) => c.put(u, r)));
    await Promise.all(EXTRA.map((u) => fresh(u).then((r) => c.put(u, r)).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== APP && k !== DATA && !k.startsWith("vinodiary-look-")) await caches.delete(k);
    await self.clients.claim();
    for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "vd-build", build: BUILD });
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 서버(Apps Script)·사진·지도 타일은 브라우저에 맡김
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;

  if (req.mode === "navigate") {
    const rel = url.pathname.slice(scope.pathname.length);
    if (rel === "" || rel === "index.html")
      e.respondWith(caches.match("./index.html", { cacheName: APP }).then((r) => r || fetch(req)));
    return;
  }
  if (url.pathname.endsWith("/top100.json")) { // 지난 목록을 먼저 보여주고 뒤에서 새로 받음
    e.respondWith(caches.open(DATA).then(async (c) => {
      const old = await c.match("./top100.json");
      const net = fetch(new Request("./top100.json", { cache: "no-cache" }))
        .then((r) => { if (r.ok) c.put("./top100.json", r.clone()); return r; });
      if (old) { e.waitUntil(net.catch(() => {})); return old; }
      return net;
    }));
    return;
  }
  e.respondWith(caches.match(req, { cacheName: APP }).then((r) => r || fetch(req)));
});

// 작업 완료 알림을 누르면: 열린 앱이 있으면 그 창으로 가서 해당 탭 열기, 없으면 새로 열기
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const tab = (e.notification.data && e.notification.data.tab) || "";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          try { c.postMessage({ type: "vd-goto", tab }); } catch (err) {}
          return c.focus();
        }
      }
      return self.clients.openWindow("./" + (tab ? "#tab=" + tab : ""));
    })
  );
});
