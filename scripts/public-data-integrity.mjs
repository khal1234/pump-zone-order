import { createHash } from "node:crypto";
import { readdir, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

export const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const hashPattern = /^[a-f0-9]{64}$/;
const targetRepository = "https://github.com/khal1234/pump-zone-order.git";

// Public field shapes, separate from dynamic song names and channel keys.
// Unexpected fields fail the build instead of silently publishing raw evidence.
const string = value => typeof value === "string";
const number = value => typeof value === "number" && Number.isFinite(value);
const boolean = value => typeof value === "boolean";
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const arrayOf = check => value => Array.isArray(value) && value.every(check);
const mapOf = check => value => record(value) && Object.values(value).every(check);
const strings = arrayOf(string);
const fields = allowed => value => record(value) && Object.entries(value).every(([key, item]) =>
  Object.hasOwn(allowed, key) && allowed[key](item));
const positions = fields(Object.fromEntries(["all", "normal", "nofull", "nofullremix", "onlyshort", "p_nofull", "p_nofullremix", "p_onlyshort"].map(k => [k, number])));
const entries = arrayOf(fields({ t:string, f:positions }));
const tiles = arrayOf(fields({ name:string, ch:string, locked:boolean }));
const metadata = fields({ const5key:number, twistSec:number, twistTags:strings, tags:strings });
const estimate = fields({ series:strings, levels:mapOf(strings), categories:mapOf(strings) });
const shared = { alias:mapOf(string), categoryMirrors:mapOf(string), chartsOf:mapOf(strings), defaults:mapOf(string),
  levelTotals:mapOf(positions), seriesTotals:mapOf(positions), subs:mapOf(strings), tiles };
const navShape = fields({ ...shared, cats:mapOf(arrayOf(fields({ tile:string, pos:number, total:number, src:string }))),
  channel:mapOf(fields({ kind:string, pos:number, total:number, fix:boolean })), genre:mapOf(string), gone:strings,
  levelFold:mapOf(string), levels:mapOf(positions), series:mapOf(fields({ zone:string, pos:positions })) });
const finderShape = fields({ ...shared, catSongs:mapOf(strings), channelSongs:mapOf(strings), chartMeta:mapOf(mapOf(metadata)),
  coopSongs:arrayOf(fields({ t:string, n:number, people:string, peopleSrc:string, peopleUnknown:boolean })),
  estimated:estimate, levelSongs:mapOf(entries), modeRows:mapOf(strings), modeSongs:mapOf(strings),
  originalFull:arrayOf(fields({ t:string, n:number, src:string })), seriesOrder:strings, seriesSongs:mapOf(entries),
  pendingLevelPositions:mapOf(fields({ titles:strings, additions:strings, previousPositions:mapOf(positions), previousTotals:positions, previousEstimated:strings, estimatedFilters:strings })),
  pendingNoticePositions:mapOf(fields({ category:string, premiumOnly:boolean, steamLink:boolean })) });
const sourcePath = value => string(value) && /^(?:out\/|scripts\/|src\/|previous-public-contract\/|public_song_ids\.csv$|fixture\.json$)[a-zA-Z0-9_./-]*$/.test(value) && !value.split("/").includes("..");
const publicShape = fields({ contentHash:value=>hashPattern.test(value), dataDate:string, generatedAt:value=>value===null||string(value),
  schemaVersion:number, game:fields({ name:string, contentThrough:string }), target:fields({ repository:string, branch:string, dataPath:string }),
  inputs:arrayOf(fields({ path:sourcePath, sha256:value=>string(value)&&hashPattern.test(value) })),
  search:fields({ schemaVersion:number, file:string, sha256:value=>string(value)&&hashPattern.test(value) }),
  songs:arrayOf(fields({ id:string, title:string })), navIndex:navShape, finder:finderShape });

export function validatePublicFields(contract) {
  for (const charts of Object.values(contract.finder?.chartMeta ?? {})) {
    for (const meta of Object.values(charts ?? {})) {
      if (record(meta) && Object.hasOwn(meta,"tags") && (!strings(meta.tags) || meta.tags.some(tag=>!tag.trim())))
        throw new Error("공개 채보 태그 형식이 잘못됨");
    }
  }
  if (!publicShape(contract)) throw new Error("공개 계약 스키마에 허용되지 않은 필드 또는 형식이 있음");
}

// Validate names before writes. Only versioned files in the explicitly named
// data directory can be pruned, and only when a newly validated pointer exists.
export async function publicDataFiles(directory, pointer, {allowStale=false, prune=false}={}) {
  validatePointerPath(pointer);
  const allowed = new Set(["current.json", "nav_search.js", `${pointer.contentHash}.json`]);
  const stale = [];
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error("공개 데이터 경로에 예상하지 않은 항목이 있음");
    if (allowed.has(entry.name)) continue;
    if (!/^[a-f0-9]{64}\.json$/.test(entry.name)) throw new Error("공개 데이터 허용 목록 밖 파일이 있음");
    stale.push(entry.name);
  }
  if (stale.length && !allowStale && !prune) throw new Error("구형 공개 데이터 자산이 남아 있음 · 먼저 동기화 필요");
  if (prune) await Promise.all(stale.map(name=>unlink(resolve(directory,name))));
  return stale.length;
}

export function parsePublicContract(bytes, searchBytes) {
  const text = bytes.toString("utf8").trimEnd();
  const contract = JSON.parse(text);
  if (contract.schemaVersion !== 1 || contract.search?.schemaVersion !== 1) {
    throw new Error("지원하지 않는 계약/검색 스키마");
  }
  if (contract.target?.repository !== targetRepository) {
    throw new Error("계약의 공개 대상 저장소가 pump-zone-order가 아님");
  }
  const body = text.replace(/^\{"contentHash":"[0-9a-f]{64}",/, "{");
  if (body === text || sha(Buffer.from(body)) !== contract.contentHash) {
    throw new Error("계약 contentHash 불일치");
  }
  if (searchBytes && sha(searchBytes) !== contract.search.sha256) {
    throw new Error("검색 모듈 SHA-256 불일치");
  }
  if (!Array.isArray(contract.songs) || !contract.songs.length || !contract.navIndex || !contract.finder ||
      !/^\d{4}-\d{2}-\d{2}$/.test(contract.dataDate ?? "")) {
    throw new Error("공개 계약의 위치 자료 또는 기준일이 없음");
  }
  const dateTime = new Date(contract.dataDate + "T00:00:00Z");
  if (Number.isNaN(dateTime.valueOf()) || dateTime.toISOString().slice(0, 10) !== contract.dataDate) {
    throw new Error("공개 계약의 기준일이 유효하지 않음");
  }
  const titles = new Set();
  const ids = new Set();
  for (const song of contract.songs) {
    if (typeof song.title !== "string" || !song.title.trim() || typeof song.id !== "string" || !song.id.trim() ||
        titles.has(song.title) || ids.has(song.id)) throw new Error("공개 곡 식별자가 비어 있거나 중복됨");
    titles.add(song.title);
    ids.add(song.id);
  }
  validatePublicFields(contract);
  if (/c:\\+users|d:\\+xsanity|play_history|my_records|credential|private[_-]?key|api[_-]?secret/i.test(text)) {
    throw new Error("공개 계약에 로컬/개인 표식이 있음");
  }
  return contract;
}

export function validatePointer(pointer, contract) {
  if (pointer.schemaVersion !== 1 || !hashPattern.test(pointer.contentHash) ||
      pointer.dataUrl !== `/data/${pointer.contentHash}.json` ||
      pointer.searchUrl !== "/data/nav_search.js" ||
      pointer.contentHash !== contract.contentHash ||
      !isDeepStrictEqual(pointer.game, contract.game)) {
    throw new Error("공개 포인터와 계약의 지문, 검색 경로 또는 게임이 다름");
  }
}

export function validatePointerPath(pointer) {
  if (!hashPattern.test(pointer.contentHash) || pointer.dataUrl !== `/data/${pointer.contentHash}.json`) {
    throw new Error("공개 포인터의 지문과 경로가 다름");
  }
}
