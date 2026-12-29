import type { FilterKey, PublicContract } from "./types";
import { riseLinkedTitles } from "./rise-level-scope.mjs";

// 2026-12-28 cabinet photo: four adjacent normal-credit positions. Bind the
// observation to the RISE-specific source, not the whole contract (unrelated
// chart metadata and other zone updates legitimately change its hash).
export const riseZone = "RISE VOL.1";
const observedMembers = [
  "시니컬", "라이즈 업 (feat. Miori Celesta)", "에르시타이트", "왕의 무덤",
  "취낙원무", "불행의 여신", "풀 미 업 (Feat. Monya)", "앤티크 세레나데",
  "위 러브 유어 스텝", "럭키 스타", "체스 앤드 체이스", "패스트리 믹스",
  "버닝 슈퍼노바 feat. neur6sia", "갤럭틱 메트로놈", "언더 더 크리스마스 스타즈",
  "러브 위치", "드롭 프론티어", "트랜스미션", "스카이바운드", "실라프즈",
  "리인카네이트 인 “A”", "더 디컨스트럭션", "갤럭틱 터미너스",
  "더 라스트 스탠드", "모리건",
];
const observedGrade = "추정(RISE VOL.1 순서 · 기체 미실측)";
const confirmed = [
  { title: "왕의 무덤", position: 4, total: 29 },
  { title: "취낙원무", position: 5, total: 29 },
  { title: "불행의 여신", position: 6, total: 29 },
  { title: "풀 미 업 (Feat. Monya)", position: 7, total: 29 },
];

function hasCompleteObservedRise(contract: PublicContract, previous: string[]) {
  if (!previous.length) return false;
  return previous.every((title, index) => {
    const rows = (contract.navIndex.cats[title] ?? []).filter(row => row.tile === riseZone);
    return rows.length === 1 &&
      rows[0].pos === index + 1 &&
      rows[0].total === previous.length &&
      rows[0].src === "실측";
  });
}

function computeObservation(contract: PublicContract) {
  const previous = contract.finder.catSongs[riseZone];
  if (!previous) return undefined;
  // Once the contract carries a complete cabinet-observed RISE VOL.1 order
  // (every member 1..N marked "실측"), drop the legacy 4-song partial overlay.
  if (hasCompleteObservedRise(contract, previous)) return undefined;
  const linked = riseLinkedTitles.filter(title =>
    contract.navIndex.chartsOf[title]?.length &&
    !contract.navIndex.series[title] &&
    !(contract.navIndex.cats[title] ?? []).some(row => row.tile !== riseZone) &&
    !Object.keys(contract.navIndex.levels).some(key => key.startsWith(title + "|"))
  );
  const titles = [...new Set([...previous, ...linked])];
  const sameSource = previous.length === observedMembers.length &&
    previous.every((title, index) => {
      if (title !== observedMembers[index]) return false;
      const rows = (contract.navIndex.cats[title] ?? []).filter(row => row.tile === riseZone);
      return rows.length === 1 && rows[0].pos === index + 1 &&
        rows[0].total === observedMembers.length && rows[0].src === observedGrade;
    }) && linked.length === riseLinkedTitles.length &&
    linked.every(title => !(contract.navIndex.cats[title] ?? []).some(row => row.tile === riseZone)) &&
    titles.length === 29;
  // A changed source still provides registration names, but the previous
  // cabinet observation cannot supply order or a denominator for that scope.
  return { titles, linked, confirmed: sameSource ? confirmed : [], total: sameSource ? 29 : null };
}

const observations = new WeakMap<PublicContract, ReturnType<typeof computeObservation>>();
export function riseObservation(contract: PublicContract) {
  if (!observations.has(contract)) observations.set(contract, computeObservation(contract));
  return observations.get(contract);
}

export function riseRows(contract: PublicContract, filter: FilterKey) {
  const evidence = riseObservation(contract);
  return evidence ? (filter === "normal" ? evidence.confirmed : []) : undefined;
}
