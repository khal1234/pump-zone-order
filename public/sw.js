// 펌프 존 파인더 서비스 워커 — 오락실처럼 전파가 약한 곳에서도 열리도록 최소 오프라인을 갖춘다.
//  · 화면(HTML)      : 네트워크 우선, 오프라인일 때만 캐시 폴백
//  · 해시 빌드 자산  : 캐시 우선 (이름이 바뀌므로 내용이 바뀌면 새 주소)
//  · 계약 JSON·검색  : 네트워크 우선 + 캐시 폴백 (온라인이면 항상 최신, 오프라인이면 저장본)
//  · activate        : 이전 배포의 캐시(pzf-*) 정리
// 빌드 번호는 등록할 때 붙는 ?build=… — 배포마다 새 캐시 이름이 된다.
const BUILD = new URL(self.location.href).searchParams.get("build") || "v1";
const CACHE = `pzf-${BUILD}`;
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map(async (url) => {
      const res = await fetch(url, { cache: "reload" });
      if (res && res.ok) await cache.put(url, res.clone());
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("pzf-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) await cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) await cache.put(request, res.clone());
    return res;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

async function navigate(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      await cache.put(request, res.clone());
      const type = res.headers.get("content-type") || "";
      if (type.includes("text/html")) {
        // 주소에 ?song=… 같은 쿼리가 붙어도 오프라인에서 열 수 있게 껍데기를 따로 둔다.
        try { await cache.put("/index.html", res.clone()); } catch { /* 저장 못 해도 응답은 돌려준다 */ }
      }
    }
    return res;
  } catch {
    const hit = (await cache.match(request, { ignoreSearch: true }))
      || (await cache.match("/index.html"))
      || (await cache.match("/"));
    if (hit) return hit;
    return new Response(
      "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>오프라인</title><body style=\"font-family:system-ui;background:#071314;color:#ecf5ef;padding:24px\"><h1>오프라인입니다</h1><p>전에 연 적이 있으면 저장본으로 열립니다. 연결된 뒤 다시 불러와 주세요.</p></body>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;                                  // 서버 함수는 캐시하지 않는다
  if (url.pathname === "/version.json" || url.pathname === "/sw.js") return;    // 버전 감시·워커 자신은 항상 네트워크
  if (request.mode === "navigate") {
    event.respondWith(navigate(request));
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));   // 해시가 붙은 빌드 자산 — 내용이 바뀌면 주소가 바뀐다
    return;
  }
  if (url.pathname.startsWith("/data/")) {
    event.respondWith(networkFirst(request)); // 위치 계약 JSON·검색 모듈 — 온라인이면 최신 유지
    return;
  }
  event.respondWith(cacheFirst(request));     // 아이콘·매니페스트 등
});
