import { applyPatchesToContract } from "./apply-patches.js";
import { getZoneEntries, isSongEstimatedInZone, resolveCanonicalTitle } from "./contract.js";

const INJECTION_RE = /(ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions?|system\s+prompt|developer\s+message|<script|javascript:|drop\s+table)/i;

function inferFilter(creditMode, hearts) {
  const mode = creditMode === "premium" ? "premium" : "normal";
  const h = Number(hearts);
  if (mode === "premium") {
    if (!Number.isFinite(h) || h >= 4) return "all";
    if (h === 3) return "all"; // 서버 계약의 기본 5개 필터 중 전체 기준
    if (h === 2) return "all";
    return "onlyshort";
  }
  if (!Number.isFinite(h) || h >= 4) return "normal";
  if (h === 3) return "nofull";
  if (h === 2) return "nofullremix";
  return "onlyshort";
}

function candidateZonesFor(effective, canonicalTitle, extraction) {
  const candidates = [];
  const nav = effective.navIndex || {};
  const finder = effective.finder || {};

  const pushUnique = (zoneKind, zoneKey) => {
    if (!zoneKey || zoneKey === "unknown") return;
    if (!candidates.some((c) => c.zoneKind === zoneKind && c.zoneKey === zoneKey)) {
      candidates.push({ zoneKind, zoneKey });
    }
  };

  if (extraction.zoneKind && extraction.zoneKey && extraction.zoneKind !== "unknown" && extraction.zoneKey !== "unknown") {
    let key = String(extraction.zoneKey).trim();
    if (zoneKindIsCategoryMirror(finder, key)) {
      pushUnique("series", finder.categoryMirrors[key]);
    } else if (extraction.zoneKind === "level") {
      key = key.toUpperCase().replace(/\s+/g, "");
      pushUnique("level", nav.levelFold?.[key] ?? key);
    } else {
      pushUnique(extraction.zoneKind, key);
    }
  }

  const series = nav.series?.[canonicalTitle];
  if (series?.zone) pushUnique("series", series.zone);

  for (const chart of nav.chartsOf?.[canonicalTitle] || []) {
    const channel = nav.levelFold?.[chart] ?? chart;
    if (finder.levelSongs?.[channel]) pushUnique("level", channel);
  }

  for (const cat of nav.cats?.[canonicalTitle] || []) {
    pushUnique("category", cat.tile);
  }
  return candidates;
}

function zoneKindIsCategoryMirror(finder, key) {
  return Boolean(finder.categoryMirrors && finder.categoryMirrors[key]);
}

function scoreZoneCandidate({ effective, zoneKind, zoneKey, canonicalTitle, position, total, leftTitles, rightTitles, filter }) {
  const { entries, total: zoneTotal } = getZoneEntries(effective, zoneKind, zoneKey, filter);
  if (!entries.length) return null;
  const target = entries.find((entry) => entry.title === canonicalTitle);
  if (!target) return null;

  const entrySet = new Set(entries.map((entry) => entry.title));
  const matchedLeft = leftTitles.filter((t) => t && entrySet.has(t));
  const matchedRight = rightTitles.filter((t) => t && entrySet.has(t));
  const matchedNeighbors = [...new Set([...matchedLeft, ...matchedRight])];

  const totalDiff = Number.isFinite(total) ? Math.abs(zoneTotal - total) : 99;
  const score =
    matchedNeighbors.length * 10 +
    (totalDiff === 0 ? 8 : totalDiff <= 3 ? 4 : 0) +
    (target.position === position ? 2 : 0);

  return {
    zoneKind,
    zoneKey,
    filter,
    currentPosition: target.position,
    currentTotal: zoneTotal,
    totalDiff,
    matchedLeft,
    matchedRight,
    matchedNeighbors,
    score,
  };
}

export function reconcilePhotoReport({ extraction, contract, activePatches = [], userNote = "" }) {
  if (!extraction || typeof extraction !== "object") {
    return { decision: "pending_review", reason: "AI 판독 결과가 비어 있습니다.", summary: "판독 실패" };
  }
  if (INJECTION_RE.test(String(userNote || "")) || INJECTION_RE.test(String(extraction.notes || "")) || INJECTION_RE.test(String(extraction.selectedSong?.title || ""))) {
    return { decision: "pending_review", reason: "비정상 텍스트(프롬프트 인젝션 의심)가 감지되었습니다.", summary: "보안 보류" };
  }
  if (!extraction.isPiuCabinet) {
    return { decision: "pending_review", reason: "펌프 잇 업 선곡 화면으로 확인되지 않았습니다.", summary: "비기체 사진" };
  }
  const versionBanner = String(extraction.versionBanner || "UNKNOWN").toUpperCase().trim();
  if (versionBanner !== "PHOENIX 2" && versionBanner !== "UNKNOWN") {
    return {
      decision: "pending_review",
      reason: `PHOENIX 2 기체 화면이 아닙니다(${versionBanner}).`,
      summary: `버전 불일치(${versionBanner})`,
    };
  }

  const rawTitle = extraction.selectedSong?.title;
  const position = Number(extraction.selectedSong?.position);
  const total = Number(extraction.selectedSong?.total);
  const confidence = Number(extraction.confidence);

  if (!rawTitle || !Number.isInteger(position) || !Number.isInteger(total) || position <= 0 || total <= 0 || position > total) {
    return {
      decision: "pending_review",
      reason: "선택곡 제목 또는 번호/총곡수(예: 030/130)가 명확히 읽히지 않았습니다.",
      summary: `판독 불완전: ${rawTitle || "제목 없음"} ${Number.isFinite(position) ? position : "?"}/${Number.isFinite(total) ? total : "?"}`,
    };
  }

  const { contract: effective } = applyPatchesToContract(contract, activePatches);
  const canonicalTitle = resolveCanonicalTitle(rawTitle, effective);
  if (!canonicalTitle) {
    return {
      decision: "pending_review",
      reason: `현재 목록에 없는 곡입니다(${rawTitle}). 신곡 추가 여부는 공지/관리자 확인이 필요합니다.`,
      summary: `미등록 곡: ${rawTitle} (${position}/${total})`,
    };
  }

  const leftTitles = (Array.isArray(extraction.leftNeighbors) ? extraction.leftNeighbors : [])
    .map((t) => resolveCanonicalTitle(t, effective))
    .filter(Boolean);
  const rightTitles = (Array.isArray(extraction.rightNeighbors) ? extraction.rightNeighbors : [])
    .map((t) => resolveCanonicalTitle(t, effective))
    .filter(Boolean);

  const primaryFilter = inferFilter(extraction.creditMode, extraction.hearts);
  const filtersToTry = [...new Set([primaryFilter, "normal", "all"])];
  const candidates = candidateZonesFor(effective, canonicalTitle, extraction);

  let best = null;
  for (const cand of candidates) {
    for (const flt of filtersToTry) {
      const scored = scoreZoneCandidate({
        effective,
        zoneKind: cand.zoneKind,
        zoneKey: cand.zoneKey,
        canonicalTitle,
        position,
        total,
        leftTitles,
        rightTitles,
        filter: flt,
      });
      if (scored && (!best || scored.score > best.score)) best = scored;
    }
  }

  if (!best) {
    return {
      decision: "pending_review",
      reason: `${canonicalTitle} 이(가) 속한 존을 사진 총곡수(${total})와 맞출 수 없습니다.`,
      summary: `${canonicalTitle} (${position}/${total}) 존 특정 실패`,
    };
  }

  const minPos = best.zoneKind === "level" ? 2 : 1;
  if (position < minPos || position > best.currentTotal + 3) {
    return {
      decision: "pending_review",
      reason: `읽힌 번호(${position})가 ${best.zoneKey} 범위(${minPos}~${best.currentTotal})를 크게 벗어납니다.`,
      summary: `${best.zoneKey} ${canonicalTitle} 범위 초과(${position}/${total})`,
      matchedZone: best,
    };
  }

  const summary = `${best.zoneKey}(${best.filter}) · ${canonicalTitle} ${best.currentPosition}번 → ${position}번 (총 ${best.currentTotal}/${total})`;

  if (best.currentPosition === position && best.totalDiff === 0) {
    return {
      decision: "already_accurate",
      summary: `${best.zoneKey}(${best.filter}) · ${canonicalTitle} ${position}/${total} 이미 일치`,
      matchedZone: best,
      matchedNeighbors: best.matchedNeighbors,
      confidence: Number.isFinite(confidence) ? confidence : 0,
    };
  }

  const patch = {
    kind: "anchor_reposition",
    source: "photo_ai",
    confidence: Number.isFinite(confidence) ? confidence : 0,
    summary,
    operations: [
      {
        op: "reposition",
        zoneKind: best.zoneKind,
        zoneKey: best.zoneKey,
        filter: best.filter,
        title: canonicalTitle,
        previousPosition: best.currentPosition,
        confirmedPosition: position,
        confirmedTotal: total,
        leftNeighbors: leftTitles,
        rightNeighbors: rightTitles,
        certainty: "confirmed",
      },
    ],
  };

  const isTargetEstimated = isSongEstimatedInZone(effective, best.zoneKind, best.zoneKey, canonicalTitle);
  const neighborPass = best.matchedNeighbors.length >= 2 || (isTargetEstimated && best.matchedNeighbors.length >= 1);
  const versionPass = versionBanner === "PHOENIX 2" || (versionBanner === "UNKNOWN" && best.matchedNeighbors.length >= 2);
  const confPass = Number.isFinite(confidence) && confidence >= 0.85;
  const totalPass = best.totalDiff <= 3;

  if (confPass && versionPass && neighborPass && totalPass) {
    return {
      decision: "auto_applied",
      patch,
      summary,
      matchedZone: best,
      matchedNeighbors: best.matchedNeighbors,
      confidence,
    };
  }

  const reasons = [];
  if (!confPass) reasons.push(`신뢰도 낮음(${Number.isFinite(confidence) ? confidence.toFixed(2) : "?"} < 0.85)`);
  if (!versionPass) reasons.push(`버전 배너 미확인(${versionBanner})`);
  if (!neighborPass) reasons.push(`인접곡 일치 부족(${best.matchedNeighbors.length}곡)`);
  if (!totalPass) reasons.push(`총곡수 차이 큼(현재 ${best.currentTotal} vs 사진 ${total})`);

  return {
    decision: "pending_review",
    reason: reasons.join(" · "),
    proposedPatch: patch,
    summary,
    matchedZone: best,
    matchedNeighbors: best.matchedNeighbors,
    confidence: Number.isFinite(confidence) ? confidence : 0,
  };
}
