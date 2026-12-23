import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

let cachedContract = null;
let cachedHash = null;

export function squashTitle(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

export function requestOrigin(request) {
  const host = String(request?.headers?.["x-forwarded-host"] || request?.headers?.host || "").split(",")[0].trim();
  if (host) {
    const proto = String(request?.headers?.["x-forwarded-proto"] || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https")).split(",")[0].trim();
    return `${proto}://${host}`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return "https://pump-zone-order.vercel.app";
}

export async function loadServerContract({ baseDir = process.cwd(), origin, fetchImpl = fetch } = {}) {
  try {
    const pointerPath = resolve(baseDir, "public", "data", "current.json");
    const pointer = JSON.parse(await readFile(pointerPath, "utf8"));
    if (cachedContract && cachedHash === pointer.contentHash) return cachedContract;
    const dataPath = resolve(baseDir, "public", String(pointer.dataUrl || "").replace(/^\//, ""));
    const contract = JSON.parse(await readFile(dataPath, "utf8"));
    cachedContract = contract;
    cachedHash = pointer.contentHash;
    return contract;
  } catch (fsError) {
    // Vercel Vite 서버리스 함수에서는 public/data/* 가 Lambda 파일시스템이 아닌 정적 CDN에만 존재한다.
    const resolvedOrigin = String(
      origin || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://pump-zone-order.vercel.app"),
    ).replace(/\/+$/, "");
    const pointerRes = await fetchImpl(`${resolvedOrigin}/data/current.json`, { cache: "no-store" });
    if (!pointerRes.ok) {
      throw new Error(`계약 포인터 로드 실패(fs: ${fsError?.code || fsError?.message}, http: ${pointerRes.status})`);
    }
    const pointer = await pointerRes.json();
    if (cachedContract && cachedHash === pointer.contentHash) return cachedContract;
    const dataUrl = `${resolvedOrigin}/${String(pointer.dataUrl || "").replace(/^\/+/, "")}`;
    const dataRes = await fetchImpl(dataUrl, { cache: "no-store" });
    if (!dataRes.ok) {
      throw new Error(`계약 본문 로드 실패(http: ${dataRes.status})`);
    }
    const contract = await dataRes.json();
    cachedContract = contract;
    cachedHash = pointer.contentHash;
    return contract;
  }
}

export function clearContractCache() {
  cachedContract = null;
  cachedHash = null;
}

export function resolveCanonicalTitle(rawTitle, contract) {
  const raw = String(rawTitle || "").trim();
  if (!raw || !contract) return null;
  const titles = (contract.songs || []).map((song) => song.title);
  if (titles.includes(raw)) return raw;
  const alias = contract.navIndex?.alias || contract.finder?.alias || {};
  if (alias[raw] && titles.includes(alias[raw])) return alias[raw];
  const lower = raw.toLowerCase();
  const ciExact = titles.find((title) => title.toLowerCase() === lower);
  if (ciExact) return ciExact;
  const q = squashTitle(raw);
  if (!q) return null;
  for (const [key, target] of Object.entries(alias)) {
    if (squashTitle(key) === q && titles.includes(target)) return target;
  }
  const sqExact = titles.find((title) => squashTitle(title) === q);
  if (sqExact) return sqExact;
  if (q.length >= 2) {
    const partial = titles.filter((title) => {
      const st = squashTitle(title);
      return st && (st.includes(q) || q.includes(st));
    });
    if (partial.length === 1) return partial[0];
  }
  return null;
}

function posForFilter(set, filter) {
  if (!set) return undefined;
  return set[filter];
}

export function getZoneEntries(contract, zoneKind, zoneKey, filter = "all") {
  const finder = contract.finder || {};
  const nav = contract.navIndex || {};
  if (zoneKind === "series") {
    const rows = (finder.seriesSongs?.[zoneKey] || [])
      .map((entry) => ({ title: entry.t, position: posForFilter(entry.f, filter) || 0 }))
      .filter((entry) => entry.position > 0)
      .sort((a, b) => a.position - b.position);
    const total = posForFilter(finder.seriesTotals?.[zoneKey], filter) ?? (rows.length ? Math.max(...rows.map((r) => r.position)) : 0);
    return { entries: rows, total };
  }
  if (zoneKind === "level") {
    const folded = nav.levelFold?.[zoneKey] ?? zoneKey;
    const rows = (finder.levelSongs?.[folded] || finder.levelSongs?.[zoneKey] || [])
      .map((entry) => ({ title: entry.t, position: posForFilter(entry.f, filter) || 0 }))
      .filter((entry) => entry.position > 0)
      .sort((a, b) => a.position - b.position);
    const total = posForFilter(finder.levelTotals?.[folded] || finder.levelTotals?.[zoneKey], filter) ?? (rows.length ? Math.max(...rows.map((r) => r.position)) : 0);
    return { entries: rows, total };
  }
  if (zoneKind === "category") {
    const mirror = finder.categoryMirrors?.[zoneKey];
    if (mirror) return getZoneEntries(contract, "series", mirror, filter);
    const rows = [];
    for (const [title, cats] of Object.entries(nav.cats || {})) {
      for (const cat of cats) {
        if (cat.tile === zoneKey) rows.push({ title, position: cat.pos, total: cat.total });
      }
    }
    rows.sort((a, b) => a.position - b.position);
    if (filter === "all") {
      const total = rows.length ? Math.max(...rows.map((r) => r.total || r.position)) : 0;
      return { entries: rows.map(({ title, position }) => ({ title, position })), total };
    }
    const kept = rows.filter((row) => {
      const series = nav.series?.[row.title];
      return !series || posForFilter(series.pos, filter) !== undefined;
    });
    return {
      entries: kept.map((row, idx) => ({ title: row.title, position: idx + 1 })),
      total: kept.length,
    };
  }
  return { entries: [], total: 0 };
}

export function isSongEstimatedInZone(contract, zoneKind, zoneKey, title) {
  const est = contract.finder?.estimated;
  if (!est) return false;
  if (zoneKind === "series") return Boolean(est.series?.includes(title));
  if (zoneKind === "level") {
    const folded = contract.navIndex?.levelFold?.[zoneKey] ?? zoneKey;
    return Boolean(est.levels?.[title]?.includes(folded) || est.levels?.[title]?.includes(zoneKey));
  }
  if (zoneKind === "category") {
    const mirror = contract.finder?.categoryMirrors?.[zoneKey];
    if (mirror && est.series?.includes(title)) return true;
    return Boolean(est.categories?.[zoneKey]?.includes(title));
  }
  return false;
}
