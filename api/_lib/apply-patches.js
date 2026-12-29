const FILTER_KEYS = ["all", "normal", "nofull", "nofullremix", "onlyshort"];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function uniquePush(arr, value) {
  if (!arr.includes(value)) arr.push(value);
}

function removeItem(arr, value) {
  if (!Array.isArray(arr)) return;
  const idx = arr.indexOf(value);
  if (idx >= 0) arr.splice(idx, 1);
}

function ensureEstimated(contract) {
  if (!contract.finder.estimated) {
    contract.finder.estimated = { series: [], levels: {}, categories: {} };
  }
  if (!Array.isArray(contract.finder.estimated.series)) contract.finder.estimated.series = [];
  if (!contract.finder.estimated.levels || typeof contract.finder.estimated.levels !== "object") {
    contract.finder.estimated.levels = {};
  }
  if (!contract.finder.estimated.categories || typeof contract.finder.estimated.categories !== "object") {
    contract.finder.estimated.categories = {};
  }
  return contract.finder.estimated;
}

function renumberSeriesList(list, totalsOut) {
  const counters = { all: 0, normal: 0, nofull: 0, nofullremix: 0, onlyshort: 0 };
  for (const entry of list) {
    const f = entry.f || {};
    const hadAll = f.all !== undefined;
    const hadNormal = f.normal !== undefined;
    const hadNofull = f.nofull !== undefined;
    const hadNofullRemix = f.nofullremix !== undefined;
    const hadOnlyShort = f.onlyshort !== undefined;
    if (hadAll) { counters.all += 1; f.all = counters.all; } else { delete f.all; }
    if (hadNormal) { counters.normal += 1; f.normal = counters.normal; } else { delete f.normal; }
    if (hadNofull) { counters.nofull += 1; f.nofull = counters.nofull; } else { delete f.nofull; }
    if (hadNofullRemix) { counters.nofullremix += 1; f.nofullremix = counters.nofullremix; } else { delete f.nofullremix; }
    if (hadOnlyShort) { counters.onlyshort += 1; f.onlyshort = counters.onlyshort; } else { delete f.onlyshort; }
    entry.f = f;
  }
  for (const key of FILTER_KEYS) {
    if (counters[key] > 0) totalsOut[key] = counters[key];
    else delete totalsOut[key];
  }
}

function renumberLevelList(list, totalsOut) {
  // 난이도존 1번은 RANDOM 슬롯이므로 첫 곡이 2번부터 시작한다.
  const counters = { all: 1, normal: 1, nofull: 1, nofullremix: 1, onlyshort: 1 };
  const seen = { all: false, normal: false, nofull: false, nofullremix: false, onlyshort: false };
  for (const entry of list) {
    const f = entry.f || {};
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

function applyAddSong(contract, op, fromNotice) {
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

  const existingSong = contract.songs.find((song) => song.title === title);
  if (!existingSong) {
    contract.songs.push({ id: `live:${op.id || title}`, title });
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

  // 시리즈존 추가 (이미 있으면 중복 추가하지 않음)
  if (!nav.series[title]) {
    if (!Array.isArray(finder.seriesSongs[seriesZone])) finder.seriesSongs[seriesZone] = [];
    const list = finder.seriesSongs[seriesZone];
    const totals = finder.seriesTotals[seriesZone] || {};
    const f = { all: (totals.all || list.length) + 1 };
    if (!premiumOnly) {
      f.normal = (totals.normal || list.filter((e) => e.f?.normal !== undefined).length) + 1;
      f.nofull = (totals.nofull || list.filter((e) => e.f?.nofull !== undefined).length) + 1;
      f.nofullremix = (totals.nofullremix || list.filter((e) => e.f?.nofullremix !== undefined).length) + 1;
    }
    list.push({ t: title, f });
    renumberSeriesList(list, totals);
    finder.seriesTotals[seriesZone] = totals;
    nav.seriesTotals[seriesZone] = { ...totals };
    nav.series[title] = { zone: seriesZone, pos: { ...f } };
    if (!isConfirmed) uniquePush(est.series, title);
  }

  // 카테고리 추가
  if (category && !(finder.categoryMirrors && finder.categoryMirrors[category])) {
    if (!Array.isArray(nav.cats[title])) nav.cats[title] = [];
    const hasCat = nav.cats[title].some((row) => row.tile === category);
    if (!hasCat) {
      const catList = Array.isArray(finder.catSongs[category]) ? finder.catSongs[category] : [];
      if (!catList.includes(title)) catList.push(title);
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
        if (!Array.isArray(est.categories[category])) est.categories[category] = [];
        uniquePush(est.categories[category], title);
      }
    }
  }

  // 채보·난이도존 추가
  if (charts.length) {
    const existingCharts = Array.isArray(nav.chartsOf[title]) ? nav.chartsOf[title] : [];
    for (const chart of charts) {
      uniquePush(existingCharts, chart);
      const isCoop = /^co-?op/i.test(chart);
      if (isCoop) {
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
      if (alreadyIndexed) continue;
      const totals = finder.levelTotals[channel] || {};
      const f = { all: (totals.all || 1) + 1 };
      if (!premiumOnly) {
        f.normal = (totals.normal || 1) + 1;
        f.nofull = (totals.nofull || 1) + 1;
        f.nofullremix = (totals.nofullremix || 1) + 1;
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

function reorderListByAnchor(list, { title, filter, confirmedPosition, leftNeighbors = [], rightNeighbors = [], isLevel = false }) {
  const targetIdx = list.findIndex((entry) => entry.t === title);
  if (targetIdx < 0) return false;
  const entry = list[targetIdx];
  const minPos = isLevel ? 2 : 1;
  const useFilter = filter && entry.f?.[filter] !== undefined ? filter : "all";
  const eligible = list.filter((item) => item.f?.[useFilter] !== undefined);
  const maxPos = minPos + eligible.length - 1;
  const desiredPos = Math.min(Math.max(Number(confirmedPosition) || minPos, minPos), maxPos);
  const desiredFilteredRank = desiredPos - minPos; // 0-based index within eligible items

  // 먼저 target을 빼고, target이 들어갈 eligible 슬롯 앞의 원소 뒤에 삽입한다.
  const without = list.filter((item) => item.t !== title);
  const withoutEligible = without.filter((item) => item.f?.[useFilter] !== undefined);
  let insertAt = without.length;
  if (desiredFilteredRank <= 0) {
    insertAt = withoutEligible.length ? without.indexOf(withoutEligible[0]) : 0;
  } else if (desiredFilteredRank < withoutEligible.length) {
    insertAt = without.indexOf(withoutEligible[desiredFilteredRank]);
  }
  without.splice(Math.max(0, insertAt), 0, entry);

  // 인접곡 힌트가 있고 해당 곡이 현재 list 안에 있으면, 추정 곡들만 자연스럽게 보정할 수 있도록 인접 순서를 한 번 확인
  // (확정된 target의 필터 순번이 바뀌지 않는 범위에서만 적용)
  void leftNeighbors;
  void rightNeighbors;

  list.splice(0, list.length, ...without);
  return true;
}

function applyReposition(contract, op) {
  const title = String(op.title || "").trim();
  const zoneKind = op.zoneKind;
  const zoneKey = op.zoneKey;
  if (!title || !zoneKind || !zoneKey) return false;
  const est = ensureEstimated(contract);
  const nav = contract.navIndex;
  const finder = contract.finder;

  if (zoneKind === "series") {
    const list = finder.seriesSongs?.[zoneKey];
    if (!Array.isArray(list)) return false;
    const moved = reorderListByAnchor(list, {
      title,
      filter: op.filter || "all",
      confirmedPosition: op.confirmedPosition,
      leftNeighbors: op.leftNeighbors,
      rightNeighbors: op.rightNeighbors,
      isLevel: false,
    });
    if (!moved) return false;
    const totals = finder.seriesTotals[zoneKey] || {};
    renumberSeriesList(list, totals);
    finder.seriesTotals[zoneKey] = totals;
    nav.seriesTotals[zoneKey] = { ...totals };
    for (const entry of list) {
      if (nav.series[entry.t]?.zone === zoneKey) {
        nav.series[entry.t].pos = { ...entry.f };
      }
    }
    removeItem(est.series, title);
    return true;
  }

  if (zoneKind === "level") {
    const channel = nav.levelFold?.[zoneKey] ?? zoneKey;
    const list = finder.levelSongs?.[channel];
    if (!Array.isArray(list)) return false;
    const moved = reorderListByAnchor(list, {
      title,
      filter: op.filter || "all",
      confirmedPosition: op.confirmedPosition,
      leftNeighbors: op.leftNeighbors,
      rightNeighbors: op.rightNeighbors,
      isLevel: true,
    });
    if (!moved) return false;
    const totals = finder.levelTotals[channel] || {};
    renumberLevelList(list, totals);
    finder.levelTotals[channel] = totals;
    nav.levelTotals[channel] = { ...totals };
    for (const entry of list) {
      nav.levels[`${entry.t}|${channel}`] = { ...entry.f };
    }
    if (Array.isArray(est.levels[title])) {
      removeItem(est.levels[title], channel);
      removeItem(est.levels[title], zoneKey);
      if (!est.levels[title].length) delete est.levels[title];
    }
    return true;
  }

  if (zoneKind === "category") {
    const mirror = finder.categoryMirrors?.[zoneKey];
    if (mirror) {
      return applyReposition(contract, { ...op, zoneKind: "series", zoneKey: mirror });
    }
    const items = [];
    for (const [songTitle, cats] of Object.entries(nav.cats || {})) {
      for (const row of cats) {
        if (row.tile === zoneKey) items.push({ title: songTitle, row });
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
    finder.catSongs[zoneKey] = items.map((item) => item.title);
    if (Array.isArray(est.categories[zoneKey])) {
      removeItem(est.categories[zoneKey], title);
      if (!est.categories[zoneKey].length) delete est.categories[zoneKey];
    }
    return true;
  }

  return false;
}

export function applyPatchesToContract(rawContract, patches = []) {
  const active = (Array.isArray(patches) ? patches : [])
    .filter((patch) => patch && patch.status === "active" && Array.isArray(patch.operations) && patch.operations.length > 0)
    .slice()
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

  if (!active.length) return { contract: rawContract, appliedCount: 0 };

  const contract = clone(rawContract);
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
