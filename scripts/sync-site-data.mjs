import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyOfficialChartPresence } from "../src/official-level-presence.mjs";
import { applyTitleAliases } from "../src/title-aliases51.mjs";
import { removeRiseLevelFallbacks } from "../src/rise-level-scope.mjs";
import { sha, parsePublicContract, validatePointer, validatePointerPath, publicDataFiles } from "./public-data-integrity.mjs";

const args = process.argv.slice(2);
const valueAfter = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const contractPath = valueAfter("--contract");
const searchPath = valueAfter("--search");
const baselinePath = valueAfter("--baseline");
const checkOnly = args.includes("--check");
if (!contractPath || !searchPath) {
  console.error("사용법: node scripts/sync-site-data.mjs --contract <public_nav_contract.json> --search <nav_search.js> [--check]");
  process.exit(2);
}

const sourceBytes = await readFile(resolve(contractPath));
const searchBytes = await readFile(resolve(searchPath));
let contractBytes = sourceBytes;
let contract = parsePublicContract(contractBytes, searchBytes);
const outDir = resolve("public", "data");
if (!checkOnly) await mkdir(outDir, { recursive: true });

async function readPrevious() {
  let pointer;
  try { pointer = JSON.parse(await readFile(resolve(outDir, "current.json"), "utf8")); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  validatePointerPath(pointer);
  const bytes = await readFile(resolve(outDir, `${pointer.contentHash}.json`));
  const previousSearch = await readFile(resolve(outDir, "nav_search.js")).catch(error => {
    if (error?.code !== "ENOENT") throw error;
    return null;
  });
  const data = parsePublicContract(bytes);
  if (!previousSearch || sha(previousSearch) !== data.search.sha256) {
    console.warn("기존 검색 파일이 계약과 다름 · 검증된 입력으로 동기화 필요");
  }
  validatePointer(pointer, data);
  return { data, bytes, previousSearch };
}

const localPrevious = await readPrevious();
let previous = localPrevious;
if (!previous && baselinePath) {
  const bytes = await readFile(resolve(baselinePath));
  previous = { data:parsePublicContract(bytes,searchBytes), bytes, previousSearch:searchBytes };
}
if (!previous) throw new Error("검증된 이전 공개 계약이 없음 · 최초 동기화 시 --baseline 필요");
let retained = 0;
const isTagOrigin = item => item.path?.startsWith("previous-public-contract/");
const isDerivedInput = item => isTagOrigin(item) || item.path === "src/rise-level-scope.mjs" || item.path === "scripts/official-low-levels.json" || item.path === "src/official-level-presence.mjs" || item.path === "scripts/title-aliases51.json" || item.path === "src/title-aliases51.mjs";
function withoutDerivedInputs(value) {
  const { contentHash, inputs, ...body } = value;
  return { ...body, inputs: (inputs ?? []).filter(item => !isDerivedInput(item)) };
}
function addInput(item) {
  const inputs = contract.inputs ?? [];
  if (!inputs.some(value => value.path === item.path && value.sha256 === item.sha256)) {
    contract.inputs = [...inputs, item];
  }
}

const officialBytes = await readFile(new URL("./official-low-levels.json", import.meta.url));
const officialChanged = applyOfficialChartPresence(contract, JSON.parse(officialBytes));
const priorOfficialInput = (contract.inputs ?? []).some(item=>item.path==="scripts/official-low-levels.json"&&item.sha256===sha(officialBytes));
if (!priorOfficialInput) addInput({path:"scripts/official-low-levels.json",sha256:sha(officialBytes)});
const officialModuleBytes=await readFile(new URL("../src/official-level-presence.mjs",import.meta.url));
const priorOfficialModule=(contract.inputs??[]).some(item=>item.path==="src/official-level-presence.mjs"&&item.sha256===sha(officialModuleBytes));
if(!priorOfficialModule)addInput({path:"src/official-level-presence.mjs",sha256:sha(officialModuleBytes)});
const aliasBytes=await readFile(new URL("./title-aliases51.json",import.meta.url));
const aliasChanged=applyTitleAliases(contract,JSON.parse(aliasBytes));
const aliasModuleBytes=await readFile(new URL("../src/title-aliases51.mjs",import.meta.url));
const priorAliasInput=(contract.inputs??[]).some(item=>item.path==="scripts/title-aliases51.json"&&item.sha256===sha(aliasBytes));
const priorAliasModule=(contract.inputs??[]).some(item=>item.path==="src/title-aliases51.mjs"&&item.sha256===sha(aliasModuleBytes));
if(!priorAliasInput)addInput({path:"scripts/title-aliases51.json",sha256:sha(aliasBytes)});
if(!priorAliasModule)addInput({path:"src/title-aliases51.mjs",sha256:sha(aliasModuleBytes)});
if (previous) {
  if (contract.dataDate < previous.data.dataDate) {
    throw new Error("최신 배포보다 오래된 데이터로 되돌릴 수 없음");
  }
  const priorMeta = previous.data.finder.chartMeta ?? {};
  const newMeta = contract.finder.chartMeta ?? {};
  const priorIds = new Map(previous.data.songs.map(({ title, id }) => [title, id]));
  const newIds = new Map(contract.songs.map(({ title, id }) => [title, id]));
  let unresolvedTags = 0;
  const currentTitles = new Map();
  const gone = new Set(contract.navIndex.gone ?? []);
  for (const [title, id] of priorIds) {
    if (newIds.has(title) && newIds.get(title) !== id) {
      throw new Error("기존 곡 식별자가 같은 제목에서 변경되어 근거 확인 필요");
    }
    const activeTitle = newIds.has(title) ? title : contract.navIndex.alias?.[title];
    if (!activeTitle || newIds.get(activeTitle) !== id) {
      if (gone.has(title) && !newIds.has(title)) continue;
      throw new Error("기존 공개 곡이 철수 근거 없이 누락되어 확인 필요");
    }
    const knownCharts = previous.data.navIndex.chartsOf[title] ?? [];
    const nextCharts = contract.navIndex.chartsOf[activeTitle] ?? [];
    if (knownCharts.some(chart => !nextCharts.includes(chart))) {
      throw new Error("기존 공개 채보가 삭제 근거 없이 누락되어 확인 필요");
    }
    currentTitles.set(title, activeTitle);
  }
  for (const [title, charts] of Object.entries(priorMeta)) {
    const activeTitle = currentTitles.get(title);
    if (!activeTitle) continue;
    for (const [chart, prior] of Object.entries(charts)) {
      if (!Array.isArray(prior.tags) || !prior.tags.length) continue;
      const next = newMeta[activeTitle]?.[chart];
      if (next && Object.hasOwn(next, "tags") && (!Array.isArray(next.tags) || next.tags.length > 0)) continue;
      // An empty or missing tag list has no removal evidence. Carry unchanged metadata only.
      if (!next || !Object.entries(prior).every(([key, value]) => key === "tags" || isDeepStrictEqual(next[key], value))) {
        unresolvedTags += 1;
        continue;
      }
      next.tags = prior.tags;
      retained += 1;
    }
  }
  if (unresolvedTags > 0) {
    throw new Error(`기존 공개 태그 ${unresolvedTags}개가 변경·누락된 채보에 있어 근거 확인 필요`);
  }
}

const scoped = removeRiseLevelFallbacks(contract);
if (previous) {
  const gone=new Set(contract.navIndex.gone??[]);
  for(const [key,old] of Object.entries(previous.data.navIndex.levels)) {
    const title=key.slice(0,key.lastIndexOf("|"));
    if(gone.has(title))continue;
    const next=contract.navIndex.levels[key];
    if(!next||Object.keys(old).some(f=>Number.isInteger(old[f])&&!Number.isInteger(next[f])))
      throw Error("기존 위치 안내가 사라짐 · 실제 삭제 근거 확인 필요");
  }
}
if (retained) {
  const inherited = previous.data.inputs?.find(isTagOrigin);
  const origin = inherited && isDeepStrictEqual(withoutDerivedInputs(contract), withoutDerivedInputs(previous.data))
    ? inherited
    : { path: `previous-public-contract/${previous.data.contentHash}.json`, sha256: sha(previous.bytes) };
  addInput(origin);
  console.log(`기존 공개 채보 태그 ${retained}개 보전 · 원천 ${contract.contentHash.slice(0, 12)}`);
}
if (scoped.removed) {
  const scopeBytes = await readFile(new URL("../src/rise-level-scope.mjs", import.meta.url));
  addInput({ path: "src/rise-level-scope.mjs", sha256: sha(scopeBytes) });
  console.log(`RISE 전용 일반 난이도존 제거 ${scoped.removed}개 · ${scoped.levels}개 존`);
}

for (const charts of Object.values(contract.finder.chartMeta ?? {})) {
  for (const meta of Object.values(charts)) {
    if (Object.hasOwn(meta, "tags") && (!Array.isArray(meta.tags) || meta.tags.some(tag => typeof tag !== "string" || !tag.trim()))) {
      throw new Error("공개 채보 태그 형식이 잘못됨");
    }
  }
}
if (retained || scoped.removed || officialChanged || aliasChanged || !priorOfficialInput || !priorOfficialModule || !priorAliasInput || !priorAliasModule) {
  const { contentHash, ...body } = contract;
  contract = { contentHash: sha(Buffer.from(JSON.stringify(body))), ...body };
  contractBytes = Buffer.from(JSON.stringify(contract) + "\n");
}
parsePublicContract(contractBytes, searchBytes);
const versionName = `${contract.contentHash}.json`;
const pointer = {
  schemaVersion: 1,
  contentHash: contract.contentHash,
  dataUrl: `/data/${versionName}`,
  searchUrl: "/data/nav_search.js",
  game: contract.game,
};
if (checkOnly) {
  if (!localPrevious || !localPrevious.bytes.equals(contractBytes) || !localPrevious.previousSearch?.equals(searchBytes)) {
    throw new Error("동기화되지 않은 공개 계약: 먼저 격리 환경에서 갱신·검증 필요");
  }
  await publicDataFiles(outDir,pointer);
} else {
  await publicDataFiles(outDir,pointer,{allowStale:true});
  async function atomicWrite(target, bytes) {
    const temp = target + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, target);
    } finally {
      await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
    }
  }
  await atomicWrite(resolve(outDir, versionName), contractBytes);
  await atomicWrite(resolve(outDir, "nav_search.js"), searchBytes);
  await atomicWrite(resolve(outDir, "current.json"), `${JSON.stringify(pointer, null, 2)}\n`);
  const removed=await publicDataFiles(outDir,pointer,{prune:true});
  if(removed)console.log(`구형 공개 계약 ${removed}개 제외`);
}
console.log(`${checkOnly ? "verified" : "site data"} ${contract.contentHash.slice(0, 12)} · ${contract.songs.length}곡 · ${basename(contractPath)}`);
