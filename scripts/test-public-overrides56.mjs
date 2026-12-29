import assert from "node:assert/strict";
import { sanitizePublicOverrides } from "../api/_lib/overrides.js";

const privateText="synthetic private note";
const date="2026-12-29T00:00:00.000Z";
const notice={id:"qa-notice",kind:"notice_new_songs",source:"notice_cron",status:"active",createdAt:date,
  confidence:0.9,noticeWrId:"123",summary:privateText,privateMemo:privateText,operations:[
    {op:"add_song",title:"QA",category:"XROSS",charts:["S15"],artist:"Public Artist",privateMemo:privateText},
    {op:"add_song",title:"QA2",artist:{privateMemo:privateText},charts:[{privateMemo:privateText}]},
  ]};
const move={id:"qa-move",kind:"anchor_reposition",source:"admin_approved",status:"active",createdAt:date,
  summary:privateText,operations:[{op:"reposition",title:"QA",zoneKind:"level",zoneKey:"S15",filter:"normal",confirmedPosition:12,
    confirmedTotal:50,leftNeighbors:["A"],rightNeighbors:["B"],certainty:"confirmed",privateMemo:privateText},
    {op:"reposition",title:"QA",zoneKind:"level",zoneKey:"S15",filter:"wrong",confirmedPosition:12}]};
const input={updatedAt:date,patches:[notice,move,{...notice,id:"bad",createdAt:privateText}]};
const before=structuredClone(input),out=sanitizePublicOverrides(input);
assert.deepEqual(input,before);
assert.equal(out.patches.length,2);
assert.equal(out.patches[0].summary,"신곡 확인 2곡");
assert.equal(out.patches[1].summary,"위치 보정 QA · S15 12번");
assert.equal(out.patches[1].operations.length,1);
assert.deepEqual(out.patches[0].operations[0],{op:"add_song",title:"QA",artist:"Public Artist",category:"XROSS",charts:["S15"]});
assert.deepEqual(out.patches[1].operations[0],{op:"reposition",title:"QA",zoneKind:"level",zoneKey:"S15",filter:"normal",confirmedPosition:12,confirmedTotal:50,leftNeighbors:["A"],rightNeighbors:["B"],certainty:"confirmed"});
assert(!JSON.stringify(out).includes(privateText));
assert(!JSON.stringify(out).includes("privateMemo"));
console.log("PASS public override response projects supported fields, omits raw notes and invalid operations without changing stored input");
