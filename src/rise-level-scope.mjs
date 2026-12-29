// 1.03.0: these four Steam-linked arcade songs are in RISE VOL.1 only.
// The older generator used all-only fallback positions to place them in ordinary level zones.
export const riseLinkedTitles = ["무제", "타임 원더러", "화이트메어", "이글 스트라이크"];

export function removeRiseLevelFallbacks(contract) {
  const { finder, navIndex } = contract;
  // If a later contract supplies actual ordinary category/series/normal evidence, do not
  // reinterpret that distinct registration from the old fallback rule.
  const titles = new Set(riseLinkedTitles.filter(title =>
    !navIndex.series[title] &&
    !(navIndex.cats[title] ?? []).some(row => row.tile !== "RISE VOL.1") &&
    Object.entries(navIndex.levels).filter(([key]) => key.startsWith(title + "|"))
      .every(([,positions]) => Object.keys(positions).every(key => key === "all"))
  ));
  const changes = [];
  for (const [level, entries] of Object.entries(finder.levelSongs)) {
    const removed = entries.filter(entry => titles.has(entry.t) &&
      Object.keys(entry.f).length === 1 && Number.isInteger(entry.f.all));
    if (!removed.length) continue;
    const total = finder.levelTotals[level]?.all;
    const rows = new Map(entries.map(entry => [entry.t, entry]));
    if (!Number.isInteger(total) || navIndex.levelTotals[level]?.all !== total ||
        entries.length !== total - 1 || entries.some((entry, i) => entry.f.all !== i + 2) ||
        rows.size !== entries.length) {
      throw new Error("Cannot correct incomplete ordinary level order: " + level);
    }
    // Preserve every folded alias and validate that the public lookup agrees with the list.
    const lookup = Object.entries(navIndex.levels).filter(([key]) => {
      const chart = key.slice(key.lastIndexOf("|") + 1);
      return (navIndex.levelFold?.[chart] ?? chart) === level;
    });
    if (entries.some(entry => navIndex.levels[entry.t + "|" + level]?.all !== entry.f.all) ||
        lookup.some(([key, positions]) => rows.get(key.slice(0, key.lastIndexOf("|")))?.f.all !== positions.all)) {
      throw new Error("Ordinary level lookup mismatch: " + level);
    }
    changes.push({ level, entries, total, removed, lookup });
  }

  let removedCount = 0;
  for (const { level, entries, total, removed, lookup } of changes) {
    const removedTitles = new Set(removed.map(entry => entry.t));
    const kept = entries.filter(entry => !removedTitles.has(entry.t));
    const byTitle = new Map();
    kept.forEach((entry, i) => { entry.f.all = i + 2; byTitle.set(entry.t, entry.f.all); });
    finder.levelSongs[level] = kept;
    finder.levelTotals[level].all = total - removed.length;
    navIndex.levelTotals[level].all = total - removed.length;
    for (const [key, positions] of lookup) {
      const title = key.slice(0, key.lastIndexOf("|"));
      if (removedTitles.has(title)) delete navIndex.levels[key];
      else positions.all = byTitle.get(title);
    }
    for (const title of removedTitles) {
      const estimated = finder.estimated?.levels?.[title];
      if (!estimated) continue;
      finder.estimated.levels[title] = estimated.filter(chart => (navIndex.levelFold?.[chart] ?? chart) !== level);
      if (!finder.estimated.levels[title].length) delete finder.estimated.levels[title];
    }
    removedCount += removed.length;
  }
  return { levels: changes.length, removed: removedCount };
}
