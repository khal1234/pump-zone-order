import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parsePublicContract, validatePointer, validatePointerPath, publicDataFiles } from "./public-data-integrity.mjs";
import { assertObservedRise } from "./observed-rise.mjs";

const directory = resolve("public","data");
const pointer = JSON.parse(await readFile(resolve(directory,"current.json"),"utf8"));
validatePointerPath(pointer);
const data = parsePublicContract(await readFile(resolve(directory,`${pointer.contentHash}.json`)),
  await readFile(resolve(directory,"nav_search.js")));
validatePointer(pointer,data);
assertObservedRise(data);
// A pending official registration may not erase any previously usable coordinate.
for (const [level,pending] of Object.entries(data.finder.pendingLevelPositions ?? {})) {
  if (!pending.previousPositions || !Object.keys(pending.previousPositions).length || !pending.previousTotals)
    throw Error(`난이도존 ${level}: 기존 위치 기준선 누락`);
  for (const [title, prior] of Object.entries(pending.previousPositions)) {
    const next = data.navIndex.levels[`${title}|${level}`];
    if (!next || Object.keys(prior).some(filter => Number.isInteger(prior[filter]) && !Number.isInteger(next[filter])))
      throw Error(`난이도존 ${level}: 기존 위치 안내 소실`);
  }
}
await publicDataFiles(directory,pointer);
console.log(`Public data allowlist: pointer, search, one verified contract (${data.songs.length} songs)`);
