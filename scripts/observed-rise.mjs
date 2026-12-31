import { readFileSync } from "node:fs";

// This reviewed fixture records independent cabinet observations and public song IDs.
// Replace it only when new independent observations justify a new baseline.
export const observedRise = JSON.parse(readFileSync(new URL("./rise-observed29.json", import.meta.url), "utf8"));

export function assertObservedRise(contract, observed = observedRise) {
  const { rows, zone } = observed;
  if (observed.schemaVersion !== 1 || zone !== "RISE VOL.1" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(observed.observedAt ?? "") || !Array.isArray(rows) || rows.length !== 29 ||
      !rows.every((row, i) => row && row.position === i + 1 && typeof row.id === "string" && row.id.length &&
        typeof row.title === "string" && row.title.length) ||
      new Set(rows.map(row => row.id)).size !== rows.length || new Set(rows.map(row => row.title)).size !== rows.length) {
    throw new Error("RISE 실측 기준 자료 형식 또는 고유성 불일치");
  }

  const actual = contract.finder?.catSongs?.[zone];
  if (!Array.isArray(actual) || actual.length !== rows.length) {
    throw new Error(`RISE 실측 전체 ${rows.length}곡 구성 불일치`);
  }
  const songs = new Map((contract.songs ?? []).map(song => [song.title, song.id]));
  for (const { position, title, id } of rows) {
    if (actual[position - 1] !== title) {
      throw new Error(`RISE 실측 순번 ${position} 불일치: ${title} / ${actual[position - 1]}`);
    }
    if (songs.get(title) !== id) throw new Error(`RISE 실측 곡 ID 불일치: ${title}`);
    const locations = (contract.navIndex?.cats?.[title] ?? []).filter(row => row.tile === zone);
    if (locations.length !== 1 || locations[0].pos !== position || locations[0].total !== rows.length || locations[0].src !== "실측") {
      throw new Error(`RISE 실측 위치·분모·근거 불일치: ${title} · ${position}/${rows.length}`);
    }
  }
  const expectedTitles = new Set(rows.map(row => row.title));
  for (const [title, locations] of Object.entries(contract.navIndex?.cats ?? {})) {
    if (!expectedTitles.has(title) && locations.some(row => row.tile === zone)) {
      throw new Error(`RISE 실측 기준에 없는 위치: ${title}`);
    }
  }
}
