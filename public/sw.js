// 펌프 존 파인더 서비스 워커 — 오락실처럼 전파가 약한 곳에서도 열리도록 최소 오프라인을 갖춘다.
//  · 화면(HTML)               : 네트워크 우선(cache: no-store), 오프라인일 때만 캐시 폴백
//  · /data/current.json        : 네트워크 우선(cache: no-store) — 온라인이면 항상 최신 포인터, 오프라인일 때만 저장본
//  · 해시된 계약 /data/<64hex>.json · /assets/* : 캐시 우선 (파일명이 해시라 내용이 바뀌면 새 주소)
//  · 그 밖의 /data/* (nav_search.js 등) : 네트워크 우선(cache: no-store) + 캐시 폴백
//  · install   : 새 워커를 곧바로 활성화(skipWaiting)
//  · activate  : 이전 배포의 캐시(pzf-*) 전부 삭제 + clients.claim()
// 11-14 주인 «갱신된 거고 예전 버전이면 강제 새로고침 좀 하게 해 달라 했을 텐데» — SW_VERSION 을 범프하고, 빌드 번호(?build=)로도 새 캐시 이름이 된다.
const SW_VERSION = "2026-12-28-run-coop-2";
const BUILD = new URL(self.location.href).searchParams.get("build") || "v1";
const CACHE = `pzf-${SW_VERSION}-${BUILD}`;
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];
const HASHED_CONTRACT = /^\/data\/[0-9a-f]{64}\.json$/;

self.addEventListener("install", (event) => {
  void self.skipWaiting();   // 새 워커는 바로 활성화 — 기다리지 않는다
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map(async (url) => {
      const res = await fetch(url, { cache: "reload" });
      if (res && res.ok) await cache.put(url, res.clone());
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("pzf-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") void self.skipWaiting();
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) await cache.put(request, res.clone());
  return res;
}

// 온라인이면 항상 네트워크에서 새로 받는다(cache: "no-store" 로 브라우저 HTTP 캐시도 건너뛴다). 오프라인이면 저장본.
async function networkFirst(request, cacheKey = request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request, { cache: "no-store" });
    if (res && res.ok) {
      try { await cache.put(cacheKey, res.clone()); } catch { /* 저장 못 해도 응답은 돌려준다 */ }
      return res;
    }
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    return res;
  } catch (error) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    throw error;
  }
}

async function navigate(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request, { cache: "no-store" });
    if (res && res.ok) {
      const type = res.headers.get("content-type") || "";
      if (type.includes("text/html")) {
        // 주소에 ?song=… 같은 쿼리가 붙어도 오프라인에서 열 수 있게 껍데기를 따로 둔다.
        try { await cache.put("/index.html", res.clone()); } catch { /* 저장 못 해도 응답은 돌려준다 */ }
        try { await cache.put("/", res.clone()); } catch { /* 위와 같다 */ }
      }
      return res;
    }
    const hit = (await cache.match("/index.html")) || (await cache.match("/"));
    if (hit) return hit;
    return res;
  } catch {
    const hit = (await cache.match("/index.html")) || (await cache.match("/"));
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
  if (url.pathname === "/data/current.json") {
    event.respondWith(networkFirst(request));                                  // 포인터는 늘 네트워크 우선(no-store) — 오프라인만 저장본
    return;
  }
  if (HASHED_CONTRACT.test(url.pathname)) {
    event.respondWith(cacheFirst(request));                                    // 해시된 계약 본문 — 파일명이 내용 주소
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));                                    // 해시가 붙은 빌드 자산 — 내용이 바뀌면 주소가 바뀐다
    return;
  }
  if (url.pathname.startsWith("/data/")) {
    event.respondWith(networkFirst(request));                                  // 검색 모듈 등 — 온라인이면 최신 유지
    return;
  }
  event.respondWith(cacheFirst(request));                                      // 아이콘·매니페스트 등
});
