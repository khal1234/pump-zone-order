import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { parsePublicContract, publicDataFiles, sha, validatePointer } from "./public-data-integrity.mjs";

const directory=resolve("public","data");
const pointer=JSON.parse(await readFile(resolve(directory,"current.json"),"utf8"));
const raw=await readFile(resolve(directory,`${pointer.contentHash}.json`));
const search=await readFile(resolve(directory,"nav_search.js"));
const actual=parsePublicContract(raw,search);
validatePointer(pointer,actual);
await publicDataFiles(directory,pointer);

function withHash(contract) {
  const { contentHash, ...body }=contract;
  return Buffer.from(JSON.stringify({ contentHash:sha(Buffer.from(JSON.stringify(body))),...body }));
}
const firstMetadata=contract=>Object.values(Object.values(contract.finder.chartMeta)[0])[0];
const firstCategory=contract=>Object.values(contract.navIndex.cats)[0][0];
for(const alter of [
  c=>{c.evidence={fake:"fixture"};},
  c=>{firstCategory(c).seen="fixture";},
  c=>{firstMetadata(c).score=1;},
  c=>{firstMetadata(c).privateMemo="fixture";},
  c=>{c.songs[0].unknown="fixture";},
  c=>{Object.values(c.finder.levelSongs).find(rows=>rows.length)[0].f.extra=2;},
  c=>{c.inputs[0].path="C:/private/fixture";},
  c=>{c.finder.pendingLevelPositions[Object.keys(c.finder.pendingLevelPositions)[0]].notes="fixture";},
]) {
  const mutant=structuredClone(actual);alter(mutant);
  assert.throws(()=>parsePublicContract(withHash(mutant),search),/허용되지 않은/);
}
assert.equal(Object.values(actual.finder.chartMeta).flatMap(Object.values).filter(m=>m.tags?.length).length,3297);
assert.equal(Object.keys(actual.navIndex.alias).length,664);
assert.equal(Object.keys(actual.finder.pendingLevelPositions).length,10);

const temp=await mkdtemp(resolve(tmpdir(),"finder-public55-"));
try {
  await writeFile(resolve(temp,"current.json"),JSON.stringify(pointer));
  await writeFile(resolve(temp,"nav_search.js"),search);
  const active=`${pointer.contentHash}.json`, old=`${"a".repeat(64)}.json`;
  await writeFile(resolve(temp,active),raw);
  await writeFile(resolve(temp,old),"synthetic old asset");
  await assert.rejects(publicDataFiles(temp,pointer),/구형 공개/);
  await writeFile(resolve(temp,"unknown.json"),"fixture");
  await assert.rejects(publicDataFiles(temp,pointer,{prune:true}),/허용 목록/);
  assert((await readdir(temp)).includes(old));
  await rm(resolve(temp,"unknown.json"));
  assert.equal(await publicDataFiles(temp,pointer,{prune:true}),1);
  assert.deepEqual((await readdir(temp)).sort(),[active,"current.json","nav_search.js"].sort());
  assert.deepEqual(await readFile(resolve(temp,active)),raw);
} finally {
  for(const name of await readdir(temp)) await rm(resolve(temp,name));
  await rmdir(temp);
}
console.log("PASS public boundary: eight nested mutants rejected, old and unknown assets blocked, exact current preserved");
