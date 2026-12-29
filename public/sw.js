// 펌프 존 파인더 서비스 워커 — 오락실처럼 전파가 약한 곳에서도 열리도록 최소 오프라인을 갖춘다.
//  · 화면(HTML)               : 네트워크 우선(cache: no-store), 오프라인일 때만 캐시 폴백
//  · /data/current.json        : 네트워크 우선(cache: no-store) — 온라인이면 항상 최신 포인터, 오프라인일 때만 저장본
//  · 해시된 계약 /data/<64hex>.json · /assets/* : 캐시 우선 (파일명이 해시라 내용이 바뀌면 새 주소)
//  · 그 밖의 /data/* (nav_search.js 등) : 네트워크 우선(cache: no-store) + 캐시 폴백
//  · install   : 새 워커를 곧바로 활성화(skipWaiting)
//  · activate  : 이전 배포의 캐시(pzf-*) 전부 삭제 + clients.claim()
// 배포 셸의 봉인 지문이 바뀔 때 별도 캐시를 만든다.
const SW_VERSION = "2026-12-29-verified-pair";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];
const HASHED_CONTRACT = /^\/data\/[0-9a-f]{64}\.json$/;


// 해시와 필수 응답을 모두 확인해야 이전 설치본을 교체한다.
const required33 = null;
// A worker fetched through an older registration URL must get its own cache.
// The sealed shell digest identifies the build even when the URL query is old.
const CACHE = `pzf-${SW_VERSION}-${required33?.["/index.html"] ?? "unsealed"}`;
self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  if (!required33) throw Error("offline manifest absent");
  const cache=await caches.open(CACHE);
  const pairs=await Promise.all(Object.entries(required33).map(async ([k,h])=>{
   const res=await fetch(k==="/index.html"?"/":k,{credentials:"omit",cache:"no-store"});
   if (!res.ok || res.type!=="basic") throw Error("offline asset unavailable");
   const digest=await crypto.subtle.digest("SHA-256",await res.clone().arrayBuffer());
   if (Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")!==h) throw Error("asset mismatch");
   return [k,res];
  }));
  await Promise.all(pairs.map(([k,res])=>cache.put(k,res)));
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

// A 200 response alone does not prove that a content-addressed contract is correct.
async function validContractResponse(response, path) {
  if (!response?.ok) return false;
  try {
    const text = (await response.clone().text()).trimEnd();
    const match = /^\{"contentHash":"([a-f0-9]{64})",/.exec(text);
    if (!match || path !== `/data/${match[1]}.json`) return false;
    const bytes = new TextEncoder().encode("{" + text.slice(match[0].length));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("") === match[1];
  } catch { return false; }
}
async function contractCacheFirst(request, path) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (await validContractResponse(hit, path)) return hit;
  if (hit) await cache.delete(request);
  const res = await fetch(request, { cache: "no-store" });
  if (await validContractResponse(res, path)) {
    try { await cache.put(request, res.clone()); } catch { /* storage can be full */ }
  }
  return res;
}

// 온라인이면 항상 네트워크에서 새로 받는다(cache: "no-store" 로 브라우저 HTTP 캐시도 건너뛴다). 오프라인이면 저장본.
async function networkFirst(request, cacheKey = request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request, { cache: "no-store" });
    if (res && res.ok) {
      try { if (!required33[new URL(request.url).pathname]) await cache.put(cacheKey, res.clone()); } catch { /* 저장 못 해도 응답은 돌려준다 */ }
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
  const previous = (await cache.match("/index.html")) || (await cache.match("/"));
  async function sameShell(response) {
    if (!response?.ok || !required33?.["/index.html"]) return false;
    try {
      const digest=await crypto.subtle.digest("SHA-256",await response.clone().arrayBuffer());
      return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("")===required33["/index.html"];
    } catch { return false; }
  }
  const verifiedPrevious=await sameShell(previous) ? previous : null;
  try {
    const res = await fetch(request, { cache: "no-store" });
    if (res && res.ok) {
      const type = res.headers.get("content-type") || "";
      if (type.includes("text/html") && verifiedPrevious && !await sameShell(res)) {
        // A new shell can reference assets that have not arrived yet. Keep the
        // complete installed build until the new worker seals every dependency.
        void self.registration.update().catch(()=>{});
        return verifiedPrevious;
      }
      return res;
    }
    if (verifiedPrevious) return verifiedPrevious;
    return res;
  } catch {
    if (verifiedPrevious) return verifiedPrevious;
    return new Response(
      "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>오프라인</title><body style=\"font-family:system-ui;background:#071314;color:#ecf5ef;padding:24px\"><h1>오프라인입니다</h1><p>전에 연 적이 있으면 저장본으로 열립니다. 연결된 뒤 다시 불러와 주세요.</p></body>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.headers.has("Range") || request.method !== "GET") return;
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
    event.respondWith(contractCacheFirst(request, url.pathname));          // 해시된 계약 본문 — 파일명이 내용 주소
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
