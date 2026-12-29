import { applyLiveOverrides } from "./overrides";
import { clearPendingLevelPositions } from "./official-level-presence.mjs";
import { removeRiseLevelFallbacks } from "./rise-level-scope.mjs";
import type { CurrentPointer, FinderEntry, LiveOverridePatch, PositionSet, PublicContract } from "./types";

// 프리미엄 하트 3·2·1 위치 — 자료의 nofull 등은 노말 기준(프리미엄 전용곡 없음)이라, 전체 곡 순서에서 다시 센다.
// 프리미엄 전용곡(all 만 있고 normal 이 없는 곡)은 일반(아케이드) 곡으로 본다: 풀송·리믹스 제외에는 남고 숏컷만에는 빠진다.
// 못 보는 것: 프리미엄 전용 숏컷·풀송이 생기면 이 가정이 틀린다.
const PREMIUM_FILTERS = [["p_nofull", "nofull"], ["p_nofullremix", "nofullremix"], ["p_onlyshort", "onlyshort"]] as const;

function premiumKeeps(f: PositionSet, base: "nofull" | "nofullremix" | "onlyshort"): boolean {
  if (f[base] !== undefined) return true;
  return f.all !== undefined && f.normal === undefined && base !== "onlyshort";
}

function addPremiumList(entries: FinderEntry[], total: PositionSet | undefined): void {
  const sorted = entries.filter((e) => e.f.all !== undefined).sort((a, b) => a.f.all! - b.f.all!);
  for (const [key, base] of PREMIUM_FILTERS) {
    let dropped = 0;
    for (const e of sorted) {
      if (premiumKeeps(e.f, base)) e.f[key] = e.f.all! - dropped;
      else dropped += 1;
    }
    if (total?.all !== undefined) total[key] = total.all - dropped;
  }
}

function copyPremium(from: PositionSet | undefined, to: PositionSet | undefined): void {
  if (!from || !to) return;
  for (const [key] of PREMIUM_FILTERS) if (from[key] !== undefined) to[key] = from[key];
}

function addPremiumPositions(contract: PublicContract): void {
  const { finder, navIndex } = contract;
  for (const [lvl, entries] of Object.entries(finder.levelSongs)) {
    addPremiumList(entries, finder.levelTotals[lvl]);
    copyPremium(finder.levelTotals[lvl], navIndex.levelTotals[lvl]);
  }
  for (const [zone, entries] of Object.entries(finder.seriesSongs)) {
    addPremiumList(entries, finder.seriesTotals[zone]);
    copyPremium(finder.seriesTotals[zone], navIndex.seriesTotals[zone]);
  }
  for (const [key, set] of Object.entries(navIndex.levels)) {
    const [title, lvl] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
    const list = finder.levelSongs[navIndex.levelFold?.[lvl] ?? lvl] ?? finder.levelSongs[lvl];
    copyPremium(list?.find((e) => e.t === title)?.f, set);
  }
  for (const [title, info] of Object.entries(navIndex.series)) {
    copyPremium(finder.seriesSongs[info.zone]?.find((e) => e.t === title)?.f, info.pos);
  }
}

const CACHE_KEY = "pump-zone-contract-v1";
const VERIFIED_CACHE_KEY = "pump-zone-contract-verified-v1";
const OVERRIDES_KEY = "pump-zone-overrides-v1";
const BUNDLE_KEY = "pump-zone-verified-bundle-v2";
type CachedBundle = { raw: string; patches: LiveOverridePatch[]; confirmed: boolean };

export type LoadState = "live" | "cached" | "unsaved" | "partial";

function readBundle(): CachedBundle | null {
  try {
    const value = JSON.parse(localStorage.getItem(BUNDLE_KEY) ?? "null") as CachedBundle | null;
    return value && typeof value.raw === "string" && Array.isArray(value.patches) && typeof value.confirmed === "boolean" ? value : null;
  } catch { return null; }
}

async function loadCachedOverrides(): Promise<LiveOverridePatch[]> {
  try {
    const bundle = readBundle();
    if (bundle) return bundle.patches;
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { patches?: LiveOverridePatch[] };
    return Array.isArray(parsed?.patches) ? parsed.patches : [];
  } catch {
    return [];
  }
}

async function fetchLiveOverrides(): Promise<{ patches: LiveOverridePatch[]; fresh: boolean }> {
  try {
    const res = await fetch("/api/overrides", { cache: "no-store" });
    if (!res.ok) throw new Error("보정 응답 없음");
    const doc = (await res.json()) as { patches?: LiveOverridePatch[] };
    if (!Array.isArray(doc?.patches)) throw new Error("보정 응답 형식 불일치");
    return { patches: doc.patches, fresh: true };
  } catch {
    return { patches: await loadCachedOverrides(), fresh: false };
  }
}

async function parseVerifiedContract(text: string, pointer?: CurrentPointer): Promise<PublicContract> {
  const contractText = text.trimEnd();
  const match = /^\{"contentHash":"([a-f0-9]{64})",/.exec(contractText);
  if (!match) throw new Error("위치 자료 지문이 없음");
  const body = "{" + contractText.slice(match[0].length);
  const bytes = new TextEncoder().encode(body);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  if (hash !== match[1]) throw new Error("위치 자료 본문 지문 불일치");
  const contract = JSON.parse(contractText) as PublicContract;
  validateContract(contract, pointer);
  return contract;
}

function applyCurrentData(raw: PublicContract, patches: LiveOverridePatch[]): PublicContract {
  removeRiseLevelFallbacks(raw);
  const { contract } = applyLiveOverrides(raw, patches);
  clearPendingLevelPositions(contract);
  addPremiumPositions(contract);
  return contract;
}

export async function loadContract(): Promise<{ contract: PublicContract; state: LoadState }> {
  const previous = readBundle();
  try {
    const pointerResponse = await fetch("/data/current.json", { cache: "no-store" });
    if (!pointerResponse.ok) throw new Error(`current.json ${pointerResponse.status}`);
    const pointer = (await pointerResponse.json()) as CurrentPointer;
    if (pointer.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(pointer.contentHash) ||
        pointer.dataUrl !== `/data/${pointer.contentHash}.json` ||
        pointer.searchUrl !== "/data/nav_search.js") {
      throw new Error("지원하지 않는 데이터 포인터");
    }
    const [dataResponse, overrides] = await Promise.all([
      fetch(pointer.dataUrl, { cache: "no-store" }),
      fetchLiveOverrides(),
    ]);
    if (!dataResponse.ok) throw new Error(`contract ${dataResponse.status}`);
    const rawText = await dataResponse.text();
    const raw = await parseVerifiedContract(rawText, pointer);
    let samePrevious = false;
    if (!overrides.fresh) {
      let priorText=previous?.raw ?? null;
      if (!priorText) {
        try { priorText=localStorage.getItem(CACHE_KEY); } catch { /* first online visit without storage */ }
      }
      if (priorText) {
        const prior=await parseVerifiedContract(priorText);
        samePrevious=prior.contentHash===raw.contentHash;
        if (!samePrevious) throw new Error("위치 자료만 갱신됨 · 이전 검증본 유지");
      }
    }
    const contract = applyCurrentData(raw, overrides.patches);
    const confirmed = overrides.fresh || Boolean(previous?.confirmed && samePrevious);
    let state: LoadState = confirmed ? "live" : "partial";
    try {
      // Save the checked base and its overrides together. A partial fetch cannot
      // overwrite the last usable pair or leave a new patch beside an old base.
      localStorage.setItem(BUNDLE_KEY, JSON.stringify({ raw: rawText, patches:overrides.patches, confirmed } satisfies CachedBundle));
    } catch { state = "unsaved"; }
    return { contract, state };
  } catch (error) {
    if (previous) {
      try {
        const raw = await parseVerifiedContract(previous.raw);
        return { contract:applyCurrentData(raw,previous.patches), state:previous.confirmed ? "cached" : "partial" };
      } catch { /* 이전 판본의 별도 저장본이 있으면 검증 후 복원한다. */ }
    }
    let cached: string | null;
    let verified: string | null;
    try {
      cached = localStorage.getItem(CACHE_KEY);
      verified = localStorage.getItem(VERIFIED_CACHE_KEY);
    } catch { throw new Error("위치 자료를 받지 못했고 저장소를 읽을 수 없습니다."); }
    if (!cached) throw error;
    try {
      let raw: PublicContract;
      try {
        raw = await parseVerifiedContract(cached);
      } catch (verificationError) {
        // Old releases stored a reserialized object; retain that legacy offline fallback.
        // A cache written by a verifying release must never bypass its integrity check.
        if (verified) throw verificationError;
        raw = JSON.parse(cached) as PublicContract;
        validateContract(raw);
      }
      // Never pair a damaged v2 bundle's patches with a legacy base.
      let patches: LiveOverridePatch[] = [];
      try {
        const legacy = JSON.parse(localStorage.getItem(OVERRIDES_KEY) ?? "null");
        if (Array.isArray(legacy?.patches)) patches = legacy.patches;
      } catch { /* legacy patches unavailable */ }
      return { contract: applyCurrentData(raw, patches), state: "cached" };
    } catch { throw new Error("위치 자료를 받지 못했고 저장본도 유효하지 않습니다."); }
  }
}

function validateContract(contract: PublicContract, pointer?: CurrentPointer): void {
  if (contract.schemaVersion !== 1) throw new Error("지원하지 않는 데이터 버전");
  if (!contract.contentHash || !contract.songs?.length || !contract.navIndex || !contract.finder) {
    throw new Error("위치 데이터가 불완전함");
  }
  if (pointer && contract.contentHash !== pointer.contentHash) {
    throw new Error("데이터 버전이 서로 다름");
  }
  const expectedSearch = document.querySelector<HTMLScriptElement>("script[data-search-sha256]")?.dataset.searchSha256;
  if (expectedSearch && contract.search?.sha256 !== expectedSearch) {
    throw new Error("검색 모듈 지문이 데이터와 다름");
  }
  if (!window.NAV_SEARCH || window.NAV_SEARCH.schemaVersion !== contract.search.schemaVersion) {
    throw new Error("검색 모듈 버전이 데이터와 다름");
  }
}
