import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { loadContract, type LoadState } from "./data";
import { FeedbackAdmin, FeedbackDialog } from "./Feedback";
import { riseObservation, riseRows, riseZone } from "./rise-observation";
import type {
  FilterKey,
  LocationItem,
  PositionSet,
  PublicContract,
  TabKey,
  ZoneSelection,
} from "./types";

const FILTERS: Array<{ key: FilterKey; label: string; short: string }> = [
  { key: "all", label: "프리미엄 전체 곡", short: "전체" },
  { key: "normal", label: "노말에서 고를 수 있는 곡", short: "노말" },
  { key: "nofull", label: "풀송 제외", short: "풀송 제외" },
  { key: "nofullremix", label: "풀송·리믹스 제외", short: "둘 다 제외" },
  { key: "onlyshort", label: "숏컷만", short: "숏컷만" },
  { key: "p_nofull", label: "프리미엄 · 풀송 제외", short: "풀송 제외" },
  { key: "p_nofullremix", label: "프리미엄 · 풀송·리믹스 제외", short: "둘 다 제외" },
  { key: "p_onlyshort", label: "프리미엄 · 숏컷만", short: "숏컷만" },
];
type CreditMode = "normal" | "premium";
type CreditPhase = "ready" | "locked" | "unlocked";
type ZoneMark = { title: string; position: number };
type PlaySnapshot = { scroll: number; creditOpen: boolean; title: string; mode: CreditMode; hearts: number; phase: CreditPhase; songZone: ZoneSelection | null; returnZone: boolean; state: unknown; url: string };
type PlayToast = { text: string; undo: boolean };
type ZoneGroupKey = "single" | "double" | "series" | "category";
const MODE_MAX: Record<CreditMode, number> = { normal: 4, premium: 6 };
const CREDIT_KEY = "pump-zone-credit";
const HEARTS_KEY = "pump-zone-hearts";
const PHASE_KEY = "pump-zone-credit-phase-v1";
const RECENT_KEY = "pump-zone-recent-v1";

function pos(set: PositionSet | undefined, filter: FilterKey): number | undefined {
  if (!set) return undefined;
  return set[filter];
}

// 프리미엄 하트 조건(p_*)도 채널 이용 가능 여부는 같은 하트의 노말 조건과 같다.
function baseFilter(filter: FilterKey): string {
  return filter.startsWith("p_") ? filter.slice(2) : filter;
}

// 기체 확인: 베이직 모드는 노말 크레딧에서만 표시된다.
function gameModeAvailable(key: string, filter: FilterKey): boolean {
  return key !== "베이직 모드" || (filter !== "all" && !filter.startsWith("p_"));
}

function channelName(key: string): string {
  return ({ "숏컷":"SHORT CUT", "리믹스":"REMIX", "풀송":"FULL SONG", "베이직 모드":"BASIC MODE", "온라인 매칭":"ONLINE MATCHING" } as Record<string,string>)[key] ?? key;
}

function channelAvailable(kind: string, filter: FilterKey): boolean {
  if (kind === "숏컷") return true;
  if (kind === "리믹스") return baseFilter(filter) !== "nofullremix" && baseFilter(filter) !== "onlyshort";
  if (kind === "풀송") return filter === "all" || filter === "normal";
  return baseFilter(filter) !== "onlyshort";
}

function heartsToFilter(mode: CreditMode, hearts: number): FilterKey {
  if (hearts >= 4) return mode === "premium" ? "all" : "normal";
  // 10-16 사용자 «S19 프리미엄 3하트 총 152곡인데 왜 곡수가 안맞지» — 프리미엄은 하트가 줄어도 프리미엄 전용곡이 남는다.
  const premium = mode === "premium" ? "p_" : "";
  if (hearts === 3) return `${premium}nofull` as FilterKey;
  if (hearts === 2) return `${premium}nofullremix` as FilterKey;
  return `${premium}onlyshort` as FilterKey;
}

// [플레이 완료] 하트 공식 — 정본은 Pump-It-Up/_modding/scripts/nav_cost.js 의 COST_OF · spend() 다(읽기 전용 대조).
//   소모: 숏컷 1 · 아케이드 2 · 리믹스 3 · 풀송 4. A 이상(rankOk)이면 소모의 절반(내림)을 회복하되,
//   아케이드는 남은 하트가 0 이하(소모==보유 포함)면 회복 없이 0 이고, 풀송·리믹스는 소모==보유여도 회복한다.
//   검증 예시: 노말 아케이드 4→3→2→0 · 프리미엄 아케이드 6→5→4→3→2→0 · 풀송 4→2 · 리믹스 3→1.
//   곡 종류는 계약의 채널(navIndex.channel.kind)이 정본이고, 없으면 finder.channelSongs 목록으로 확인한다.
//   어느 쪽에도 없으면 일반(아케이드) 곡이다.
const COST_OF: Record<string, number> = { "숏컷": 1, "아케이드": 2, "리믹스": 3, "풀송": 4 };
const PLAY_UNDO_MS = 4000;
function spend(tokens: number, kind: string, rankOk = true): number {
  const c = COST_OF[kind] || 2;
  let t = tokens - c;
  if (rankOk !== false && !(kind === "아케이드" && t <= 0)) t += Math.floor(c / 2);
  return Math.max(0, t);
}
function songKind(contract: PublicContract, title: string): string {
  const kind = contract.navIndex.channel[title]?.kind
    ?? Object.keys(COST_OF).find((key) => key !== "아케이드" && (contract.finder.channelSongs[key] ?? []).includes(title));
  return kind && COST_OF[kind] ? kind : "아케이드";
}

// 1하트는 어디에서 왔든 숏컷 전용이다. 나머지 하트에서는 이용할 수 없는 채널만 벗어난다.
const CHAN_NEED: Record<string, number> = { "숏컷": 1, "리믹스": 3, "풀송": 4 };
type EjectKind = "channel" | "shortcut" | null;
function ejectKind(zone: { kind: string; key: string } | null, remaining: number, returnZone: boolean): EjectKind {
  if (remaining === 1) return zone?.kind === "channel" && zone.key === "숏컷" ? null : "shortcut";
  if (remaining <= 0 || !returnZone) return null;   // 리셋이면 채널을 다시 쓸 수 있고, 딥링크는 기존대로 곡 URL만 지운다
  if (!zone) return null;                            // 검색 결과·홈(최근 찾기)은 기존대로 복귀
  if (zone.kind === "channel") {
    const need = CHAN_NEED[zone.key];
    if (need && remaining < need) return "channel";
    if (zone.key === "숏컷") return null;            // 숏컷 채널은 1하트로도 쓸 수 있다 — 커서가 이미 그곳이다
  }
  return null;
}

// 11-14 점검 — 지금 조건에서 못 고르는 곡이 왜 못 고르는지·무엇을 하면 나오는지. null 이면 지금 고를 수 있다.
//   하트를 늘려 나오면 그 하트 수, 노말에서 하트를 다 채워도 안 나오면 프리미엄 전용.
type Unavailable = { hearts: number } | { premium: true } | { never: true };

// 위치 조회 캐시 — 같은 계약에서 (필터, 곡)마다 locationsFor·카테고리 목록을 한 번만 계산한다.
// (카드마다 nav.cats 570곡을 다시 훑어 첫 타건이 느리던 것 — 11-14 점검 성능 메모.)
type ContractIndex = {
  categoryRows: Map<string, Array<{ title: string; position: number; total: number }>>;
  locations: Map<string, LocationItem[]>;
  unavailable: Map<string, Unavailable | null>;
};
const contractIndex = new WeakMap<PublicContract, ContractIndex>();
function indexFor(contract: PublicContract): ContractIndex {
  let index = contractIndex.get(contract);
  if (!index) {
    index = { categoryRows: new Map(), locations: new Map(), unavailable: new Map() };
    contractIndex.set(contract, index);
  }
  return index;
}

// 지금 필터의 카테고리 목록을 미리 만들어 둔다 — 첫 검색 때 카드마다 처음부터 훑지 않도록.
function warmCategoryIndex(contract: PublicContract, filter: FilterKey): void {
  const tiles = new Set<string>();
  for (const rows of Object.values(contract.navIndex.cats)) for (const row of rows) tiles.add(row.tile);
  for (const tile of tiles) categoryEntries(contract, tile, filter);
}

function unavailable(contract: PublicContract, title: string, mode: CreditMode, hearts: number): Unavailable | null {
  const cache = indexFor(contract).unavailable;
  const cacheKey = `${mode}|${hearts}|${title}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  let result: Unavailable | null = null;
  if (!locationsFor(contract, title, heartsToFilter(mode, hearts)).length) {
    result = { never: true };
    for (let h = hearts + 1; h <= MODE_MAX[mode]; h += 1) {
      if (locationsFor(contract, title, heartsToFilter(mode, h)).length) { result = { hearts: h }; break; }
    }
    if ("never" in result && mode === "normal" && locationsFor(contract, title, heartsToFilter("premium", MODE_MAX.premium)).length) result = { premium: true };
  }
  cache.set(cacheKey, result);
  return result;
}

function unavailableShort(reason: Unavailable): string {
  if ("hearts" in reason) return `하트 ${reason.hearts}개부터`;
  if ("premium" in reason) return "프리미엄 전용";
  return "고를 수 없음";
}

// 기체에서 빠진 곡(navIndex.gone) 가운데 검색어와 맞는 것 — 글자·공백·문장부호를 빼고 견준다
function squash(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}
function goneMatches(contract: PublicContract, query: string): string[] {
  const q = squash(query);
  if (q.length < 2) return [];
  return (contract.navIndex.gone ?? []).filter((title) => squash(title).includes(q));
}


function previousLevelPosition(contract: PublicContract, level: string, title: string, filter: FilterKey) {
  const pending = contract.finder.pendingLevelPositions?.[level];
  // Level-zone rows are arcade charts. The premium 3/2-heart views retain all of them.
  const base = filter === "p_nofull" || filter === "p_nofullremix" ? "all" : filter;
  const position = pos(pending?.previousPositions?.[title], base);
  const total = pos(pending?.previousTotals, base);
  return position && total ? { position, total, estimated: pending?.previousEstimated?.includes(title) ?? false } : null;
}

function levelLabel(channel: string, folds: Record<string, string>): string {
  return Object.values(folds).includes(channel) ? `${channel} OVER` : channel;
}

function chartLabels(charts: string[], folds: Record<string, string>): string[] {
  return [...new Set(charts.map((chart) => levelLabel(folds[chart] ?? chart, folds)))];
}

export function ringMove(from: number, to: number, total: number): { n: number; dir: "←" | "→" | "" } {
  if (!from || !to || !total) return { n: 0, dir: "" };
  const fwd = (((to - from) % total) + total) % total;
  const back = total - fwd;
  if (fwd === 0) return { n: 0, dir: "" };
  return fwd <= back ? { n: fwd, dir: "→" } : { n: back, dir: "←" };
}

// 위치 근거 등급이 「구간확정」류(확인한 두 지점 사이를 순서 규칙으로 메운 값)이면 확정이 아니라 추정으로 보여 준다 — README: "구간확정류는 확정이 아니라 추정이다".
function isInferredGrade(src?: string): boolean {
  return Boolean(src && /^(추정|구간확정)/.test(src.trim()));
}

function isEstimatedPosition(contract: PublicContract, kind: LocationItem["kind"] | "channel", title: string, listKey: string): boolean {
  const est = contract.finder.estimated;
  if (kind === "category") {
    if (listKey === riseZone && riseObservation(contract)?.confirmed.some(row => row.title === title)) return false;
    if (est?.categories?.[listKey]?.includes(title)) return true;
    if (contract.finder.categoryMirrors?.[listKey] && est?.series.includes(title)) return true;
    // 카테고리 칸에 남아 있는 근거 등급(src: 구간확정 등)도 따른다 — 러브 이즈 어 데인저 존 2 ORIGINAL 같은 칸.
    return (contract.navIndex.cats[title] ?? []).some((row) => row.tile === listKey && isInferredGrade(row.src));
  }
  if (!est) return false;
  if (kind === "series") return est.series.includes(title);
  if (kind === "level") {
    const folded = contract.navIndex.levelFold?.[listKey] ?? listKey;
    return Boolean(est.levels[title]?.includes(folded) || est.levels[title]?.includes(listKey));
  }
  return false;
}

// 채보 칩의 성향 태그(chartMeta.tags)는 5key 태그(tagsKo, 가중치 0.5 이상)와 skill_tags.csv 의 달리기를 기존 687곡·채보에만 병합한 것이다.
// 빠른 틀기가 처음 나오는 시각(chartMeta.twistSec)은 대부분 0:06~0:08 이라 변별력이 없어 칩에 표시하지 않는다
// (계약 데이터에는 호환을 위해 남겨 둠).
const CHART_TAG_HINT = "채보의 5key 성향 태그";

// 코옵(CO-OP) — 채보 이름 C2~C5 의 숫자는 «인원 수»다. 난이도존(싱글/더블)처럼 채보별 위치(navIndex.levels)는 계약에 없고,
// 곡마다 한 자리인 CO-OP 채널 차례(finder.coopSongs, 135칸)만 있다. 그 위치는 보여 주고, 없는 위치 숫자는 지어내지 않는다.
// overrides.ts 가 공지 신곡을 coopSongs 에 덧붙일 때는 n 에 채널 위치가 아니라 인원 수가 들어간다 — peopleSrc 가 있는 계약 원본 행만 채널 위치로 본다.
function coopPeopleOf(chart: string): string {
  const digits = chart.match(/\d+/g);
  return digits ? digits[digits.length - 1] : "";
}
function coopList(contract: PublicContract): Array<{ n: number; t: string; people?: string }> {
  return (contract.finder.coopSongs ?? []).filter((entry) => entry.peopleSrc !== undefined).slice().sort((a, b) => a.n - b.n);
}
function coopFor(contract: PublicContract, title: string): { position: number; total: number; people: string } | null {
  const list = contract.finder.coopSongs ?? [];
  const hit = list.find((entry) => entry.t === title);
  if (!hit || hit.peopleSrc === undefined) return null;
  const total = list.reduce((max, entry) => (entry.peopleSrc !== undefined ? Math.max(max, entry.n) : max), 0);
  if (!total || !hit.n) return null;
  const charts = contract.navIndex.chartsOf[title] ?? contract.finder.chartsOf?.[title] ?? [];
  const cChart = charts.find((chart) => /^C/i.test(chart));
  return { position: hit.n, total, people: hit.people || (cChart ? coopPeopleOf(cChart) : "") };
}

function locationsFor(contract: PublicContract, title: string, filter: FilterKey): LocationItem[] {
  const index = indexFor(contract);
  const cacheKey = `${filter}|${title}`;
  const cached = index.locations.get(cacheKey);
  if (cached) return cached;
  const nav = contract.navIndex;
  const items: LocationItem[] = [];
  index.locations.set(cacheKey, items);
  // 시리즈 위치가 전체에는 있지만 선택 필터에는 없으면 프리미엄 전용곡이다.
  // 이때 필터 구분이 없는 옛 카테고리 판독으로 우회 노출하면 안 된다.
  const titleSeries = nav.series[title];
  if (titleSeries?.pos.all && !pos(titleSeries.pos, filter)) return items;
  const seenLevelChannels = new Set<string>();
  for (const chart of nav.chartsOf[title] ?? []) {
    const channel = nav.levelFold?.[chart] ?? chart;
    if (seenLevelChannels.has(channel)) continue;
    const positions = nav.levels[`${title}|${channel}`] ?? nav.levels[`${title}|${chart}`];
    const position = pos(positions, filter);
    const total = pos(nav.levelTotals[channel], filter);
    if (position && total) {
      seenLevelChannels.add(channel);
      items.push({ id: `level:${channel}`, kind: "level", label: levelLabel(channel, nav.levelFold ?? {}), sublabel: channel.startsWith("S") ? "싱글" : "더블", position, total, listKey: channel });
    }
  }
  const series = nav.series[title];
  const seriesPosition = pos(series?.pos, filter);
  const seriesTotal = pos(series ? nav.seriesTotals[series.zone] : undefined, filter);
  if (series && seriesPosition && seriesTotal) {
    items.push({ id: `series:${series.zone}`, kind: "series", label: series.zone, sublabel: "시리즈존", position: seriesPosition, total: seriesTotal, listKey: series.zone });
    for (const [category, mirrorZone] of Object.entries(contract.finder.categoryMirrors ?? {})) {
      if (mirrorZone === series.zone && baseFilter(filter) !== "onlyshort") {
        items.push({ id: `category:${category}`, kind: "category", label: category, sublabel: "카테고리", position: seriesPosition, total: seriesTotal, listKey: category });
      }
    }
  }
  const channel = nav.channel[title];
  if (channel && channelAvailable(channel.kind, filter)) {
    items.push({ id: `channel:${channel.kind}`, kind: "channel", label: channelName(channel.kind), sublabel: "전용 채널", position: channel.pos, total: channel.total, listKey: channel.kind });
  }
  const coop = coopFor(contract, title);
  if (coop) {
    items.push({ id: "channel:CO-OP", kind: "channel", label: coop.people ? `CO-OP ${coop.people}인` : "CO-OP", sublabel: "코옵", position: coop.position, total: coop.total, listKey: "CO-OP" });
  }
  for (const [mode, list] of Object.entries(contract.finder.modeSongs ?? {})) {
    if (!gameModeAvailable(mode, filter)) continue;
    const index = list.indexOf(title);
    if (index >= 0) items.push({ id: `mode:${mode}`, kind: "channel", label: channelName(mode), sublabel: "게임 모드", position: index + 1, total: list.length, listKey: mode });
  }
  if (baseFilter(filter) !== "onlyshort") {
    for (const category of nav.cats[title] ?? []) {
      const filtered = categoryEntries(contract, category.tile, filter);
      const hit = filtered.find((row) => row.title === title);
      if (hit) {
        items.push({ id: `category:${category.tile}`, kind: "category", label: category.tile, sublabel: "카테고리", position: hit.position, total: hit.total, listKey: category.tile });
      }
    }
  }
  return items;
}

function categoryEntries(contract: PublicContract, key: string, filter: FilterKey): Array<{ title: string; position: number; total: number }> {
  const cache = indexFor(contract).categoryRows;
  const cacheKey = `${filter}|${key}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const observed = key === riseZone ? riseRows(contract, filter) : undefined;
  if (observed !== undefined) {
    cache.set(cacheKey, observed);
    return observed;
  }
  const mirrorZone = contract.finder.categoryMirrors?.[key];
  if (mirrorZone) {
    const total = pos(contract.finder.seriesTotals[mirrorZone], filter) ?? 0;
    const mirrored = (contract.finder.seriesSongs[mirrorZone] ?? [])
      .map((entry) => ({ title: entry.t, position: pos(entry.f, filter) ?? 0, total }))
      .filter((entry) => entry.position > 0)
      .sort((a, b) => a.position - b.position);
    cache.set(cacheKey, mirrored);
    return mirrored;
  }
  const rows: Array<{ title: string; position: number; total: number }> = [];
  for (const [title, categories] of Object.entries(contract.navIndex.cats)) {
    for (const category of categories) {
      if (category.tile === key) rows.push({ title, position: category.pos, total: category.total });
    }
  }
  rows.sort((a, b) => a.position - b.position);
  // 카테고리 번호는 프리미엄(전체 곡) 기준이다. 다른 하트 조건이면 그 조건에서 못 고르는 곡(시리즈 위치가 없는 곡)을 빼고 번호를 다시 센다.
  let result = rows;
  if (filter !== "all") {
    const kept = rows.filter((row) => {
      const series = contract.navIndex.series[row.title];
      return !series || pos(series.pos, filter) !== undefined;
    });
    result = kept.map((row, index) => ({ ...row, position: index + 1, total: kept.length }));
  }
  cache.set(cacheKey, result);
  return result;
}

function listFor(contract: PublicContract, location: LocationItem, filter: FilterKey): Array<{ title: string; position: number }> {
  const finder = contract.finder;
  if (location.kind === "level") {
    return (finder.levelSongs[location.listKey] ?? [])
      .map((entry) => ({ title: entry.t, position: pos(entry.f, filter) ?? 0 }))
      .filter((entry) => entry.position > 0)
      .sort((a, b) => a.position - b.position);
  }
  if (location.kind === "series") {
    return (finder.seriesSongs[location.listKey] ?? [])
      .map((entry) => ({ title: entry.t, position: pos(entry.f, filter) ?? 0 }))
      .filter((entry) => entry.position > 0)
      .sort((a, b) => a.position - b.position);
  }
  if (location.kind === "channel") {
    if (!gameModeAvailable(location.listKey, filter)) return [];
    if (location.listKey === "CO-OP") return coopList(contract).map((entry) => ({ title: entry.t, position: entry.n }));
    return (finder.channelSongs[location.listKey] ?? finder.modeSongs?.[location.listKey] ?? finder.modeRows?.[location.listKey] ?? []).map((title, index) => ({ title, position: index + 1 }));
  }
  return categoryEntries(contract, location.listKey, filter).map(({ title, position }) => ({ title, position }));
}

function Icon({ name }: { name: "search" | "zones" | "recent" | "sun" | "moon" | "back" | "share" | "close" | "home" }) {
  const paths = {
    home: <><path d="M4 11.5 12 4l8 7.5"/><path d="M6 10v10h12V10"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    zones: <><path d="M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v5H4zM14 15h6v5h-6z"/></>,
    recent: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
    moon: <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z"/>,
    back: <path d="m15 18-6-6 6-6"/>,
    share: <><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}

// 옛 편성표의 q와 공유 주소의 song을 같은 규칙으로 읽는다. 충돌·동명은 직접 검색으로 돌린다.
function readSongLink(contract: PublicContract) {
  const params = new URLSearchParams(location.search);
  const names = [...new Set([...params.getAll("song"), ...params.getAll("q")].map((name) => name.trim()))];
  const query = names.find(Boolean) || "";
  const exact = names.length === 1 && query && contract.songs.filter((song) => song.title === query).length === 1;
  return { query, title: exact ? query : null };
}

// 공유 주소의 크레딧 상태(?mode=normal|premium&hearts=1..6) — 링크를 받은 기기에서는 이 세션에만 적용하고
// 기기에 저장된 값은 덮어쓰지 않는다. 범위 밖 값·모르는 값은 무시한다.
function readCreditLink(): { mode: CreditMode | null; hearts: number | null } {
  const params = new URLSearchParams(location.search);
  const rawMode = (params.get("mode") ?? "").trim().toLowerCase();
  const mode: CreditMode | null = rawMode === "normal" || rawMode === "premium" ? rawMode : null;
  const rawHearts = (params.get("hearts") ?? "").trim();
  const hearts = /^[1-6]$/.test(rawHearts) ? Number(rawHearts) : null;
  return { mode, hearts };
}

function clearCreditLink() {
  const url = new URL(location.href);
  if (!url.searchParams.has("mode") && !url.searchParams.has("hearts")) return;
  url.searchParams.delete("mode");
  url.searchParams.delete("hearts");
  history.replaceState(history.state, "", url);
}

export default function App() {
  const [contract, setContract] = useState<PublicContract | null>(null);
  const [loadState, setLoadState] = useState<LoadState | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [overlayQuery, setOverlayQuery] = useState<string | null>(() => history.state?.detailSearch ? String(history.state.detailQuery ?? "") : null);
  const [selectedTitle, setSelectedTitle] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("search");
  // 주소로 들어온 크레딧(공유 링크) — 세션 오버라이드. 사용자가 직접 바꾸기 전에는 localStorage 에 쓰지 않는다.
  const creditLink = useMemo(readCreditLink, []);
  const creditOverride = useRef(false);
  // 10-16 «새로고침해도 노말·프리미엄·하트 개수 유지» — 이 기기에만 기억한다.
  const [creditMode, setCreditMode] = useState<CreditMode>(() => {
    if (creditLink.mode) { creditOverride.current = true; return creditLink.mode; }
    try { return localStorage.getItem(CREDIT_KEY) === "premium" ? "premium" : "normal"; } catch { return "normal"; }
  });
  const [hearts, setHearts] = useState(() => {
    let fallback: CreditMode = "normal";
    try { fallback = localStorage.getItem(CREDIT_KEY) === "premium" ? "premium" : "normal"; } catch { fallback = "normal"; }
    const mode = creditLink.mode ?? fallback;
    const max = MODE_MAX[mode];
    if (creditLink.hearts !== null && creditLink.hearts <= max) { creditOverride.current = true; return creditLink.hearts; }
    if (creditLink.mode && creditLink.mode !== fallback) { creditOverride.current = true; return max; }
    try {
      const saved = Number(localStorage.getItem(HEARTS_KEY));
      return saved >= 1 && saved <= max ? saved : max;
    } catch { return MODE_MAX.normal; }
  });
  const shortcutOnly = hearts === 1;
  const [shortQuery, setShortQuery] = useState("");
  const shortAnchor = useRef<{ position: string; top: number } | null>(null);
  const [creditPhase,setCreditPhase] = useState<CreditPhase>(() => {
    const inferred = hearts === MODE_MAX[creditMode] ? "ready" : "locked";
    if (creditOverride.current) return inferred;
    try {
      const saved = JSON.parse(localStorage.getItem(PHASE_KEY) ?? "null");
      if (saved?.mode === creditMode && saved.hearts === hearts &&
          (saved.phase === "locked" || saved.phase === "unlocked" || (saved.phase === "ready" && inferred === "ready"))) return saved.phase;
    } catch { /* 저장본에 단계가 없으면 남은 하트 기준으로 복원한다. */ }
    return inferred;
  });
  useEffect(() => {
    if (creditOverride.current) return;   // 주소로 온 크레딧은 이번 세션에만 — 이 기기 저장값은 그대로 둔다
    try {
      localStorage.setItem(CREDIT_KEY, creditMode);
      localStorage.setItem(HEARTS_KEY, String(hearts));
      localStorage.setItem(PHASE_KEY, JSON.stringify({mode:creditMode,hearts,phase:creditPhase}));
    } catch { /* 저장 못 하는 브라우저면 기본값 */ }
  }, [creditMode, hearts, creditPhase]);
  function adoptLocalCredit() { creditOverride.current = false; clearCreditLink(); }
  function pickCreditMode(next: CreditMode) {
    adoptLocalCredit();
    if (creditPhase === "locked") { setCreditPhase("unlocked"); return; }
    if (next === creditMode) return;
    // A real different-mode selection starts a new credit. Unlocking alone does not.
    const remaining = MODE_MAX[next];
    setCreditMode(next);
    setHearts(remaining);
    setCreditPhase("ready");
    playUndo.current = null;
    setPlayToast(null);
    if (zone?.kind === "channel" && !gameModeAvailable(zone.key, heartsToFilter(next, remaining))) {
      history.replaceState({ tab: "zones" }, "", location.href);
      setZone(null);
      setZoneMark(null);
      pendingScroll.current = null;
      scrollTopNext.current = true;
    }
  }
  function pickHearts(next: number, newCredit = false) {
    adoptLocalCredit();
    if (next === 1 && !shortcutOnly) {
      // Preserve the visible row when switching from the looping channel itself.
      const top = document.querySelector(".zone-head")?.getBoundingClientRect().bottom ?? 0;
      const cursor = Math.max(top, window.innerHeight / 2);
      const visible = zone?.kind === "channel" && zone.key === "숏컷"
        ? Array.from(document.querySelectorAll(".zone-song-list button")).find(b => b.getBoundingClientRect().bottom >= cursor) : null;
      shortAnchor.current = visible ? { position: visible.querySelector("b")?.textContent ?? "", top: visible.getBoundingClientRect().top } : null;
      setOverlayQuery(null);
      setShortQuery("");
    }
    setHearts(next);
    if (newCredit) setCreditPhase("ready");
    else if (next !== hearts || creditPhase !== "ready") setCreditPhase("locked");
  }
  const filter = heartsToFilter(creditMode, hearts);
  const [zone, setZone] = useState<ZoneSelection | null>(null);
  // 위치 조회 역색인 — 계약·필터가 바뀔 때 지금 필터의 카테고리 목록을 한 번만 만들어 둔다(첫 타건 스캔 제거).
  useMemo(() => { if (contract) warmCategoryIndex(contract, filter); }, [contract, filter]);
  function readRecent(): string[] {
    const items: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(items) ? [...new Set(items.filter((item): item is string => typeof item === "string" && !!item))].slice(0, 12) : [];
  }
  const [recent, setRecent] = useState<string[]>(() => {
    try { return readRecent(); } catch { return []; }
  });
  function refreshRecent() {
    try { setRecent(readRecent()); } catch { /* 기존 화면은 보전한다 */ }
  }
  function changeRecent(title: string | null) {
    const change = () => {
      let items: string[] = [];
      if (title) {
        items = [title, ...readRecent().filter(item => item !== title)].slice(0, 12);
        localStorage.setItem(RECENT_KEY, JSON.stringify(items));
      } else localStorage.removeItem(RECENT_KEY);
      setRecent(items);
    };
    const failed = () => {
      refreshRecent();
      window.alert("최근 찾기를 기기에 저장하지 못했어. 브라우저의 저장 권한과 공간을 확인해 줘.");
    };
    try {
      if (navigator.locks) void navigator.locks.request(RECENT_KEY, change).catch(failed);
      else change();
    } catch { failed(); }
  }
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (!event.key || event.key === RECENT_KEY) refreshRecent();
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refreshRecent);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refreshRecent);
    };
  }, []);
  const [light, setLight] = useState(() => { try { return localStorage.getItem("pump-zone-theme") === "light"; } catch { return false; } });
  // 곡 상세 화면에서는 큰 크레딧 바를 접어 두고, 상세 머리의 «프리미엄 · ♥2/6» 칩으로 편다.
  const [detailCreditOpen, setDetailCreditOpen] = useState(false);
  // [플레이 완료] 토스트 — 4초 동안 «되돌리기 ↶» 로 직전 하트 상태와 곡을 되살린다.
  const [playToast, setPlayToast] = useState<PlayToast | null>(null);
  const playUndo = useRef<PlaySnapshot | null>(null);
  useEffect(() => {
    if (!playToast) return;
    const timer = window.setTimeout(() => { playUndo.current = null; setPlayToast(null); }, PLAY_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [playToast]);
  const detailOpen = !shortcutOnly && tab === "search" && Boolean(selectedTitle);
  useEffect(() => { if (!selectedTitle) setDetailCreditOpen(false); }, [selectedTitle]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // 새 배포·새 위치 자료 알림 — 화면이 열려 있는 동안 1분마다, 그리고 화면으로 돌아올 때 확인한다(10-16 사용자 «내용물 바꼈는데 새로고침 하라 안뜨는거 불편»).
  useEffect(() => {
    if (!contract) return;
    let stopped = false;
    async function check() {
      try {
        const [v, c] = await Promise.all([
          fetch("/version.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
          fetch("/data/current.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
        ]);
        if (stopped) return;
        // 10-16 «새로고침 뜨는 게 아니라 강제 새로고침하면 안 돼? 굳이 유저한테 시킬 이유가 있나» — 알림 없이 바로 다시 불러온다.
        //   보던 곡은 주소(?song=)에, 크레딧·하트·싱글/더블은 기기 저장에 있어 그대로 이어진다(열어 둔 존 목록만 첫 화면으로).
        //   같은 새 판으로 30초 안에 또 다시 불러오지는 않는다 — 배포 직후 옛 화면이 한 번 더 오는 동안 되풀이 새로고침 방지.
        if ((v?.build && v.build !== __BUILD_ID__) || (c?.contentHash && c.contentHash !== contract!.contentHash)) {
          const target = `${v?.build ?? ""}|${c?.contentHash ?? ""}`;
          let last: { target?: string; at?: number } = {};
          try { last = JSON.parse(sessionStorage.getItem("pump-zone-reload") ?? "{}"); } catch { /* 없음 */ }
          if (last.target === target && Date.now() - (last.at ?? 0) < 30_000) return;
          try { sessionStorage.setItem("pump-zone-reload", JSON.stringify({ target, at: Date.now() })); } catch { /* 저장 못 해도 다시 불러온다 */ }
          location.reload();
        }
      } catch { /* 오프라인이면 다음 확인 때 */ }
    }
    const timer = window.setInterval(check, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    check();
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [contract]);
  const [adminOpen, setAdminOpen] = useState(() => new URLSearchParams(location.search).get("admin") === "feedback");
  const searchRef = useRef<HTMLInputElement>(null);
  const [returnZone, setReturnZone] = useState(false);
  // [플레이 완료] 로비 방출 — history.back() 으로 곡 기록을 되돌린 직후 popstate 가 채널 목록 대신 로비를 열도록 표시한다.
  const ejectPending = useRef(false);
  // 10-16 «검색으로 들어가면 위치 좌우는 굳이 나올 필요 없어 · 존에서 눌러 들어가면 그 존과 관련시켜 좌우 곡» — 곡을 연 존
  const [songZone, setSongZone] = useState<ZoneSelection | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const pendingScroll = useRef<number | "first" | "mark" | null>(null);
  // 11-14 점검 — 곡 화면에서 연 존 목록은 그 곡 줄을 가운데에 두고 표시한다(존 타일에서 연 목록은 10-16 대로 첫 곡).
  const [zoneMark, setZoneMark] = useState<ZoneMark | null>(null);
  // 주소로 연 곡이 없을 때(기체에서 빠진 곡·없는 이름) 한 줄로 알린다
  const [missingSong, setMissingSong] = useState<string | null>(null);
  const scrollTopNext = useRef(false);
  const pendingSongScroll = useRef<number | null>(null);
  const pendingSearchScroll = useRef<number | null>(null);
  useEffect(() => { history.scrollRestoration = "manual"; }, []);
  // 고정 검색 묶음 높이 — ResizeObserver 가 늦거나 안 도는 경우(숨은 탭)에도 그리기 직후 바로 맞춘다.
  useLayoutEffect(() => {
    const hero = document.querySelector<HTMLElement>(".hero");
    document.documentElement.style.setProperty("--hero-h", hero ? `${hero.offsetHeight}px` : "0px");
  });
  // 10-16 «노말부터 곡 검색까지 고정 · 존은 돌아가기 버튼이랑 S1 까지» — 존 머리는 고정된 검색 묶음 바로 밑에 붙는다(그 높이를 잰다).
  useEffect(() => {
    const hero = document.querySelector(".hero");
    if (!hero) return;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty("--hero-h", `${Math.ceil(hero.getBoundingClientRect().height)}px`));
    observer.observe(hero);
    return () => observer.disconnect();
  }, [contract, detailOpen]);
  useLayoutEffect(() => {
    if (!shortcutOnly || !contract) return;
    const anchor = shortAnchor.current;
    shortAnchor.current = null;
    const row = anchor && Array.from(document.querySelectorAll(".shortcut-only [data-position]"))
      .find(el => el.getAttribute("data-position") === anchor.position);
    if (row) window.scrollBy({ top: row.getBoundingClientRect().top - anchor.top, behavior: "instant" });
    else window.scrollTo({ top: 0, behavior: "instant" });
  }, [shortcutOnly, contract]);
  useLayoutEffect(() => {
    if (pendingSongScroll.current !== null && selectedTitle) {
      window.scrollTo({ top: pendingSongScroll.current, behavior: "instant" });
      pendingSongScroll.current = null;
      return;
    }
    if (scrollTopNext.current) {
      scrollTopNext.current = false;
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (pendingSearchScroll.current !== null && !selectedTitle && tab === "search") {
      window.scrollTo({ top: pendingSearchScroll.current, behavior: "instant" });
      pendingSearchScroll.current = null;
      return;
    }
    if (pendingScroll.current === null || !zone) return;
    const target = pendingScroll.current;
    pendingScroll.current = null;
    {
      let top = typeof target === "number" ? target : 0;
      // 10-16 «위에 번호로도 이동할 경우가 있어 … 스크롤을 위로 올려서 마지막 번호가 위에서도 보일 수 있게» —
      // 목록 뒤 절반을 위에 깔았으니, 처음 열 때는 첫 곡이 고정 머리 바로 밑에 오게 내려 둔다.
      if (target === "first" || target === "mark") {
        const first = (target === "mark" ? document.querySelector<HTMLElement>(".zone-song-list [data-mark]") : null)
          ?? document.querySelector<HTMLElement>(".zone-song-list [data-first]");
        const head = document.querySelector<HTMLElement>(".zone-head");
        const hero = document.querySelector<HTMLElement>(".hero");
        // 10-16 «1번 위치가 처음에 들어갈 때 화면 상단에 있는데 중앙으로 · 위로 스크롤 해도 된다는거 인식할 수 있게» —
        // 고정 머리 밑 ~ 하단 메뉴 위 사이 가운데에 첫 곡을 둔다(위에 지난 번호들이 보인다).
        const headBottom = (hero?.offsetHeight ?? 0) + (head?.offsetHeight ?? 0);
        const navTop = document.querySelector<HTMLElement>(".bottom-nav")?.getBoundingClientRect().top ?? window.innerHeight;
        if (first) top = first.getBoundingClientRect().top + window.scrollY - (headBottom + (navTop - headBottom) / 2 - first.offsetHeight / 2);
      }
      window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
    }
  }, [zone, tab, selectedTitle, query, overlayQuery]);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
    try { localStorage.setItem("pump-zone-theme", light ? "light" : "dark"); } catch { /* 저장 실패 시 화면 상태 유지 */ }
  }, [light]);

  useEffect(() => {
    loadContract().then(({ contract: loaded, state }) => {
      setContract(loaded);
      setLoadState(state);
      const { query: title, title: selected } = readSongLink(loaded);
      setSelectedTitle(selected);
      if (selected) { setSongZone(history.state?.songZone ?? null); setReturnZone(Boolean(history.state?.returnZone)); }
      if (title && !selected) { setMissingSong(title); setQuery(title); }
    }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "위치 데이터를 불러오지 못했습니다"));
  }, []);

  // 11-14 주인 «ctrl K는 왜 있는거지» → «추천대로 해» — 딱지는 빼고, PC 에선 열자마자 검색 칸에 커서 · 어디서든 글자를 치면 검색 칸으로.
  // 첫 화면이나 기록 복귀로 열릴 때는 모바일 키보드를 자동으로 띄우지 않는다.
  useEffect(() => {
    if (contract && matchMedia("(hover: hover) and (pointer: fine)").matches) searchRef.current?.focus({ preventScroll: true });
  }, [contract]);
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      const shortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      const target = event.target as HTMLElement | null;
      // 한글 입력기는 keydown 의 key 가 «Process» 로 온다 — 그것도 글자 치기로 본다
      const typing = !event.metaKey && !event.ctrlKey && !event.altKey && ((event.key.length === 1 && event.key !== " ") || event.key === "Process")
        && !target?.closest?.("input, textarea, select, [contenteditable], .info-sheet, .feedback-dialog");
      if (!shortcut && !typing) return;
      if (shortcut) event.preventDefault();
      if (shortcutOnly) { searchRef.current?.focus({ preventScroll:true }); return; }
      if (selectedTitle) {
        if (overlayQuery === null) {
          if (typing && event.key !== "Process") event.preventDefault();
          searchFromDetail(typing && event.key !== "Process" ? event.key : "");
        } else if (shortcut) {
          document.querySelector<HTMLInputElement>(".detail-search-sheet input")?.focus({ preventScroll: true });
        }
        return;
      }
      setTab("search");
      setSelectedTitle(null);
      setZone(null);
      searchRef.current?.focus({ preventScroll: true });   // 같은 키 입력이 그대로 칸에 들어가도록 기다리지 않고 바로 옮긴다
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [selectedTitle, overlayQuery, songZone, returnZone, shortcutOnly]);

  useEffect(() => {
    function restoreUrlState() {
      if (!contract) return;
      if (!creditOverride.current) clearCreditLink();
      if (shortcutOnly) {
        const link = readSongLink(contract);
        setOverlayQuery(null);
        setSelectedTitle(link.title);
        setMissingSong(link.title ? null : link.query || null);
        setShortQuery(history.state?.shortcutQuery ?? "");
        setZone(null); setTab("search"); setQuery(""); setReturnZone(false); setSongZone(null);
        window.scrollTo({top: history.state?.shortcutScroll ?? 0, behavior:"instant"});
        return;
      }
      const detailState = history.state as { detailSearch?: boolean; detailQuery?: string; songZone?: ZoneSelection | null; returnZone?: boolean; songScroll?: number } | null;
      setOverlayQuery(detailState?.detailSearch ? detailState.detailQuery ?? "" : null);
      if (ejectPending.current) {
        // [플레이 완료] 방출 — 곡 기록만 되돌리고(«되돌리기 ↶» 뒤 «< 결과로» 가 원래 채널 목록으로 돌아가도록) 화면은 로비(홈)로 보낸다.
        ejectPending.current = false;
        setMissingSong(null);
        setSelectedTitle(null);
        setQuery("");
        setTab("search");
        setZone(null);
        setZoneMark(null);
        setSongZone(null);
        setReturnZone(false);
        scrollTopNext.current = true;
        return;
      }
      const { title, query } = readSongLink(contract);
      setSelectedTitle(title);
      setMissingSong(!title && query ? query : null);
      if (!title && query) {
        setTab("search");
        setZone(null);
        setQuery(query);
        return;
      }
      // 10-16 «존 목록에서 곡 누르고 뒤로가기 하면 존 목록으로» — 곡을 연 자리가 존이면 그 존과 목록 스크롤로 돌아간다.
      const back = history.state as { zone?: ZoneSelection; scroll?: number; mark?: ZoneMark | null } | null;
      if (!title && back?.zone) {
        setQuery("");
        setTab("zones");
        if (back.zone.kind === "channel" && !gameModeAvailable(back.zone.key, filter)) {
          history.replaceState({ tab: "zones" }, "", location.href);
          setZone(null);
          setZoneMark(null);
          setReturnZone(false);
          pendingScroll.current = null;
          scrollTopNext.current = true;
          return;
        }
        setZone(back.zone);
        setZoneMark(back.mark ?? null);
        setReturnZone(false);
        pendingScroll.current = back.scroll ?? 0;
        return;
      }
      const searchBack = history.state as { origin?: string; query?: string; scroll?: number } | null;
      if (!title && searchBack?.origin) {
        setQuery(searchBack.query ?? "");
        setTab("search");
        setZone(null);
        setReturnZone(false);
        pendingSearchScroll.current = searchBack.scroll ?? 0;
        return;
      }
      if (!title && (history.state as { tab?: string } | null)?.tab === "zones") {
        setQuery("");
        setTab("zones");
        setZone(null);
        scrollTopNext.current = true;
        return;
      }
      if (title) {
        setQuery("");
        setTab("search");
        setZone(null);
        setSongZone(detailState?.songZone ?? null);
        setReturnZone(detailState?.returnZone ?? false);
        // 10-16 «S4 누르면 이동 후 본래로 돌아올 때 왜 스크롤 아래로 끌어당겨지냐» — 존 목록의 깊은 스크롤이 곡 화면에 남던 것.
        // 곡 화면을 떠날 때 적어 둔 자리(없으면 맨 위)로 돌린다.
        if (!detailState?.detailSearch) pendingSongScroll.current = detailState?.songScroll ?? 0;
        return;
      }
      setQuery("");
      setTab("search");
      setZone(null);
      setSongZone(null);
      setReturnZone(false);
    }
    window.addEventListener("popstate", restoreUrlState);
    return () => window.removeEventListener("popstate", restoreUrlState);
  }, [contract, filter, shortcutOnly]);

  const titles = useMemo(() => contract?.songs.map((song) => song.title) ?? [], [contract]);
  const inverseAliases = useMemo(() => {
    const map: Record<string, string[]> = {};
    if (!contract) return map;
    for (const [alias, canonical] of Object.entries(contract.navIndex.alias)) (map[canonical] ??= []).push(alias);
    return map;
  }, [contract]);
  const results = useMemo(() => {
    const text = overlayQuery ?? query;
    if (!text.trim() || !window.NAV_SEARCH) return [];
    const literal = (value: string) => value.trim().normalize("NFC").toLowerCase();
    const exact = literal(text);
    const priority = (title: string) => literal(title) === exact ? 0 : (inverseAliases[title] ?? []).some(alias => literal(alias) === exact) ? 1 : 2;
    return window.NAV_SEARCH.rankTitles(text, titles, (title) => inverseAliases[title] ?? [])
      .sort((a, b) => priority(a.title) - priority(b.title)).slice(0, 24);
  }, [query, overlayQuery, titles, inverseAliases]);
  // 첫 타건이 느리지 않게 — 검색 모듈(자모 비교·정렬)을 화면이 뜬 뒤 한 번 미리 돌려 둔다(11-14 성능 메모: 첫 타건 147ms@4×CPU).
  useEffect(() => {
    if (!contract || !window.NAV_SEARCH) return;
    const warm = () => { try { window.NAV_SEARCH!.rankTitles("노", titles, (title) => inverseAliases[title] ?? []); } catch { /* 미리 돌리기 실패는 무시 */ } };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) {
      const id = idle(warm, { timeout: 1200 });
      return () => { (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id); };
    }
    const id = window.setTimeout(warm, 600);
    return () => window.clearTimeout(id);
  }, [contract, titles, inverseAliases]);

  function clearSongFromUrl() {
    const url = new URL(location.href);
    url.searchParams.delete("song");
    url.searchParams.delete("q");
    url.searchParams.delete("chart");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function openAdmin() {
    const url = new URL(location.href);
    url.searchParams.set("admin", "feedback");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    setAdminOpen(true);
  }

  function closeAdmin() {
    const url = new URL(location.href);
    url.searchParams.delete("admin");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    setAdminOpen(false);
  }

  function updateQuery(value: string) {
    const params = new URLSearchParams(location.search);
    if (params.has("song") || params.has("q")) clearSongFromUrl();
    setMissingSong(null);
    setQuery(value);
    setSelectedTitle(null);
    setZone(null);
    if (value.trim()) setTab("search");
  }

  function chooseTitle(title: string) {
    if (shortcutOnly) {
      history.replaceState({shortcutQuery:shortQuery, shortcutScroll:window.scrollY}, "", location.href);
      const url = new URL(location.href);
      url.searchParams.delete("chart"); url.searchParams.delete("q");
      url.searchParams.set("song",title);
      history.pushState(null,"",url);
      setTab("search"); setZone(null); setSelectedTitle(title); setMissingSong(null);
      setShortQuery(""); setQuery(""); setReturnZone(false); setSongZone(null);
      changeRecent(title); window.scrollTo({top:0,behavior:"instant"});
      return;
    }
    const fromZone = tab === "zones" && zone !== null;
    // 존에서 연 곡만 돌아갈 존을 기록한다 — 아니면 같은 기록 칸에 남은 옛 존으로 잘못 돌아간다.
    // 10-16 «최근 찾기 버튼 눌러 이동했으면 뒤로 가기 눌렀음 로비로 · 존 목록이랑 동일하게» — 검색 쪽도 연 자리(로비 / 입력한 결과)를 기록한다.
    const typed = tab === "search" && !selectedTitle && query.trim() ? query : "";
    history.replaceState(fromZone ? { zone, scroll: window.scrollY, mark: zoneMark } : { origin: typed ? "results" : "lobby", query: typed, scroll: window.scrollY }, "", location.href);
    setMissingSong(null);
    setReturnZone(true);
    setSongZone(fromZone ? zone : null);
    setSelectedTitle(title);
    // 10-16 «검색으로 곡 눌러서 들어가면 검색 목록 사라지게 · 다음 검색 때 x 안 누르고 그냥 칸 누를 수 있게» — 검색칸을 비운다
    setQuery("");
    setTab("search");
    setZone(null);
    changeRecent(title);
    history.pushState({ songZone: fromZone ? zone : null, returnZone: true }, "", `?song=${encodeURIComponent(title)}`);
    // 10-16 «화면이 아래로 스크롤되네 … 맨 위로 스크롤 땡기는게 더 나아보이고» — 그린 뒤 맨 위로(아래 효과).
    scrollTopNext.current = true;
  }

  function clearSearch() {
    setMissingSong(null);
    setQuery("");
    setSelectedTitle(null);
    history.replaceState(null, "", location.pathname);
    searchRef.current?.focus({ preventScroll: true });
  }

  // [플레이 완료] 1탭 — 정본 spend() 로 하트를 차감(A 이상 회복 포함)하고 바로 «< 결과로» 화면으로 돌아간다.
  //   남은 하트가 0이 되면 같은 모드의 새 크레딧(노말 4/4 · 프리미엄 6/6)으로 자동 리셋한다.
  //   서버·로그인 없이 이 기기의 localStorage(pump-zone-credit · pump-zone-hearts)에만 남는다.
  function completePlay(title: string) {
    if (!contract) return;
    const kind = songKind(contract, title);
    const cost = COST_OF[kind];
    if (hearts < cost) return;
    const snapshot: PlaySnapshot = { scroll:window.scrollY, creditOpen:detailCreditOpen, title, mode: creditMode, hearts, phase: creditPhase, songZone, returnZone, state: history.state, url: location.href };
    const max = MODE_MAX[creditMode];
    const remaining = spend(hearts, kind);
    const reset = remaining <= 0;
    const next = reset ? max : remaining;
    const eject = ejectKind(songZone, remaining, returnZone);
    const inShortcut = Boolean(returnZone && songZone?.kind === "channel" && songZone.key === "숏컷");
    const ejectNote = reset ? ""
      : eject === "channel" ? " · 하트가 부족해 홈으로 돌아왔어요"
      : remaining === 1 && !inShortcut ? " · 하트가 1개 남아 숏컷 채널만 고를 수 있어요"
      : "";
    adoptLocalCredit();
    playUndo.current = snapshot;
    setHearts(next);
    setCreditPhase(reset ? "ready" : "locked");
    setPlayToast({
      text: reset ? `크레딧 완료! ♥${hearts} → 새 크레딧 ♥${next}/${max}` : `«${title}» 플레이 완료 · ♥${hearts} → ♥${next}${ejectNote}`,
      undo: true,
    });
    if (next === 1 || shortcutOnly) {
      // 이미 숏컷에 있다면 1번으로 돌아가지 않고 방금 고른 곡을 화면에 유지한다.
      if (inShortcut && next === 1) {
        const item = contract.navIndex.channel[title];
        if (item?.kind === "숏컷") shortAnchor.current = {position:String(item.pos),top:window.innerHeight * 0.57};
      }
      clearSongFromUrl();
      setQuery(""); setShortQuery(""); setOverlayQuery(null); setSelectedTitle(null);
      setSongZone(null); setReturnZone(false); setZone(null); setZoneMark(null); setTab("search");
      window.scrollTo({top:0,behavior:"instant"});
      return;
    }
    if (eject) {
      // 이용할 수 없게 된 풀송·리믹스 채널에서 홈으로 돌아간다.
      ejectPending.current = true;
      history.back();
      return;
    }
    if (returnZone) { history.back(); return; }
    setSelectedTitle(null);
    clearSongFromUrl();
  }

  function undoPlayDone() {
    const snapshot = playUndo.current;
    if (!snapshot) return;
    playUndo.current = null;
    creditOverride.current = false;
    setCreditMode(snapshot.mode);
    setHearts(snapshot.hearts);
    setCreditPhase(snapshot.phase);
    setMissingSong(null);
    setQuery("");
    setTab("search");
    setZone(null);
    setSongZone(snapshot.songZone);
    setReturnZone(snapshot.returnZone);
    setSelectedTitle(snapshot.title);
    if (snapshot.hearts === 1 || spend(snapshot.hearts, songKind(contract!, snapshot.title)) === 1)
      history.replaceState(snapshot.state, "", snapshot.url);
    else history.pushState(snapshot.state, "", snapshot.url);
    clearCreditLink();
    scrollTopNext.current = false;
    pendingSongScroll.current = snapshot.scroll;
    setDetailCreditOpen(snapshot.creditOpen);
    setPlayToast(null);
  }

  // 곡 상세를 유지하며 검색을 한 단계의 브라우저 기록으로 연다.
  function searchFromDetail(initial = "") {
    if (!selectedTitle || overlayQuery !== null) return;
    const state = { ...(history.state ?? {}), songZone, returnZone, songScroll: window.scrollY };
    history.replaceState(state, "", location.href);
    history.pushState({ ...state, detailSearch: true, detailQuery: initial }, "", location.href);
    // 사용자 클릭이 끝나기 전에 입력 요소를 마운트하고 포커스한다.
    flushSync(() => setOverlayQuery(initial));
    document.querySelector<HTMLInputElement>(".detail-search-sheet input")?.focus({ preventScroll: true });
  }

  function updateOverlayQuery(value: string) {
    setOverlayQuery(value);
    history.replaceState({ ...history.state, detailQuery: value }, "", location.href);
  }

  function closeDetailSearch() {
    if (history.state?.detailSearch) history.back();
    else setOverlayQuery(null);
  }

  function chooseFromOverlay(title: string) {
    if (title === selectedTitle) { closeDetailSearch(); return; }
    history.replaceState({ songZone: null, returnZone: true }, "", `?song=${encodeURIComponent(title)}`);
    setOverlayQuery(null);
    setSelectedTitle(title);
    setMissingSong(null);
    setSongZone(null);
    setReturnZone(true);
    changeRecent(title);
    scrollTopNext.current = true;
  }

  // 10-16 «S13 눌렀을 때 뒤로가기 해도 존으로 둘러보기가 안나오네» — 존을 여는 것도 기록 한 칸으로 쌓아 뒤로가기가 존 목록으로 온다.
  function openZone(next: ZoneSelection | null) {
    if (next) {
      if (next.kind === "channel" && !gameModeAvailable(next.key, filter)) return;
      history.replaceState({ tab: "zones" }, "", location.href);
      history.pushState({ zone: next, scroll: 0 }, "", location.href);
      pendingScroll.current = "first";
      setZoneMark(null);
      setTab("zones");
      setZone(next);
      return;
    }
    if ((history.state as { zone?: ZoneSelection } | null)?.zone) history.back();
    else setZone(null);
  }

  // 10-16 «버튼 눌리는거 불 안 들어오게 · 버튼 누르면 그 레벨대 곡 목록으로 · 시리즈존 누르면 시리즈 존 가고» —
  // 곡 화면의 위치 단추는 그 존 목록을 연다. 곡 화면은 기록에 남아 뒤로가기로 돌아온다.
  function openZoneFromSong(next: ZoneSelection, mark: ZoneMark | null = null) {
    if (next.kind === "channel" && !gameModeAvailable(next.key, filter)) return;
    history.replaceState({ ...(history.state ?? {}), songZone, returnZone, songScroll: window.scrollY }, "", location.href);
    history.pushState({ zone: next, scroll: 0, mark }, "", location.pathname);
    pendingScroll.current = mark ? "mark" : "first";
    setZoneMark(mark);
    setSelectedTitle(null);
    setQuery("");
    setTab("zones");
    setZone(next);
  }

  function goHome() {
    if (shortcutOnly) {
      setShortQuery(""); setQuery(""); setMissingSong(null); setSelectedTitle(null);
      setTab("search"); setZone(null); setOverlayQuery(null); clearSongFromUrl();
      window.scrollTo({top:0,behavior:"instant"});
      return;
    }
    setMissingSong(null);
    history.pushState(null, "", location.pathname);
    setQuery("");
    setSelectedTitle(null);
    setZone(null);
    setTab("search");
    scrollTopNext.current = true;
  }

  function changeTab(next: TabKey) {
    setTab(next);
    setMissingSong(null);
    setSelectedTitle(null);
    setZone(null);
    if (next !== "search") clearSongFromUrl();
    // 10-16 «검색 누르면 키보드 뜨는거 안뜨게» — 탭 전환은 입력칸에 초점을 주지 않는다(입력은 사용자가 칸을 누를 때만).
  }

  // 홈(로비) — 검색어·곡 상세·존 목록·최근 찾기가 아닌 첫 화면. 여기서만 제목·기준일을 보여 주고, 다른 화면은 상단에 ⌂ 홈 버튼을 둔다.
  const homeView = !selectedTitle && !query.trim() && tab !== "recent" && !(tab === "zones" && zone);

  if (error) return <FatalState message={error} />;
  if (!contract) return <LoadingState />;
  const playNotice = playToast && <div className="play-toast" role="status" aria-live="polite">
    <span>{playToast.text}</span>
    {playToast.undo && <button onClick={undoPlayDone}>되돌리기 ↶</button>}
  </div>;

  return (
    <div className={tab === "zones" && zone ? "app-shell zone-open" : "app-shell"}>
      <header className="topbar">
        {/* 10-16 «5key 생각하면 저거(로고) 눌러서 가는게 맞겠다» — 왼쪽 위 로고를 누르면 첫 화면 */}
        <div className="topbar-start">
          <button className="brand" onClick={goHome} aria-label={homeView ? "첫 화면으로" : "홈으로"}>
            <div className="brand-mark" aria-hidden="true"><span>↖</span><b>P</b><span>↗</span></div>
            {/* 홈에서만 앱 이름과 자료 기준일을(«데이터 연결됨» 은 연결만 말한다) — 다른 화면은 ⌂ 홈 버튼으로 바꾼다 */}
            {homeView && <div className="brand-text"><strong>펌프 존 위치 찾기</strong><small>{contract.game.contentThrough}{contract.dataDate ? ` · ${contract.dataDate.slice(2).replace(/-/g, ".")} 기준` : ""}</small></div>}
          </button>
          {!homeView && <button className="home-button" onClick={goHome} aria-label="홈으로"><Icon name="home" /><span>홈</span></button>}
        </div>
        <div className="top-actions">
          <div className={`sync-pill ${loadState === "cached" ? "cached" : ""}`}>
            <span></span>{loadState === "cached" ? "오프라인 저장본" : loadState === "partial" ? "보정 미확인" : "데이터 연결됨"}
          </div>
          {/* 10-16 «맨 아래 PHOENIX 2·계약·총 곡수 필요없잖아 / 익명 건의 관리는 맨 우측 상단 다크 모드 왼쪽에 약간 띄워서» */}
          <div className="top-links"><button onClick={() => setFeedbackOpen(true)}>익명 건의</button></div>
          <button className="icon-button" onClick={() => setLight((value) => !value)} aria-label={light ? "어두운 테마" : "밝은 테마"}>
            <Icon name={light ? "moon" : "sun"} />
          </button>
        </div>
      </header>

      {loadState === "cached" && <div className="offline-banner">새 자료를 열 수 없어 마지막 저장본을 표시합니다.</div>}
      {loadState === "partial" && <div className="offline-banner">보정 자료를 확인하지 못해 마지막으로 확인한 위치 자료를 표시합니다.</div>}
      {loadState === "unsaved" && <div className="offline-banner">최신 자료를 표시 중입니다. 이 기기에 저장하지 못했습니다.</div>}
      {Object.keys(contract.finder.pendingNoticePositions ?? {}).length > 0 && <div className="offline-banner" role="status">
        신곡 공지 {Object.keys(contract.finder.pendingNoticePositions ?? {}).length}곡 · 기체 순번 확인 중. 기존 위치와 전체 곡 수도 달라질 수 있어요.
      </div>}

      <main>
        {!detailOpen && <section className="hero">
                    <CreditControl mode={creditMode} hearts={hearts} filter={filter} phase={creditPhase} onModeChange={pickCreditMode} onHeartsChange={pickHearts} />
          {shortcutOnly ? <SearchBox ref={searchRef} query={shortQuery} setQuery={value => {
            setShortQuery(value); window.scrollTo({top:0,behavior:"instant"});
          }} clear={() => setShortQuery("")} /> :
          <SearchBox ref={searchRef} query={query} setQuery={updateQuery} clear={clearSearch} />}
          {playNotice}
        </section>}
        {detailOpen && playNotice}

        <section className={tab === "search" && query.trim() && !selectedTitle ? "content searching" : "content"} aria-live="polite">
          {shortcutOnly ? <ShortcutList contract={contract} mode={creditMode} aliases={inverseAliases}
            query={shortQuery} selected={selectedTitle ?? missingSong} onChoose={chooseTitle} onPlay={completePlay} /> : <>
          {missingSong && !selectedTitle && !goneMatches(contract, query).includes(missingSong) && <p className="gone-note" role="status">{(contract.navIndex.gone ?? []).includes(missingSong) ? `«${missingSong}» — PHOENIX 2 기체에서 빠진 곡입니다.` : `«${missingSong}» — 곡을 하나로 확인할 수 없습니다. 검색 결과에서 골라 주세요.`}</p>}
          {tab === "search" && selectedTitle && <SongDetail contract={contract} title={selectedTitle} filter={filter} mode={creditMode} hearts={hearts} phase={creditPhase} reason={unavailable(contract, selectedTitle, creditMode, hearts)} creditOpen={detailCreditOpen} onToggleCredit={() => setDetailCreditOpen((open) => !open)} onModeChange={pickCreditMode} onHeartsChange={pickHearts} onFullHearts={() => pickHearts(MODE_MAX[creditMode],true)} onPremium={() => {pickCreditMode("premium"); if(creditPhase === "locked")setDetailCreditOpen(true);}} onBack={() => { if (returnZone) { history.back(); return; } setSelectedTitle(null); clearSongFromUrl(); }} onSearch={() => searchFromDetail()} onOpenZone={openZoneFromSong} onPlayDone={completePlay} fromZone={songZone} />}
          {tab === "search" && !selectedTitle && query.trim() && <SearchResults query={query} results={results} contract={contract} filter={filter} mode={creditMode} hearts={hearts} onChoose={chooseTitle} />}
          {/* 10-16 «존목록 검색 둘 말고 하나로 합쳐 · 빠른 시작 다 빼고» · 2026-12-28 «최근 찾기»는 검색칸 바로 아래 한 줄로 옮기고 그 밑에 존 목록 */}
          {!selectedTitle && !query.trim() && (tab === "search" || (tab === "zones" && !zone)) && <>
            <SearchLanding onChoose={chooseTitle} recent={recent} onMore={() => changeTab("recent")} />
            <ZoneBrowser contract={contract} filter={filter} zone={null} setZone={openZone} onChoose={chooseTitle} />
          </>}
          {tab === "zones" && zone && <ZoneBrowser contract={contract} filter={filter} zone={zone} mark={zoneMark} setZone={openZone} onChoose={chooseTitle} />}
          {tab === "recent" && <RecentView recent={recent} onChoose={chooseTitle} onBack={goHome} onClear={() => changeRecent(null)} />}
          </>}
        </section>
      </main>
      {/* 10-16 «관리는 내가 필요한거니 유저가 잘 안보일 수 있게 맨 아래 하단으로» */}
      <footer className="admin-foot"><button onClick={() => setInfoOpen(true)}>정보</button><button onClick={openAdmin}>관리</button></footer>

      {detailOpen && overlayQuery !== null && <DetailSearchDialog query={overlayQuery} onQuery={updateOverlayQuery} onClose={closeDetailSearch}>
        {overlayQuery.trim() ? <SearchResults query={overlayQuery} results={results} contract={contract} filter={filter} mode={creditMode} hearts={hearts} onChoose={chooseFromOverlay} /> : <div className="detail-search-recents">{recent.slice(0, 6).map(title => <button key={title} onClick={() => chooseFromOverlay(title)}>{title}</button>)}</div>}
      </DetailSearchDialog>}
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
      {adminOpen && <FeedbackAdmin onClose={closeAdmin} />}
      {infoOpen && <InfoSheet contract={contract} onClose={() => setInfoOpen(false)} />}
    </div>
  );
}

function DetailSearchDialog({ query, onQuery, onClose, children }: { query: string; onQuery(value: string): void; onClose(): void; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) input.current?.focus({ preventScroll: true });
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="detail-search-sheet" aria-label="곡 검색" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2>곡 검색</h2><button className="icon-button" onClick={onClose} aria-label="검색 닫기"><Icon name="close" /></button></header>
    <SearchBox ref={input} query={query} setQuery={onQuery} clear={() => { onQuery(""); input.current?.focus({ preventScroll: true }); }} />
    <div className="detail-search-results">{children}</div>
  </dialog>;
}

const SearchBox = forwardRef<HTMLInputElement, { query: string; setQuery(value: string): void; clear(): void }>(function SearchBox({ query, setQuery, clear }, ref) {
  return <form className="search-box" role="search" onSubmit={(event) => { event.preventDefault(); (event.currentTarget.querySelector("input") as HTMLInputElement | null)?.blur(); }}>
    <Icon name="search" />
    <input ref={ref} type="search" name="song-search" inputMode="search" enterKeyHint="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="곡 이름을 입력하세요" aria-label="곡 이름 검색" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" />
    {query && <button type="button" onClick={clear} aria-label="검색어 지우기"><Icon name="close" /></button>}
  </form>;
});

// 두 값 중 하나를 고르는 단추(노말/프리미엄 · 싱글/더블).
//   11-14 주인 «근데 물결말고 더 이쁜거 있으면 그렇게 해» → 점검 세션 시안 «물방울 알약» → 주인 «그렇게 해».
//   두 칸이 나란히, 고른 칸 밑에 민트 알약이 깔리고 바꾸면 미끄러지며 살짝 눌렸다 펴진다. 어디를 눌러도 반대쪽으로 바뀐다(10-16 «버튼은 1개로만»).
function DropToggle({ labels, second, onToggle, onPick, ariaLabel, small }: { labels: [string, string]; second: boolean; onToggle(): void; onPick?(second: boolean): void; ariaLabel?: string; small?: boolean }) {
  const [moved, setMoved] = useState(false);   // 처음 그릴 때는 눌림 효과를 안 낸다
  return <button className={`drop${small ? " sm" : ""}${moved ? " go" : ""}`} data-on={second ? "1" : "0"} onClick={event => {
    setMoved(true);
    if (!onPick) { onToggle(); return; }
    // Pointer selection follows the tapped half; keyboard activation toggles.
    const rect = event.currentTarget.getBoundingClientRect();
    onPick(event.detail === 0 ? !second : event.clientX >= rect.left + rect.width / 2);
  }} aria-label={ariaLabel}>
    <i aria-hidden="true"></i><span>{labels[0]}</span><span>{labels[1]}</span>
  </button>;
}

function CreditControl({ mode, phase, hearts, filter, onModeChange, onHeartsChange }: { mode: CreditMode; phase: CreditPhase; hearts: number; filter: FilterKey; onModeChange(value: CreditMode): void; onHeartsChange(value: number, newCredit?: boolean): void }) {
  const max = MODE_MAX[mode];
  return <div className="credit-control" data-mode={mode} data-phase={phase}>
    {/* 10-16 «노말/프리미엄 하나로 버튼 합치고 토글형으로 한번 누르면 다른 한쪽만 불 들어오게» */}
    <div className="mode-control single" aria-label="크레딧 종류">
      {/* 10-16 «노말/프리미엄 둘 다 하되 누른쪽만 불 들어오게 · 버튼은 1개로만» — 한 버튼 안에 두 칸, 누르면 반대쪽에 불 */}
      <DropToggle labels={["노말", "프리미엄"]} second={mode === "premium"} onToggle={() => onModeChange(mode === "normal" ? "premium" : "normal")} onPick={second => onModeChange(second ? "premium" : "normal")} ariaLabel={`지금 ${mode === "normal" ? "노말" : "프리미엄"} — ${phase === "locked" ? "크레딧 진행 중 · 눌러 잠금 해제" : phase === "unlocked" ? "잠금 해제됨 · 다른 모드 선택 시 새 크레딧" : "새 크레딧 · 눌러서 바꾸기"}`} />
      {phase !== "ready" && <span className="credit-lock-state" aria-hidden="true">{phase === "locked" ? "🔒" : "🔓"}</span>}
    </div>
    <div className="heart-control">
      <span className="heart-title">남은 하트</span>
      <div className="heart-buttons" role="group" aria-label={`남은 하트 ${hearts}개`}>
        {/* 11-14 주인 «노말은 뒤에 하트 2개 없애는게 나을 것 같다 오히려 헷갈리게 만드는거같네» — 칸은 그 크레딧 최대만(노말 4 · 프리미엄 6). 10-16 «칸은 늘 6» 을 바꿈 */}
        {Array.from({ length: max }, (_, index) => index + 1).map((value) => <button key={value} className={`${value <= hearts ? "filled" : ""}${value > max ? " locked" : ""}`} onClick={() => onHeartsChange(Math.min(value, max))} aria-label={`하트 ${Math.min(value, max)}개로 설정`} aria-pressed={value === hearts}>♥</button>)}
      </div>
      {/* 10-16 «초기화는 말고 그냥 하트 수 누르는게 나을 듯» — 3/6 을 누르면 가득 채운다 */}
      <button className="heart-count" onClick={() => onHeartsChange(max,true)} aria-label="하트 가득 채우기" title="새 크레딧 시작">{hearts}/{max}</button>
    </div>
  </div>;
}

const RECENT_SHOWN = 5;   // 검색 바로 아래 한 줄에 보이는 최근 기록 수(넘치면 가로 스크롤)

function SearchLanding({ onChoose, recent, onMore }: { onChoose(title: string): void; recent: string[]; onMore(): void }) {
  // 2026-12-28 «최근 찾기» 검색창 바로 아래 한 줄 — 라벨 옆으로 칩이 가로로 흐르고, 더 있으면 «더보기» 로 전체 목록(10-16 «최근 찾기 … 검색 바로 밑에 … 더보기 같이 버튼 눌러서 이동»)
  // 기록이 없으면 아무것도 그리지 않는다(빈 줄 남김 없음).
  return <>
    {recent.length > 0 && <div className="recent-strip">
      <b className="recent-label">최근 찾기</b>
      <div className="recent-chips">{recent.slice(0, RECENT_SHOWN).map((title) => <button key={title} onClick={() => onChoose(title)}>{title}</button>)}</div>
      {recent.length > 0 && <button className="text-button recent-more" onClick={onMore}>더보기</button>}
    </div>}
  </>;
}

function SearchResults({ query, results, contract, filter, mode, hearts, onChoose }: { query: string; results: NavSearchHit[]; contract: PublicContract; filter: FilterKey; mode: CreditMode; hearts: number; onChoose(title: string): void }) {
  const gone = goneMatches(contract, query);
  return <>
    {gone.length > 0 && <p className="gone-note" role="status">{gone.slice(0, 3).map((title) => `«${title}»`).join(" · ")}{gone.length > 3 ? ` 외 ${gone.length - 3}곡` : ""} — PHOENIX 2 기체에서 빠진 곡입니다.</p>}
    {results.length === 0 ? <EmptyState title="가까운 곡을 찾지 못했습니다" copy="문장부호를 빼거나 제목의 앞부분만 입력해 보세요." /> :
      <div className="result-list tight">{results.map((result, index) => {
        const locations = locationsFor(contract, result.title, filter);
        const charts = chartLabels(contract.navIndex.chartsOf[result.title] ?? [], contract.navIndex.levelFold ?? {});
        return <button className="result-card" key={result.title} onClick={() => onChoose(result.title)}>
          <span className="result-index">{String(index + 1).padStart(2, "0")}</span>
          <span className="result-main"><strong>{result.title}</strong><small>{charts.join(" · ") || "전용 채널 곡"}</small></span>
          {/* 10-16 «우측에 숫자 말고 시리즈랑 곡 위치만 · 총 곡수 말고 · 길이가 안 되면 2줄도 돼» */}
          {/* 11-14 점검 — 지금 조건에서 못 고르는 곡은 «위치 확인» 대신 까닭(하트 N개부터 · 프리미엄 전용) */}
          {(() => {
            const primary = locations.find((item) => item.kind === "series") ?? locations.find((item) => item.kind === "category" && item.listKey === "RISE VOL.1");
            const riseMember = riseObservation(contract)?.titles.includes(result.title);
            const pending = contract.finder.pendingNoticePositions?.[result.title];
            const why = locations.length ? null : unavailable(contract, result.title, mode, hearts);
            const est = primary ? isEstimatedPosition(contract, primary.kind, result.title, primary.listKey) : false;
            return <span className="result-route series">{primary ? <><small>{primary.label}</small><b>{primary.position}</b>{est && <em className="est-badge">추정 위치</em>}</> : riseMember ? <small>RISE VOL.1 · 위치 확인 중</small> : pending ? <small>{pending.category} · 위치 확인 중</small> : why ? <small className="why">{unavailableShort(why)}</small> : <small>번호 보기</small>}</span>;
          })()}
          <span className="arrow">→</span>
        </button>;
      })}</div>}
  </>;
}

function SongDetail({ contract, title, filter, mode, phase, hearts, reason, creditOpen, onToggleCredit, onModeChange, onHeartsChange, onFullHearts, onPremium, onBack, onSearch, onOpenZone, onPlayDone, fromZone }: { contract: PublicContract; title: string; filter: FilterKey; mode: CreditMode; phase: CreditPhase; hearts: number; reason: Unavailable | null; creditOpen: boolean; onToggleCredit(): void; onModeChange(value: CreditMode): void; onHeartsChange(value: number,newCredit?:boolean): void; onFullHearts(): void; onPremium(): void; onBack(): void; onSearch(): void; onOpenZone(zone: ZoneSelection, mark: ZoneMark | null): void; onPlayDone(title: string): void; fromZone: ZoneSelection | null }) {
  const locations = locationsFor(contract, title, filter);
  const rise = riseObservation(contract);
  const riseMember = rise?.titles.includes(title);
  const riseLinkedOnly = rise?.linked.includes(title);
  const pendingNotice = contract.finder.pendingNoticePositions?.[title];
  const riseKnown = locations.some(item => item.kind === "category" && item.listKey === riseZone);
  const basis = fromZone ? locations.find((item) => item.kind === fromZone.kind && item.listKey === fromZone.key) : undefined;
  const neighbors = basis ? neighborTriplet(contract, basis, title, filter) : [];
  // 11-14 주인 «세로로 스크롤 길게 빼는 구조가 적절한건가? 한눈에 안 들어오는데» — 싱글·더블·코옵 존 목록은 2열 컴팩트 그리드("level").
  const routeGroups = [
    { label: "SERIES ZONE", items: locations.filter(item => item.kind === "series") },
    { label: "카테고리", items: locations.filter(item => (item.kind === "category" || item.kind === "channel") && item.sublabel !== "게임 모드" && item.sublabel !== "코옵") },
    { label: "모드", items: locations.filter(item => item.sublabel === "게임 모드") },
  ].filter(group => group.items.length > 0);

  const charts = contract.navIndex.chartsOf[title] ?? contract.finder.chartsOf?.[title] ?? [];
  const folds = contract.navIndex.levelFold ?? {};
  const chartMeta = contract.finder.chartMeta?.[title];
  const requested = new URLSearchParams(location.search).getAll("chart").map((s) => s.trim().toUpperCase());
  const knownChart = requested.length === 1 && charts.includes(requested[0]);
  const specialKind = songKind(contract, title);
  const specialLevel = (chart: string) => /^[SD]/.test(chart) && ["숏컷", "리믹스", "풀송"].includes(specialKind);
  const target = knownChart ? chartLocation(requested[0]) : undefined;
  const chartGroups = [
    { label: "싱글", mode: "S", charts: charts.filter(chart => chart.startsWith("S")) },
    { label: "더블", mode: "D", charts: charts.filter(chart => chart.startsWith("D")) },
    { label: "CO-OP", mode: "C", charts: charts.filter(chart => chart.startsWith("C")) },
  ];
  function chartLocation(chart: string) {
    return chart.startsWith("C")
      ? locations.find(item => item.sublabel === "코옵")
      : locations.find(item => item.kind === "level" && item.listKey === (folds[chart] ?? chart));
  }
  function openLocation(item: LocationItem) {
    onOpenZone({ kind: item.kind, key: item.listKey, label: item.label }, { title, position: item.position });
  }
  function chartTags(chart: string) {
    const meta = chartMeta?.[chart];
    const tags = meta?.tags ?? [];
    const twist = meta?.twistTags?.[0];
    const shape = twist && twist !== "틀기" ? [twist] : [];
    const generic = twist === "틀기" ? ["틀기"] : [];
    return [...new Set([...shape, ...tags, ...generic])];
  }
  function chartButtonLabel(chart: string, item: LocationItem) {
    const meta = chartMeta?.[chart];
    const tags = chartTags(chart);
    return [
      chart, meta?.const5key !== undefined ? "세부 난도 " + meta.const5key : "",
      item.kind === "level" ? (folds[chart] && folds[chart] !== chart ? folds[chart] + " 난이도존 " : "난이도존 ") + item.position + "/" + item.total : item.label + " " + item.position + "/" + item.total,
      isEstimatedPosition(contract, item.kind, title, item.listKey) ? "추정 위치" : "",
      tags.join(" · "), "목록에서 보기"
    ].filter(Boolean).join(" · ");
  }
  function chartContents(chart: string, item: LocationItem | undefined) {
    const meta = chartMeta?.[chart];
    const allTags = chartTags(chart);
    const est = item && isEstimatedPosition(contract, item.kind, title, item.listKey);
    const prior = chart.startsWith("C") ? null : previousLevelPosition(contract, folds[chart]??chart,title,filter);
    const updated = !chart.startsWith("C") && contract.finder.pendingLevelPositions?.[folds[chart]??chart];
    const currentFilter = filter === "p_nofull" || filter === "p_nofullremix" ? "all" : filter;
    const provisional = updated && updated.estimatedFilters?.includes(currentFilter);
    return <>
      <strong className="chart-level36">{chart}{folds[chart] && folds[chart] !== chart && <small className="chart-fold36">{folds[chart]} 존</small>}
        {meta?.const5key !== undefined && <small className="c5k" title="세부 난도">{meta.const5key}</small>}
      </strong>
      {item ? <span className="chart-pos36"><b>{provisional ? "≈" : updated ? "이전 " : ""}{item.position}</b>/{item.total}</span> : specialLevel(chart) ? <span className="chart-channel60">{channelName(specialKind)}</span> : <span className="chart-missing36">{chart.startsWith("C") ? "채널 위치 미집계" : contract.finder.pendingLevelPositions?.[folds[chart]??chart]?.additions.includes(title) ? "공식 추가 · 위치 미확인" : "위치 미확인"}</span>}
      {chart.startsWith("C") && <small className="coop-people">코옵 {coopPeopleOf(chart)}인</small>}
      {est && <small className="est-badge">{updated && !provisional ? "현재 위치 미확인" : "추정 위치"}</small>}
      {prior && provisional && <small className="previous-level58">이전{prior.estimated?" 추정":""} {prior.position}/{prior.total}</small>}
      {allTags.length > 0 && <div className="chart-tags36">{allTags.map(tag => <small key={tag} title={CHART_TAG_HINT}>{tag}</small>)}</div>}
    </>;
  }
  // An indexed location without a corresponding chart is still usable as a location, but is not a verified chart registration.
  const extras = locations.filter(item => (item.kind === "level" || item.sublabel === "코옵") &&
    !charts.some(chart => chartLocation(chart)?.id === item.id));
  const isSeriesEst = locations.some(item => (item.kind === "series" || item.kind === "category") && isEstimatedPosition(contract, item.kind, title, item.listKey));
  // [플레이 완료] — 곡 종류별 소모(COST_OF)와 정본 spend() 로 차감 뒤 하트를 먼저 보여 준다.
  //   A 이상(랭크 성공) 기준이며, 0이 되면 새 크레딧으로 리셋된다.
  const playKind = songKind(contract, title);
  const playCost = COST_OF[playKind];
  const playMax = MODE_MAX[mode];
  const playAfter = spend(hearts, playKind);
  const canPlay = locations.length > 0 && hearts >= playCost;
  const playHint = hearts < playCost
    ? `하트가 부족해요 · ♥${playCost} 필요`
    : pendingNotice?.premiumOnly && mode === "normal" ? "프리미엄 전용 공지 · 위치 확인 중"
    : locations.length === 0 && (riseMember || pendingNotice) ? "위치 미확인 · 완료 처리 보류"
    : locations.length === 0 ? "지금 조건에서는 고를 수 없어요"
    : playAfter <= 0 ? `♥${hearts} → 크레딧 완료 · A 이상 기준`
    : `♥${hearts} → ♥${playAfter} · A 이상 기준`;

  async function share() {
    const shared = new URLSearchParams({ song: title });
    if (knownChart) shared.set("chart", requested[0]);
    // 받는 기기의 설정과 상관없이 같은 번호가 나오도록 지금 크레딧 상태를 함께 싣는다.
    shared.set("mode", mode);
    shared.set("hearts", String(hearts));
    const url = location.origin + location.pathname + "?" + shared.toString();
    if (navigator.share) await navigator.share({ title: `${title} 위치`, url });
    else await navigator.clipboard.writeText(url);
  }

  return <article className="detail-view">
    {/* 10-16 «결과로 공유도 스크롤 내리면 위에 고정 · piu-644 이건 왜 띄우는거야» — 버튼·곡 이름 한 줄을 검색 묶음 밑에 고정, 곡 번호는 뺀다 */}
    {/* 10-16 «14 15 16 찾는 곡 줄 빼 · 위아래 여백 최대한 줄이고 · 결과로 밑에 위치 · 그 밑에 싱글 더블» */}
    <div className="detail-head">
      {/* 11-14 주인 «곡 상세 화면 상단 압축» — 상세에서는 큰 크레딧·검색창을 접고, 이 한 줄에서 바로 바꾼다 */}
      <div className="detail-bar">
        <button className="back-button" onClick={onBack}><Icon name="back" /> 결과로</button>
        <div className="detail-tools">
          <button className={`detail-credit-chip${creditOpen ? " open" : ""}`} onClick={onToggleCredit} aria-expanded={creditOpen} aria-label={`크레딧 설정 ${creditOpen ? "접기" : "열기"} — 지금 ${mode === "premium" ? "프리미엄" : "노말"}, 하트 ${hearts}/${MODE_MAX[mode]}, ${phase === "locked" ? "잠금" : phase === "unlocked" ? "잠금 해제" : "새 크레딧"}`}>
            <span>{mode === "premium" ? "프리미엄" : "노말"}{phase !== "ready" && <small aria-hidden="true"> {phase === "locked" ? "🔒" : "🔓"}</small>}</span><em>♥ {hearts}/{MODE_MAX[mode]}</em>
          </button>
          <button className="icon-button detail-search" onClick={onSearch} aria-label="검색으로"><Icon name="search" /></button>
          <button className="share-button" onClick={() => void share()}><Icon name="share" /> 공유</button>
        </div>
      </div>
      {creditOpen && <div className="detail-credit"><CreditControl mode={mode} phase={phase} hearts={hearts} filter={filter} onModeChange={onModeChange} onHeartsChange={onHeartsChange} /></div>}
      <h2>{title}{isSeriesEst && <span className="est-badge title-est">추정 위치</span>}</h2>
    </div>
    {!target && requested.length > 0 && <p className="gone-note">{knownChart ? requested[0] + (specialLevel(requested[0]) ? ` · ${channelName(specialKind)} · 난이도존 대상 아님.` : requested[0].startsWith("C") ? " · 현재 조건에서 코옵 채널 위치 미확인." : " · 현재 조건에서 난이도존 위치 미확인.") + " 아래 표시된 위치를 참고해 줘." : "요청한 채보를 확인할 수 없어. 곡 위치만 표시해."}</p>}
    {(knownChart || fromZone?.kind === "level") && <p className="neighbor-basis">
      {fromZone?.kind === "level" ? `${fromZone.label} 난이도존 선택` : `${requested[0]} 채보 선택`} · 아래는 이 곡의 전체 등록 채보
    </p>}
    {chartGroups.some(group => group.charts.length > 0) && <div className="chart-groups36 route-groups" aria-label="채보와 난이도존 위치">
      {chartGroups.filter(group => group.charts.length > 0).map(group => <div className="route-row level chart-group36" key={group.mode} role="group" aria-label={group.label}>
        {group.mode === "C" && <h3>{group.label}</h3>}
        <div className="route-options level-grid chart-grid36">
          {group.charts.map(chart => {
            const item = chartLocation(chart);
            const selected = knownChart && requested[0] === chart;
            const className = "chart-card36" + (selected && item ? " requested-zone" : "") + (selected ? " requested-chart36" : "");
            return item ? <button type="button" key={chart} className={className} data-mode={group.mode} data-chart={chart}
              onClick={() => openLocation(item)} aria-label={chartButtonLabel(chart, item)}>
                {chartContents(chart, item)}
              </button> : <div key={chart} className={className + " chart-unlocated36"} data-mode={group.mode} data-chart={chart}>
                {chartContents(chart, undefined)}
              </div>;
          })}
        </div>
      </div>)}
    </div>}
    {extras.length > 0 && <div className="route-groups"><div className="route-row level">
      <h3>위치만 확인된 채보</h3><div className="route-options level-grid">
        {extras.map(item => <button type="button" key={item.id} onClick={() => openLocation(item)}>
          <strong>{item.label}</strong><span><b>{item.position}</b>/{item.total}</span>
          {isEstimatedPosition(contract, item.kind, title, item.listKey) && <small className="est-badge">추정 위치</small>}
        </button>)}
      </div></div></div>}
    {pendingNotice && !riseMember && <p className="gone-note">{pendingNotice.category || "신곡"} · {pendingNotice.premiumOnly ? "프리미엄 전용 공지 · " : ""}기체 위치 확인 중입니다.</p>}
    {riseMember && !riseKnown && <div className="route-groups"><div className="route-row">
      <h3>카테고리</h3><div className="route-options"><button type="button" onClick={() => onOpenZone({ kind: "category", key: riseZone, label: riseZone }, null)}>
        <strong>{riseZone}{riseLinkedOnly ? " 전용" : ""}</strong><small>{riseLinkedOnly ? "Steam 연동 계정 · " : ""}위치 확인 중{rise?.total != null ? ` · 노말 4/4에서 전체 ${rise.total}곡` : ""}</small>
      </button></div></div></div>}
    {locations.length ? <>
      {/* 10-16 «14 15 16 을 빼라는거지 · 앞곡 뒷곡 나오는거 목록 빼라는건 아닌데 · 싱글 바로 위에» — 번호·«찾는 곡» 줄 없이 곡 이름만 */}
      {/* 10-16 «어떤거 기준으로 아포칼립스 앞이 추격인진 모르네 · 곡 이름 바로 밑 가운데에» — 앞뒤 곡의 기준 존·번호 */}
      {basis && neighbors.length > 0 && <p className="neighbor-basis">{basis.label} {basis.position}번 기준</p>}
      {neighbors.length > 0 && <div className="neighbor-strip compact">{neighbors.map((item) => <div key={`${item.position}:${item.title}`} className={item.current ? "current" : ""}><strong>{item.title}</strong></div>)}</div>}
      {routeGroups.length > 0 && <div className="route-groups">{routeGroups.map(group => <div className="route-row" key={group.label}>
        <h3>{group.label}</h3>
        <div className="route-options">{group.items.map(location => <button type="button" key={location.id} onClick={() => openLocation(location)}>
          <strong>{location.label.replace(" 채널", "")}</strong>
          <span><b>{location.position}</b>/{location.total}</span>
          {isEstimatedPosition(contract, location.kind, title, location.listKey) && <small className="est-badge">추정 위치</small>}
        </button>)}</div>
      </div>)}</div>}
    </> : riseMember || pendingNotice ? null : reason && "hearts" in reason ? <EmptyState
      title="이 하트에서는 이용 불가"
      copy={`하트가 ${reason.hearts}개 이상 남아 있으면 고를 수 있습니다.`}
      action={{ label: "하트 가득", onClick: onFullHearts }}
    /> : reason && "premium" in reason ? <EmptyState
      title="노말 이용 불가"
      copy="이 곡은 프리미엄 크레딧에서만 고를 수 있습니다."
      action={{ label: "프리미엄으로 보기", onClick: onPremium }}
    /> : <EmptyState
      title={filter === "normal" ? "노말 이용 불가" : "이 조건에서는 이용 불가"}
      copy="이 조건에서 고를 수 있는 자리가 없습니다."
    />}
    {/* 10-16 «위치 근거는 유저들한테 중요하지 않아 빼» */}
    <div className="play-done-bar">
      <button className="play-done-button" onClick={() => onPlayDone(title)} disabled={!canPlay}
        title={canPlay ? "A 이상(랭크 성공) 기준 — 소모한 하트의 절반(내림)을 회복해요. 아케이드는 남은 하트가 0이 되면 회복 없이 새 크레딧으로 시작해요." : undefined}
        aria-label={canPlay ? `플레이 완료 — A 이상 기준, 하트 ${hearts}개에서 ${playAfter <= 0 ? `새 크레딧 하트 ${playMax}/${playMax}` : `하트 ${playAfter}개`}` : undefined}>
        <span className="play-done-mark" aria-hidden="true">✓</span>
        <strong>플레이 완료</strong>
        <small>{playHint}</small>
      </button>
    </div>
  </article>;
}

function ShortcutList({contract,mode,aliases,query,selected,onChoose,onPlay}: {
  contract: PublicContract; mode: CreditMode; aliases: Record<string,string[]>; query: string;
  selected: string | null; onChoose(title:string):void; onPlay(title:string):void;
}) {
  const titles = contract.finder.channelSongs["숏컷"] ?? [];
  const text = query.trim();
  const hits = text ? new Set(window.NAV_SEARCH?.rankTitles(text,titles,t=>aliases[t]??[]).map(r=>r.title) ?? []) : null;
  const rows = titles.map((title,i) => {
    const item = contract.navIndex.channel[title];
    const known = item?.kind === "숏컷" && item.pos === i+1 && item.total === titles.length;
    const blocked = mode === "normal" && contract.finder.pendingNoticePositions?.[title]?.premiumOnly;
    const note = blocked ? "프리미엄 전용" : !known ? "위치 미확인" : "";
    return {title,position:known ? item.pos : null,note};
  });
  const current = !text && rows.find(r=>r.title===selected);
  const visible = hits ? rows.filter(r=>hits.has(r.title)) : rows;
  return <div className="zone-detail shortcut-only">
    <div className="zone-head"><div className="zone-title"><h2>SHORT CUT</h2>
      <span>{hits ? visible.length+" / " : ""}{titles.length}곡 · 하트 1개</span></div></div>
    {current ? <div className="shortcut-choice">
      <strong>{current.position ?? "?"} · {current.title}</strong>
      {current.note ? <p role="status">{current.note} · 선택할 수 없어요</p> :
        <button className="play-done-button" onClick={()=>onPlay(current.title)}>플레이 완료</button>}
    </div> : !text && selected && <p className="zone-note" role="status">이 곡은 현재 숏컷 목록에 없어요.</p>}
    {!titles.length ? <p className="zone-note" role="status">숏컷 목록을 확인할 수 없어요.</p> :
      !visible.length && <p className="zone-note" role="status">일치하는 숏컷이 없어요. 검색어를 지우면 전체 목록이 보여요.</p>}
    <div className="zone-song-list">{visible.map(row=>
      <button key={row.title} data-position={row.position??""} className={row.title===selected?"marked":undefined}
        aria-current={row.title===selected?"true":undefined} disabled={!!row.note} onClick={()=>onChoose(row.title)}>
        <b>{row.position??"?"}</b><span>{row.title}{row.note&&<small> · {row.note}</small>}</span>
      </button>)}</div>
  </div>;
}

function ZoneBrowser({ contract, filter, zone, mark = null, setZone, onChoose }: { contract: PublicContract; filter: FilterKey; zone: ZoneSelection | null; mark?: ZoneMark | null; setZone(value: ZoneSelection | null): void; onChoose(title: string): void }) {
  // 10-16 «싱글 더블 난이도존은 버튼 눌러서 둘중 어떤거 뜰지로 · S1 이런게 그대로 D1로 바뀌면 되니까» — 이 기기에 기억한다.
  const [side, setSide] = useState<"single" | "double">(() => {
    try { return localStorage.getItem("pump-zone-side") === "double" ? "double" : "single"; } catch { return "single"; }
  });
  function pickSide(next: "single" | "double") {
    setSide(next);
    try { localStorage.setItem("pump-zone-side", next); } catch { /* 저장 못 해도 화면은 바뀐다 */ }
  }
  // 10-16 «시리즈존 카테고리는 4열로 · 가로 넘치면 글자 가로 폭 맞춤» — 칸보다 긴 이름만 가로로 줄인다(높이는 그대로).
  useLayoutEffect(() => {
    function fit() {
      for (const label of document.querySelectorAll<HTMLElement>(".zone-grid.wide button:not(:disabled) strong")) {
        label.style.transform = "";
        const room = (label.parentElement?.clientWidth ?? 0) - 8;
        if (room > 0 && label.scrollWidth > room) label.style.transform = `scaleX(${room / label.scrollWidth})`;
      }
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  if (zone) {
    const rows = zoneRows(contract, zone, filter);
    const pendingLevel = zone.kind === "level" ? contract.finder.pendingLevelPositions?.[zone.key] : undefined;
    const rise = zone.kind === "category" && zone.key === riseZone ? riseObservation(contract) : undefined;
    const category = zone.kind === "category" ? categoryEntries(contract, zone.key, filter) : [];
    const categoryTotal = category.reduce((max, row) => Math.max(max, row.total), 0);
    const countLabel = pendingLevel ? `${rows.length}곡 · 현재 위치 추정 / 이전 번호 보전` : rise ? (rise.total === null ? `등록 ${rise.titles.length}곡 · 순서 미확인` : filter === "normal" ? `${rise.total}곡 · 번호 ${rows.length}개 확인` : `현재 조건 순서 미확인 · 노말 4/4 ${rise.total}곡`) : categoryTotal > rows.length ? `${rows.length}곳 확인 · 전체 ${categoryTotal}칸` : contract.finder.modeRows?.[zone.key] ? `${rows.length}칸` : `${rows.length}곡`;
    const pair = zone.pair && zone.pair.length > 1 ? zone.pair : null;
    return <div className="zone-detail"><div className="zone-head"><button className="back-button" onClick={() => setZone(null)}><Icon name="back" /> 존 목록</button>
      {/* 10-16 «124곡 · 프리미엄 전체 곡 이거 빼고 S20을 level 옆에 붙이고 level 을 존 목록 버튼 약간 옆으로» — 한 줄 머리 */}
      <div className="zone-title" title={`${countLabel} · ${FILTERS.find((item) => item.key === filter)?.label}`}>{/* 10-16 «LEVEL 빼고 S8만 · SERIES·CATEGORY 도 빼고» */}<h2>{zone.label}</h2></div>
      {/* 홈에서 S1~2 로 묶은 타일 — 위치 계산은 그대로 두고 상단의 작은 S1 / S2 전환 버튼으로 실제 채널을 본다 */}
      {pair && <div className="zone-pair" role="group" aria-label="S1 / S2 전환">{pair.map((key) => <button key={key} className={key === zone.key ? "active" : ""} aria-pressed={key === zone.key} onClick={() => { if (key !== zone.key) setZone({ ...zone, key }); }}>{levelLabel(key, contract.navIndex.levelFold ?? {})}</button>)}</div>}</div>
      {pendingLevel ? <div className="zone-song-list">
        <p className="zone-note">공식 추가 {pendingLevel.additions.length}채보 · 이전 순서를 보전하고 확인된 정렬 규칙으로 삽입한 추정 위치입니다. 이전 번호는 곡 상세에서 확인할 수 있어요.</p>
        {[0,1,2].flatMap(copy=>rows.map((row,i)=>{
          const marked=copy===1 && mark?.title===row.title && mark.position===row.position;
          const prior=previousLevelPosition(contract,zone.key,row.title,filter);
          const base=filter==="p_nofull"||filter==="p_nofullremix"?"all":filter;
          const projected=pendingLevel.estimatedFilters?.includes(base);
          return <button key={`${copy}:${row.title}`} className={marked?"marked":undefined} data-first={copy===1&&i===0?"":undefined} data-mark={marked?"":undefined} aria-current={marked?"true":undefined} onClick={()=>onChoose(row.title)}>
            <b>{projected?"≈":""}{row.position}</b><span>{row.title}</span><small className="row-meta">{pendingLevel.additions.includes(row.title)?"공식 추가 · ":""}{projected?"추정 위치":"이전 위치 · 현재 미확인"}{prior&&projected?` · 이전 ${prior.position}`:""}</small>
          </button>;
        }))}
        {pendingLevel.titles.filter(title=>!rows.some(row=>row.title===title) && (!pendingLevel.previousPositions?.[title] || pendingLevel.additions.includes(title))).map((title,i)=><button key={title} data-first={!rows.length&&i===0?"":undefined} onClick={()=>onChoose(title)}><b>?</b><span>{title}</span><small className="row-meta">{pendingLevel.additions.includes(title)?"공식 추가 · ":""}위치 미확인</small></button>)}
      </div> : rise ? <div className="zone-song-list">
        <p className="zone-note">{rise.total === null ? `등록 ${rise.titles.length}곡 · 현재 조건의 실제 순서와 전체 칸수 확인 중입니다.` : `노말 4/4에서 ${rise.total}곡 · 지금 조건에서 확인된 번호 ${rows.length}개. 나머지는 실제 순서 확인 중입니다.`}</p>
        {rows.map((row, i) => <button key={row.title} className={mark?.title === row.title ? "marked" : undefined}
          data-first={i === 0 ? "" : undefined} data-mark={mark?.title === row.title ? "" : undefined} onClick={() => onChoose(row.title)}>
          <b>{row.position}</b><span>{row.title}</span></button>)}
        {rise.titles.filter(title => !rows.some(row => row.title === title)).map((title, i) =>
          <button key={title} data-first={!rows.length && i === 0 ? "" : undefined} onClick={() => onChoose(title)}>
            <b>?</b><span>{title}</span><small className="row-meta">위치 미확인</small></button>)}
      </div> : contract.finder.modeRows?.[zone.key] ? <div className="zone-song-list">{rows.map((row) => <div className="zone-row-static" key={`${row.position}:${row.title}`}><b>{row.position}</b><span>{row.title}</span></div>)}<p className="zone-note">곡은 매칭된 상대와 함께 정해져서 목록이 없습니다.</p></div> :
      // 10-16 «무한 스크롤 하니까 오히려 불편하네 · 위아래로 1세트씩 · 1 바로 위에 xx 후 1까지» — 목록을 위·가운데·아래 세 벌만 깔고
      // 가운데 벌 첫 곡에서 시작한다. 위로 올리면 마지막 번호부터 거꾸로, 아래로 내리면 한 바퀴 더 나오고 끝난다.
      <div className="zone-song-list">{(() => {
        return [0, 1, 2].flatMap((copy) => rows.map((row, i) => {
          const marked = mark !== null && row.title === mark.title && row.position === mark.position;
          const est = isEstimatedPosition(contract, zone.kind, row.title, zone.key);
          return <button key={`${copy}:${row.position}:${row.title}`} className={marked ? "marked" : undefined} data-first={copy === 1 && i === 0 ? "" : undefined} data-mark={copy === 1 && marked ? "" : undefined} aria-current={marked ? "true" : undefined} onClick={() => onChoose(row.title)}><b>{row.position}</b><span>{row.title}</span>{est && <small className="row-meta"><em className="est-badge">추정 위치</em></small>}</button>;
        }));
      })()}</div>}
    </div>;
  }
  const single = contract.finder.subs["DIFFICULTY ZONE SINGLE"] ?? [];
  const double = contract.finder.subs["DIFFICULTY ZONE DOUBLE"] ?? [];
  const numericSort = (a: string, b: string) => Number(a.slice(1)) - Number(b.slice(1));
  // 홈 타일 6×4 — S1·S2 는 위치 계산을 합치지 않고 타일만 «S1~2» 로 묶는다(열면 상단 S1 / S2 전환 버튼으로 각 채널을 그대로 본다).
  const singleFold = contract.navIndex.levelFold ?? {};
  const singleSorted = single.slice().sort(numericSort);
  const singleItems: Array<{ key: string; label?: string; count: number; countLabel?: string }> = [];
  for (let i = 0; i < singleSorted.length; i += 1) {
    const key = singleSorted[i];
    if (key === "S1" && singleSorted[i + 1] === "S2") {
      const count = zoneRows(contract, { kind: "level", key: "S1", label: "S1" }, filter).length
        + zoneRows(contract, { kind: "level", key: "S2", label: "S2" }, filter).length;
      singleItems.push({ key: "S1~2", label: "S1~2", count });
      i += 1;
    } else {
      singleItems.push({ key, label: levelLabel(key, singleFold), count: zoneRows(contract, { kind: "level", key, label: levelLabel(key, singleFold) }, filter).length });
    }
  }
  const categoryItems: Array<{ key: string; label?: string; count: number; countLabel?: string; disabled?: boolean }> = contract.finder.tiles.flatMap<{ key: string; label?: string; count: number; countLabel?: string; disabled?: boolean }>((tile) => {
    if (["SERIES ZONE","DIFFICULTY ZONE SINGLE","DIFFICULTY ZONE DOUBLE"].includes(tile.name)) return [{key:`basis:${tile.name}`,label:tile.name,count:0,disabled:true}];
    if (tile.name === "CO-OP") {
      const coopRows = contract.finder.coopSongs ?? [];
      return coopRows.length ? [{ key: "CO-OP", label: "CO-OP", count: coopRows.length, countLabel: `${coopRows.length}곡` }] : [];
    }
    const categoryRows = contract.finder.catSongs[tile.name];
    const mirroredCategory = contract.finder.categoryMirrors?.[tile.name];
    if ((categoryRows || mirroredCategory) && baseFilter(filter) !== "onlyshort") {
      const entries = categoryEntries(contract, tile.name, filter);
      const rise = tile.name === riseZone ? riseObservation(contract) : undefined;
      if (rise) return [{ key: tile.name, count: rise.titles.length, countLabel: rise.total === null ? `등록 ${rise.titles.length}곡 · 위치 미확인` : filter === "normal" ? `${rise.total}곡 · ${entries.length}번호 확인` : `노말 4/4 ${rise.total}곡 · 현재 미확인` }];
      const total = entries.reduce((max, row) => Math.max(max, row.total), 0);
      return [{ key: tile.name, count: entries.length, countLabel: total > entries.length ? `${entries.length}/${total} 확인` : `${total}곡` }];
    }
    const modeKey = tile.name === "ONLINE MATCHING" ? "온라인 매칭" : "";
    const modeRows = modeKey ? contract.finder.modeRows?.[modeKey] : undefined;
    if (modeRows) return [{ key: modeKey, label: tile.name, count: modeRows.length, countLabel: `${modeRows.length}칸` }];
    const channelKey = tile.ch.replace(/ 채널$/, "");
    const channelRows = contract.finder.channelSongs[channelKey];
    if (channelRows && channelAvailable(channelKey, filter)) return [{ key: channelKey, label: tile.name, count: channelRows.length, countLabel: `${channelRows.length}곡` }];
    return [];
  });
  for (const [mode, list] of Object.entries(contract.finder.modeSongs ?? {})) {
    if (gameModeAvailable(mode, filter)) categoryItems.push({ key: mode, label: channelName(mode), count: list.length, countLabel: `${list.length}곡` });
  }
  const groups: Record<ZoneGroupKey, { title: string; color: string; items: Array<{ key: string; label?: string; count: number; countLabel?: string; disabled?: boolean }>; choose(key: string): void }> = {
    single: { title: "싱글 난이도존", color: "mint", items: singleItems, choose: (key) => key === "S1~2"
      ? setZone({ kind: "level", key: "S1", label: "S1~2", pair: ["S1", "S2"] })
      : setZone({ kind: "level", key, label: levelLabel(key, contract.navIndex.levelFold ?? {}) }) },
    double: { title: "더블 난이도존", color: "coral", items: double.sort(numericSort).map((key) => ({ key, count: zoneRows(contract, { kind: "level", key, label: key }, filter).length, label: levelLabel(key, contract.navIndex.levelFold ?? {}) })), choose: (key) => setZone({ kind: "level", key, label: levelLabel(key, contract.navIndex.levelFold ?? {}) }) },
    series: { title: "SERIES ZONE", color: "gold", items: contract.finder.seriesOrder.map((key) => ({ key, count: zoneRows(contract, { kind: "series", key, label: key }, filter).length })), choose: (key) => setZone({ kind: "series", key, label: key }) },
    category: { title: "카테고리", color: "blue", items: categoryItems, choose: (key) => setZone((contract.finder.catSongs[key] || contract.finder.categoryMirrors?.[key]) ? { kind: "category", key, label: key } : { kind: "channel", key, label: channelName(key) }) },
  };
  const shown: ZoneGroupKey[] = [side, "series", "category"];   // 10-16 사용자 «위의 버튼 3개 없애고 그냥 하나로» — 탭 없이 한 화면에 차례로
  // 10-16 «싱글/더블로 여기도 토글형으로» — 버튼 하나, 누르면 다른 쪽
  const sideToggle = <div className="side-toggle"><DropToggle small labels={["SINGLE", "DOUBLE"]} second={side === "double"} onToggle={() => pickSide(side === "single" ? "double" : "single")} ariaLabel={`지금 ${side === "single" ? "싱글" : "더블"} — 눌러서 바꾸기`} /></div>;
  return <>
    {shown.map((key) => <ZoneGroup key={key} title={key === side ? "DIFFICULTY ZONE" : groups[key].title} color={groups[key].color} items={groups[key].items} choose={groups[key].choose} wide={key === "series" || key === "category"} hideCount inlineOver={key === side && side === "single"} extra={key === side ? sideToggle : undefined} />)}
  </>;
}

function neighborTriplet(contract: PublicContract, location: LocationItem, title: string, filter: FilterKey) {
  const rows = listFor(contract, location, filter);
  const index = rows.findIndex((row) => row.title === title && row.position === location.position);
  if (index < 0 || rows.length < 2) {
    const current = rows.find((row) => row.title === title);
    return current ? [{ ...current, current: true, side: "" }] : [];
  }
  if (location.listKey === riseZone && riseObservation(contract)) {
    return rows.filter(row => Math.abs(row.position - location.position) <= 1).map(row => ({
      ...row, current: row.position === location.position,
      side: row.position < location.position ? "앞 곡" : row.position > location.position ? "뒤 곡" : "찾는 곡"
    }));
  }
  const previous = rows[(index - 1 + rows.length) % rows.length];
  const current = rows[index];
  const next = rows[(index + 1) % rows.length];
  return [{ ...previous, current: false, side: "앞 곡" }, { ...current, current: true, side: "찾는 곡" }, { ...next, current: false, side: "뒤 곡" }];
}

function zoneRows(contract: PublicContract, zone: ZoneSelection, filter: FilterKey) {
  const fake: LocationItem = { id: "", kind: zone.kind, label: zone.label, sublabel: "", position: 0, total: 0, listKey: zone.key };
  return listFor(contract, fake, filter);
}

function ZoneGroup({ title, color, items, choose, wide, hideCount, extra, inlineOver }: { title: string; color: string; items: Array<{ key: string; count: number; countLabel?: string; label?: string; disabled?: boolean }>; choose(key: string): void; wide?: boolean; hideCount?: boolean; extra?: React.ReactNode; inlineOver?: boolean }) {
  return <section className="zone-group" data-tone={color}><div className="zone-group-title"><span className={color}></span><h3>{title}</h3>{extra}{!hideCount && <small>{items.length}개</small>}</div>
    <div className={wide ? "zone-grid wide" : "zone-grid names"}>{items.map((item) => <button key={item.key} className={!wide && (item.label ?? item.key).length > 4 ? (inlineOver ? "long-inline" : "span2") : undefined} disabled={item.disabled} aria-label={item.disabled ? `${item.label} · 기준 표시` : undefined} title={item.disabled ? "기준 표시 · 위에서 선택" : undefined} onClick={() => choose(item.key)}><strong>{item.label ?? item.key}</strong>{!hideCount && <span>{item.countLabel ?? `${item.count}곡`}</span>}</button>)}</div>
  </section>;
}

// 11-14 주인 «최근 찾기 누르면 뒤로 돌아가는 버튼이 없네 … 기록 지우기 왼쪽에 돌아가는거 두는게 동선상 낫지 않나» — 머리 딱지도 한글로.
function RecentView({ recent, onChoose, onClear, onBack }: { recent: string[]; onChoose(title: string): void; onClear(): void; onBack(): void }) {
  return <><div className="section-heading"><div><span>이 기기에만 저장</span><h2>최근 찾은 곡</h2></div><div className="heading-actions"><button className="back-button" onClick={onBack}>← 돌아가기</button>{recent.length > 0 && <button className="text-button" onClick={onClear}>기록 지우기</button>}</div></div>
    {recent.length ? <div className="result-list tight">{recent.map((title, index) => <button className="result-card" key={title} onClick={() => onChoose(title)}><span className="result-index">{String(index + 1).padStart(2, "0")}</span><span className="result-main"><strong>{title}</strong></span></button>)}</div> : <EmptyState title="아직 찾은 곡이 없습니다" copy="검색한 곡을 열면 이 기기에만 최근 기록이 남습니다." />}
  </>;
}

function EmptyState({ title, copy, action }: { title: string; copy: string; action?: { label: string; onClick(): void } }) {
  return <div className="empty-state"><div>↗</div><h3>{title}</h3><p>{copy}</p>{action && <button className="empty-action" onClick={action.onClick}>{action.label}</button>}</div>;
}

function LoadingState() {
  return <div className="state-screen"><div className="brand-mark"><span>↖</span><b>P</b><span>↗</span></div><div className="loader"></div><p>위치 데이터를 맞추고 있습니다…</p></div>;
}

function FatalState({ message }: { message: string }) {
  return <div className="state-screen error"><div className="brand-mark"><span>↖</span><b>!</b><span>↗</span></div><h1>데이터를 열지 못했습니다</h1><p>{message}</p><button onClick={() => location.reload()}>다시 불러오기</button></div>;
}


// 공개 앱에 꼭 필요한 자료 정보 — 하단 «관리» 옆 작은 «정보» 링크로 연다.
//   데이터 출처·기준일·정확도(추정)·기기 저장만·저작권을 조용히 안내한다(«?» 도움말·걸음 안내는 뺐다).
function InfoSheet({ contract, onClose }: { contract: PublicContract; onClose(): void }) {
  useEffect(() => {
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const date = contract.dataDate ? contract.dataDate.replace(/-/g, ".") : "";
  return <div className="info-backdrop" onClick={onClose}>
    <div className="info-sheet" role="dialog" aria-modal="true" aria-label="자료 정보" onClick={(event) => event.stopPropagation()}>
      <h2>자료 정보</h2>
      <dl>
        <dt>기준일</dt><dd>{contract.game.contentThrough}{date ? ` · ${date} 기준` : ""}</dd>
        <dt>데이터 출처</dt><dd>{contract.game.contentThrough} 오락실 설치본의 존별 곡 순서 — 방송 영상 프레임 판독과 오락실 직접 확인으로 정리했습니다.</dd>
        <dt>정확도</dt><dd>일부 위치는 확인한 두 지점 사이를 순서 규칙으로 메운 추정입니다. 화면에 «추정 위치» 배지가 붙습니다.</dd>
        <dt>저장</dt><dd>하트·크레딧·최근 찾기·테마는 이 기기에만 저장됩니다. 서버·로그인·계정이 없습니다.</dd>
        <dt>저작권</dt><dd>곡 제목·작곡가 등 게임 콘텐츠의 저작권은 원 저작권자(안다미로)에게 있습니다.</dd>
      </dl>
      <div className="info-actions"><button className="primary" onClick={onClose} autoFocus>닫기</button></div>
    </div>
  </div>;
}
