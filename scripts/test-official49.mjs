import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {applyOfficialChartPresence,clearPendingLevelPositions} from "../src/official-level-presence.mjs";
const read=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),"utf8"));
const pointer=await read("../public/data/current.json"),current=await read("../public"+pointer.dataUrl),original=await read("./fixtures/official49-baseline.json"),evidence=await read("./official-low-levels.json");
const affected=new Set(evidence.map(x=>x.chart)),filters=["all","normal","nofull","nofullremix"];
assert.equal(evidence.length,40);assert.equal(affected.size,10);assert.deepEqual(current.songs,original.songs);
let oldRows=0,newRows=0,oldCoords=0,newCoords=0;
for(const row of evidence){assert.ok(current.navIndex.chartsOf[row.title].includes(row.chart));assert.ok(current.finder.chartsOf[row.title].includes(row.chart));assert.ok(!original.navIndex.chartsOf[row.title].includes(row.chart));assert.ok(current.finder.pendingLevelPositions[row.chart].additions.includes(row.title));}
for(const level of affected){
 const pending=current.finder.pendingLevelPositions[level],prior=original.finder.levelSongs[level],now=current.finder.levelSongs[level];
 assert.deepEqual(pending.previousPositions,Object.fromEntries(prior.map(e=>[e.t,e.f])));assert.deepEqual(pending.previousTotals,original.finder.levelTotals[level]);
 oldRows+=prior.length;newRows+=now.length;
 for(const filter of filters){
  const a=prior.filter(e=>e.f[filter]).sort((a,b)=>a.f[filter]-b.f[filter]);const b=now.filter(e=>e.f[filter]).sort((a,b)=>a.f[filter]-b.f[filter]);const old=new Set(a.map(e=>e.t));
  assert.deepEqual(b.filter(e=>old.has(e.t)).map(e=>e.t),a.map(e=>e.t),level+' '+filter+' order');
  assert.deepEqual(b.map(e=>e.f[filter]),Array.from({length:b.length},(_,i)=>i+2));assert.equal(current.finder.levelTotals[level][filter],b.length+1);assert.equal(current.navIndex.levelTotals[level][filter],b.length+1);
  for(const row of b){assert.equal(current.navIndex.levels[row.t+'|'+level][filter],row.f[filter]);assert.ok(current.finder.estimated.levels[row.t].includes(level));}
  assert.ok(pending.estimatedFilters.includes(filter));oldCoords+=a.length;newCoords+=b.length;
 }
}
assert.equal(oldRows,791);assert.equal(newRows,831);assert.equal(oldCoords,3164);assert.equal(newCoords,3324);
for(const [title,charts]of Object.entries(original.navIndex.chartsOf))assert.ok(charts.every(chart=>current.navIndex.chartsOf[title].includes(chart)));
for(const [level,list]of Object.entries(original.finder.levelSongs))if(!affected.has(level))assert.deepEqual(current.finder.levelSongs[level],list);
for(const [key,p]of Object.entries(original.navIndex.levels))if(!affected.has(key.slice(key.lastIndexOf("|")+1)))assert.deepEqual(current.navIndex.levels[key],p);
for(const key of ["seriesSongs","seriesTotals","catSongs","chartMeta","channelSongs","coopSongs","modeSongs"])assert.deepEqual(current.finder[key],original.finder[key]);
for(const key of ["series","seriesTotals","cats","channel"])assert.deepEqual(current.navIndex[key],original.navIndex[key]);
assert.equal(applyOfficialChartPresence(structuredClone(current),evidence),false);
const patch=structuredClone(current),sample=evidence[0],lv=sample.chart,title=sample.title;
assert.equal(clearPendingLevelPositions(patch),false);assert.deepEqual(patch,current);
// Uncertain insertion must keep every prior position and withhold only new ranks.
const uncertain=structuredClone(original);delete uncertain.navIndex.genre[title];applyOfficialChartPresence(uncertain,evidence);
assert.deepEqual(uncertain.finder.levelSongs[lv],original.finder.levelSongs[lv]);assert.deepEqual(uncertain.finder.levelTotals[lv],original.finder.levelTotals[lv]);assert.equal(uncertain.navIndex.levels[title+'|'+lv],undefined);assert.equal(uncertain.finder.pendingLevelPositions[lv].estimatedFilters.length,0);
// A real complete sequence supersedes the provisional snapshot.
const restored=structuredClone(original),group=evidence.filter(row=>row.chart===lv);const all=[...restored.finder.levelSongs[lv].map(e=>e.t),...group.map(e=>e.title)];
restored.finder.levelSongs[lv]=all.map((t,i)=>({t,f:{normal:i+2,all:i+2}}));restored.finder.levelTotals[lv]={normal:all.length+1,all:all.length+1};restored.navIndex.levelTotals[lv]={...restored.finder.levelTotals[lv]};
for(let i=0;i<all.length;i++){const t=all[i];restored.navIndex.levels[t+'|'+lv]={normal:i+2,all:i+2};restored.finder.estimated.levels[t]=(restored.finder.estimated.levels[t]??[]).filter(x=>x!==lv);}
applyOfficialChartPresence(restored,evidence);assert.equal(restored.finder.pendingLevelPositions[lv],undefined);
console.log(`PASS 791 prior rows / ${oldCoords} coordinates retained; ${newRows} current rows / ${newCoords} estimated coordinates; order, unknown fallback, true observed recovery`);
