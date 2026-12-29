import type { LiveOverridePatch, LivePatchOperation, PositionSet, PublicContract } from "./types";

const FILTER_KEYS = ["all", "normal", "nofull", "nofullremix", "onlyshort"] as const;

function uniquePush(arr: string[], value: string): void {
  if (!arr.includes(value)) arr.push(value);
}

function removeItem(arr: string[] | undefined, value: string): void {
  if (!Array.isArray(arr)) return;
  const idx = arr.indexOf(value);
  if (idx >= 0) arr.splice(idx, 1);
}

function ensureEstimated(contract: PublicContract) {
  if (!contract.finder.estimated) {
    contract.finder.estimated = { series: [], levels: {}, categories: {} };
  }
  if (!Array.isArray(contract.finder.estimated.series)) contract.finder.estimated.series = [];
  if (!contract.finder.estimated.levels) contract.finder.estimated.levels = {};
  if (!contract.finder.estimated.categories) contract.finder.estimated.categories = {};
  return contract.finder.estimated;
}

function renumberSeriesList(list: Array<{ t: string; f: PositionSet }>, totalsOut: PositionSet): void {
  const counters: Record<(typeof FILTER_KEYS)[number], number> = { all: 0, normal: 0, nofull: 0, nofullremix: 0, onlyshort: 0 };
  for (const entry of list) {
    const f = entry.f ?? {};
    for (const key of FILTER_KEYS) {
      if (f[key] !== undefined) {
        counters[key] += 1;
        f[key] = counters[key];
      } else {
        delete f[key];
      }
    }
    entry.f = f;
  }
  for (const key of FILTER_KEYS) {
    if (counters[key] > 0) totalsOut[key] = counters[key];
    else delete totalsOut[key];
  }
}

function renumberLevelList(list: Array<{ t: string; f: PositionSet }>, totalsOut: PositionSet): void {
  const counters: Record<(typeof FILTER_KEYS)[number], number> = { all: 1, normal: 1, nofull: 1, nofullremix: 1, onlyshort: 1 };
  const seen: Record<(typeof FILTER_KEYS)[number], boolean> = { all: false, normal: false, nofull: false, nofullremix: false, onlyshort: false };
  for (const entry of list) {
    const f = entry.f ?? {};
    for (const key of FILTER_KEYS) {
      if (f[key] !== undefined) {
        counters[key] += 1;
        f[key] = counters[key];
        seen[key] = true;
      } else {
        delete f[key];
      }
    }
    entry.f = f;
  }
  for (const key of FILTER_KEYS) {
    if (seen[key]) totalsOut[key] = counters[key];
    else delete totalsOut[key];
  }
}

function applyAddSong(contract: PublicContract, op: Extract<LivePatchOperation, { op: "add_song" }>, fromNotice: boolean): boolean {
  const title = String(op.title || "").trim();
  if (!title) return false;
  const est = ensureEstimated(contract);
  const nav = contract.navIndex;
  const finder = contract.finder;
  const alreadyIndexed = Boolean(nav.series[title]);
  const seriesZone = op.seriesZone || "PHOENIX 2";
  const premiumOnly = Boolean(op.premiumOnly);
  const isConfirmed = op.certainty === "confirmed";
  const charts = Array.isArray(op.charts) ? op.charts.filter((c) => typeof c === "string" && c.trim()) : [];
  const category = op.category ? String(op.category).trim() : "";

  if (!contract.songs.some((song) => song.title === title)) {
    contract.songs.push({ id: `live:${title}`, title });
  }

  // The notice confirms catalog membership, not a cabinet sort position.
  // A base contract that has absorbed the song already supplies its located charts.
  const steamLink = Boolean(op.steamLink) || /^R[!I]SE VOL\.1$/i.test(category);
  if (fromNotice || steamLink) {
    const normalizedCategory = steamLink ? "RISE VOL.1" : category;
    const hasCategory = !normalizedCategory || nav.cats[title]?.some(row => row.tile === normalizedCategory);
    const absorbed = steamLink ? Boolean(hasCategory) : alreadyIndexed && Boolean(hasCategory);
    if (!absorbed) {
      finder.pendingNoticePositions ??= {};
      finder.pendingNoticePositions[title] = { category: normalizedCategory, premiumOnly, steamLink };
    }
    const combined = [...new Set([...(nav.chartsOf[title] ?? []), ...charts])];
    nav.chartsOf[title] = combined;
    if (finder.chartsOf) finder.chartsOf[title] = [...combined];
    return true;
  }

  if (!nav.series[title]) {
    if (!Array.isArray(finder.seriesSongs[seriesZone])) finder.seriesSongs[seriesZone] = [];
    const list = finder.seriesSongs[seriesZone];
    const totals = finder.seriesTotals[seriesZone] ?? {};
    const f: PositionSet = { all: (totals.all ?? list.length) + 1 };
    if (!premiumOnly) {
      f.normal = (totals.normal ?? list.filter((e) => e.f?.normal !== undefined).length) + 1;
      f.nofull = (totals.nofull ?? list.filter((e) => e.f?.nofull !== undefined).length) + 1;
      f.nofullremix = (totals.nofullremix ?? list.filter((e) => e.f?.nofullremix !== undefined).length) + 1;
    }
    list.push({ t: title, f });
    renumberSeriesList(list, totals);
    finder.seriesTotals[seriesZone] = totals;
    nav.seriesTotals[seriesZone] = { ...totals };
    nav.series[title] = { zone: seriesZone, pos: { ...f } };
    if (!isConfirmed) uniquePush(est.series, title);
  }

  if (category && !finder.categoryMirrors?.[category]) {
    if (!Array.isArray(nav.cats[title])) nav.cats[title] = [];
    if (!nav.cats[title].some((row) => row.tile === category)) {
      const catList = Array.isArray(finder.catSongs[category]) ? finder.catSongs[category] : [];
      uniquePush(catList, title);
      finder.catSongs[category] = catList;
      let maxPos = 0;
      for (const rows of Object.values(nav.cats)) {
        for (const row of rows) {
          if (row.tile === category && row.pos > maxPos) maxPos = row.pos;
        }
      }
      const nextPos = maxPos + 1;
      nav.cats[title].push({ tile: category, pos: nextPos, total: nextPos, src: isConfirmed ? "사진확정" : "공지추정" });
      for (const rows of Object.values(nav.cats)) {
        for (const row of rows) {
          if (row.tile === category) row.total = nextPos;
        }
      }
      if (!isConfirmed) {
        if (!Array.isArray(est.categories![category])) est.categories![category] = [];
        uniquePush(est.categories![category], title);
      }
    }
  }

  if (charts.length) {
    const existingCharts = Array.isArray(nav.chartsOf[title]) ? nav.chartsOf[title] : [];
    for (const chart of charts) {
      uniquePush(existingCharts, chart);
      if (/^co-?op/i.test(chart)) {
        if (!alreadyIndexed && Array.isArray(finder.coopSongs) && !finder.coopSongs.some((c) => c.t === title)) {
          const nMatch = chart.match(/x(\d)/i);
          finder.coopSongs.push({ t: title, n: nMatch ? Number(nMatch[1]) : 2 });
        }
        continue;
      }
      const channel = nav.levelFold?.[chart] ?? chart;
      if (!Array.isArray(finder.levelSongs[channel])) continue;
      const list = finder.levelSongs[channel];
      if (list.some((e) => e.t === title)) continue;
      // An older announcement may identify a chart that current base data has not located.
      // Retain the chart name, but never append a speculative position to an indexed song.
      if (alreadyIndexed) continue;
      const totals = finder.levelTotals[channel] ?? {};
      const f: PositionSet = { all: (totals.all ?? 1) + 1 };
      if (!premiumOnly) {
        f.normal = (totals.normal ?? 1) + 1;
        f.nofull = (totals.nofull ?? 1) + 1;
        f.nofullremix = (totals.nofullremix ?? 1) + 1;
      }
      list.push({ t: title, f });
      renumberLevelList(list, totals);
      finder.levelTotals[channel] = totals;
      nav.levelTotals[channel] = { ...totals };
      nav.levels[`${title}|${channel}`] = { ...f };
      if (chart !== channel) nav.levels[`${title}|${chart}`] = { ...f };
      if (!isConfirmed) {
        if (!Array.isArray(est.levels[title])) est.levels[title] = [];
        uniquePush(est.levels[title], channel);
      }
    }
    nav.chartsOf[title] = existingCharts;
    if (finder.chartsOf) finder.chartsOf[title] = [...existingCharts];
  }

  return true;
}

function reorderListByAnchor(
  list: Array<{ t: string; f: PositionSet }>,
  title: string,
  filter: (typeof FILTER_KEYS)[number],
  confirmedPosition: number,
  isLevel: boolean,
): boolean {
  const targetIdx = list.findIndex((entry) => entry.t === title);
  if (targetIdx < 0) return false;
  const entry = list[targetIdx];
  const minPos = isLevel ? 2 : 1;
  const useFilter = entry.f?.[filter] !== undefined ? filter : "all";
  const eligible = list.filter((item) => item.f?.[useFilter] !== undefined);
  const maxPos = minPos + eligible.length - 1;
  const desiredPos = Math.min(Math.max(Number(confirmedPosition) || minPos, minPos), maxPos);
  const desiredRank = desiredPos - minPos;

  const without = list.filter((item) => item.t !== title);
  const withoutEligible = without.filter((item) => item.f?.[useFilter] !== undefined);
  let insertAt = without.length;
  if (desiredRank <= 0) {
    insertAt = withoutEligible.length ? without.indexOf(withoutEligible[0]) : 0;
  } else if (desiredRank < withoutEligible.length) {
    insertAt = without.indexOf(withoutEligible[desiredRank]);
  }
  without.splice(Math.max(0, insertAt), 0, entry);
  list.splice(0, list.length, ...without);
  return true;
}

function applyReposition(contract: PublicContract, op: Extract<LivePatchOperation, { op: "reposition" }>): boolean {
  const title = String(op.title || "").trim();
  if (!title || !op.zoneKind || !op.zoneKey) return false;
  const est = ensureEstimated(contract);
  const nav = contract.navIndex;
  const finder = contract.finder;

  if (op.zoneKind === "series") {
    const list = finder.seriesSongs[op.zoneKey];
    if (!Array.isArray(list)) return false;
    if (!reorderListByAnchor(list, title, op.filter || "all", op.confirmedPosition, false)) return false;
    const totals = finder.seriesTotals[op.zoneKey] ?? {};
    renumberSeriesList(list, totals);
    finder.seriesTotals[op.zoneKey] = totals;
    nav.seriesTotals[op.zoneKey] = { ...totals };
    for (const entry of list) {
      if (nav.series[entry.t]?.zone === op.zoneKey) nav.series[entry.t].pos = { ...entry.f };
    }
    removeItem(est.series, title);
    return true;
  }

  if (op.zoneKind === "level") {
    const channel = nav.levelFold?.[op.zoneKey] ?? op.zoneKey;
    const list = finder.levelSongs[channel];
    if (!Array.isArray(list)) return false;
    if (!reorderListByAnchor(list, title, op.filter || "all", op.confirmedPosition, true)) return false;
    const totals = finder.levelTotals[channel] ?? {};
    renumberLevelList(list, totals);
    finder.levelTotals[channel] = totals;
    nav.levelTotals[channel] = { ...totals };
    for (const entry of list) {
      nav.levels[`${entry.t}|${channel}`] = { ...entry.f };
    }
    if (Array.isArray(est.levels[title])) {
      removeItem(est.levels[title], channel);
      removeItem(est.levels[title], op.zoneKey);
      if (!est.levels[title].length) delete est.levels[title];
    }
    return true;
  }

  if (op.zoneKind === "category") {
    const mirror = finder.categoryMirrors?.[op.zoneKey];
    if (mirror) {
      return applyReposition(contract, { ...op, zoneKind: "series", zoneKey: mirror });
    }
    const items: Array<{ title: string; row: { tile: string; pos: number; total: number; src?: string } }> = [];
    for (const [songTitle, cats] of Object.entries(nav.cats)) {
      for (const row of cats) {
        if (row.tile === op.zoneKey) items.push({ title: songTitle, row });
      }
    }
    items.sort((a, b) => a.row.pos - b.row.pos);
    const idx = items.findIndex((item) => item.title === title);
    if (idx < 0) return false;
    const [target] = items.splice(idx, 1);
    const desired = Math.min(Math.max(Number(op.confirmedPosition) || 1, 1), items.length + 1);
    items.splice(desired - 1, 0, target);
    const total = items.length;
    items.forEach((item, i) => {
      item.row.pos = i + 1;
      item.row.total = total;
      if (item.title === title) item.row.src = "사진확정";
    });
    finder.catSongs[op.zoneKey] = items.map((item) => item.title);
    if (Array.isArray(est.categories?.[op.zoneKey])) {
      removeItem(est.categories![op.zoneKey], title);
      if (!est.categories![op.zoneKey].length) delete est.categories![op.zoneKey];
    }
    return true;
  }

  return false;
}

export function applyLiveOverrides(
  rawContract: PublicContract,
  patches: LiveOverridePatch[],
): { contract: PublicContract; appliedCount: number } {
  const active = (Array.isArray(patches) ? patches : [])
    .filter((patch) => patch && patch.status === "active" && Array.isArray(patch.operations) && patch.operations.length > 0)
    .slice()
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

  if (!active.length) return { contract: rawContract, appliedCount: 0 };

  const contract = JSON.parse(JSON.stringify(rawContract)) as PublicContract;
  let appliedCount = 0;
  for (const patch of active) {
    let touched = false;
    for (const op of patch.operations) {
      if (op.op === "add_song") {
        if (applyAddSong(contract, op, patch.source === "notice_cron")) touched = true;
      } else if (op.op === "reposition") {
        if (applyReposition(contract, op)) touched = true;
      }
    }
    if (touched) appliedCount += 1;
  }
  return { contract, appliedCount };
}

export async function resizeImageForUpload(file: File, maxDim = 1600, quality = 0.82): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("이미지 파일만 첨부할 수 있습니다.");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("사진을 불러오지 못했습니다."));
      el.src = objectUrl;
    });
    const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * ratio));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("브라우저에서 사진 처리를 지원하지 않습니다.");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
