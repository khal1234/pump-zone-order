import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sha } from "./public-data-integrity.mjs";
import { riseObservation, riseRows, riseZone } from "../src/rise-observation.ts";
import { assertObservedRise } from "./observed-rise.mjs";

const sync = fileURLToPath(new URL("./sync-site-data.mjs", import.meta.url));
const seal = fileURLToPath(new URL("./seal-offline.mjs", import.meta.url));
const root = mkdtempSync(resolve(tmpdir(), "finder-fresh45-"));
const search = Buffer.from("synthetic search\n");
const game = { name: "Pump It Up", contentThrough: "test" };
const repository = "https://github.com/khal1234/pump-zone-order.git";
const assertCount = [];
const officialFixtureTitles=[...new Set([
  ...JSON.parse(readFileSync(new URL("./official-low-levels.json",import.meta.url),"utf8")).map(row=>row.title),
  ...Object.values(JSON.parse(readFileSync(new URL("./title-aliases51.json",import.meta.url),"utf8")).aliases)
])];
function body() {
  return {
    schemaVersion: 1,
    dataDate: "2026-12-24",
    game,
    target: { repository },
    inputs: [{ path: "fixture.json", sha256: sha(Buffer.from("fixture")) }],
    songs: [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }, ...officialFixtureTitles.map((title,i)=>({id:"fixture-official-"+i,title}))],
    navIndex: { chartsOf: { A: ["S15"], B: ["S16"], C: ["S17"] }, cats: {}, series: {}, levels: {}, levelTotals: {}, levelFold: {} },
    finder: { chartMeta: { A: { S15: { const5key: 15.2, tags: ["alpha"] } }, B: { S16: { const5key: 16.2, tags: ["beta"] } }, C: { S17: { const5key: 17.2, tags: ["gamma"] } } }, levelSongs: {}, levelTotals: {} },
    search: { schemaVersion: 1, sha256: sha(search) }
  };
}
function contractBytes(v) {
  return Buffer.from(JSON.stringify({ contentHash: sha(Buffer.from(JSON.stringify(v))), ...v }) + "\n");
}
function pointer(v) {
  const h = JSON.parse(contractBytes(v)).contentHash;
  return { schemaVersion: 1, contentHash: h, dataUrl: `/data/${h}.json`, searchUrl: "/data/nav_search.js", game: v.game };
}
function install(dir, v) {
  mkdirSync(dir, { recursive: true });
  const ptr = pointer(v);
  writeFileSync(resolve(dir, ptr.dataUrl.split("/").at(-1)), contractBytes(v));
  writeFileSync(resolve(dir, "current.json"), JSON.stringify(ptr));
  writeFileSync(resolve(dir, "nav_search.js"), search);
  return ptr;
}
function fixture(label) {
  const cwd = resolve(root, label);
  const directory = resolve(cwd, "public/data");
  const initial = body();
  install(directory, initial);
  return { cwd, directory, initial };
}
function executeSync(f, source, check = false) {
  const sourcePath = resolve(f.cwd, "source.json");
  const searchPath = resolve(f.cwd, "source.js");
  writeFileSync(sourcePath, contractBytes(source));
  writeFileSync(searchPath, search);
  return spawnSync(process.execPath, [sync, "--contract", sourcePath, "--search", searchPath, ...(check ? ["--check"] : [])], { cwd: f.cwd, encoding: "utf8" });
}
function read(f) {
  const ptr = JSON.parse(readFileSync(resolve(f.directory, "current.json")));
  return { ptr, data: JSON.parse(readFileSync(resolve(f.directory, ptr.dataUrl.split("/").at(-1)))) };
}
function pass(name, run) { run(); assertCount.push(name); }
function noTags() {
  const source = body();
  for (const charts of Object.values(source.finder.chartMeta)) {
    for (const meta of Object.values(charts)) delete meta.tags;
  }
  return source;
}
function rejected(f, source, check = false) {
  const before = readFileSync(resolve(f.directory, "current.json"));
  const r = executeSync(f, source, check);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(readFileSync(resolve(f.directory, "current.json")), before);
  return r;
}
try {
  pass("all absent, identical stable charts", () => {
    const f = fixture("all");
    const source = noTags();
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta, body().finder.chartMeta);
    const first = read(f).ptr;
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).ptr, first);
    assert.equal(executeSync(f, source, true).status, 0);
  });
  pass("partial source, incoming explicit tag wins", () => {
    const f = fixture("partial");
    const source = noTags();
    source.finder.chartMeta.A.S15.tags = ["new"];
    assert.equal(executeSync(f, source).status, 0);
    const first = read(f);
    assert.deepEqual(first.data.finder.chartMeta.A.S15.tags, ["new"]);
    assert.deepEqual(first.data.finder.chartMeta.B.S16.tags, ["beta"]);
    assert.deepEqual(first.data.finder.chartMeta.C.S17.tags, ["gamma"]);
    const origin = first.data.inputs.find(x => x.path.startsWith("previous-public-contract/"));
    assert.equal(origin.path, `previous-public-contract/${pointer(f.initial).contentHash}.json`);
    assert.equal(executeSync(f, source, true).status, 0);
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).ptr, first.ptr);
    const following = noTags();
    following.inputs = [{ path: "fixture.json", sha256: sha(Buffer.from("following")) }];
    following.dataDate = "2026-12-25";
    assert.equal(executeSync(f, following).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta.A.S15.tags, ["new"]);
    assert.equal(read(f).data.inputs.find(x => x.path.startsWith("previous-public-contract/")).path,
      `previous-public-contract/${first.ptr.contentHash}.json`);
    assert.equal(executeSync(f, following, true).status, 0);
  });
  pass("empty tag list does not erase confirmed tags", () => {
    const f = fixture("clear");
    const source = noTags();
    source.finder.chartMeta.A.S15.tags = [];
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta.A.S15.tags, ["alpha"]);
    assert.deepEqual(read(f).data.finder.chartMeta.B.S16.tags, ["beta"]);
  });
  pass("changed metadata needs explicit replacement", () => {
    const f = fixture("changed");
    const source = noTags();
    source.finder.chartMeta.A.S15.const5key = 15.4;
    assert.match(rejected(f, source).stderr, /근거 확인 필요/);
    source.finder.chartMeta.A.S15.tags = ["new"];
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta.A.S15.tags, ["new"]);
  });
  pass("still registered chart without metadata stops", () => {
    const f = fixture("missing");
    const source = noTags();
    delete source.finder.chartMeta.A;
    assert.match(rejected(f, source).stderr, /근거 확인 필요/);
  });
  pass("changed stable identity and unexplained removal rejected", () => {
    const f = fixture("identity");
    const source = noTags();
    source.songs[0].id = "new-a";
    assert.match(rejected(f, source).stderr, /기존 곡 식별자/);
    source.songs[0].id = "a";
    delete source.finder.chartMeta.B;
    source.navIndex.chartsOf.B = [];
    assert.match(rejected(f, source).stderr, /기존 공개 채보/);
    source.songs = source.songs.filter(song => song.title !== "B");
    assert.match(rejected(f, source).stderr, /기존 공개 곡/);
    source.navIndex.gone = ["B"];
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta.A.S15.tags, ["alpha"]);
    assert.equal(read(f).data.finder.chartMeta.B, undefined);
    assert.deepEqual(read(f).data.finder.chartMeta.C.S17.tags, ["gamma"]);
  });
  pass("explicit alias and stable ID carry across a renamed song", () => {
    const f = fixture("rename");
    const source = noTags();
    source.songs[0].title = "Renamed A";
    source.navIndex.alias = { A: "Renamed A" };
    source.navIndex.chartsOf["Renamed A"] = source.navIndex.chartsOf.A;
    delete source.navIndex.chartsOf.A;
    source.finder.chartMeta["Renamed A"] = source.finder.chartMeta.A;
    delete source.finder.chartMeta.A;
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(read(f).data.finder.chartMeta["Renamed A"].S15.tags, ["alpha"]);
  });
  pass("malformed tags rejected", () => {
    const f = fixture("invalid");
    const source = noTags();
    source.finder.chartMeta.A.S15.tags = "bad";
    assert.match(rejected(f, source).stderr, /태그 형식/);
  });
  pass("older source rejected and check is read-only", () => {
    const f = fixture("older");
    const source = noTags();
    source.dataDate = "2026-02-30";
    assert.match(rejected(f, source).stderr, /기준일이 유효하지 않음/);
    source.dataDate = "2026-12-23";
    assert.match(rejected(f, source).stderr, /오래된 데이터/);
    source.dataDate = "2026-12-25";
    assert.match(rejected(f, source, true).stderr, /동기화되지 않은/);
  });
  pass("interrupted search write can repair, check refuses", () => {
    const f = fixture("repair");
    const source = body();
    writeFileSync(resolve(f.directory, "nav_search.js"), "damaged bytes");
    assert.match(rejected(f, source, true).stderr, /동기화되지 않은/);
    assert.equal(readFileSync(resolve(f.directory, "nav_search.js"), "utf8"), "damaged bytes");
    assert.equal(executeSync(f, source).status, 0);
    assert.deepEqual(readFileSync(resolve(f.directory, "nav_search.js")), search);
    assert.equal(executeSync(f, source, true).status, 0);
  });
  pass("wrong previous contract digest rejects without writing", () => {
    const f = fixture("badprevious");
    const old = read(f).ptr;
    const path = resolve(f.directory, old.dataUrl.split("/").at(-1));
    const altered = readFileSync(path, "utf8").replace("alpha", "bad");
    writeFileSync(path, altered);
    const result = rejected(f, body());
    assert.match(result.stderr, /contentHash 불일치/);
  });

  function sealFixture(label, mutate) {
    const cwd = resolve(root, label);
    const dist = resolve(cwd, "dist");
    const data = resolve(dist, "data");
    const ptr = install(data, body());
    mkdirSync(resolve(dist, "assets"));
    writeFileSync(resolve(dist, "assets/app.js"), "sample js");
    writeFileSync(resolve(dist, "assets/app.css"), "sample css");
    writeFileSync(resolve(dist, "index.html"), '<script src="/data/nav_search.js" defer></script>');
    writeFileSync(resolve(dist, "sw.js"), "const required33 = null;");
    mutate?.(data, ptr);
    const result = spawnSync(process.execPath, [seal], { cwd, encoding: "utf8" });
    return { result, worker: readFileSync(resolve(dist, "sw.js"), "utf8") };
  }
  pass("RISE observation drops overlay once all 29 songs are cabinet-observed and keeps legacy fallback guard", () => {
    const pointer = JSON.parse(readFileSync(resolve("public/data/current.json")));
    const contract = JSON.parse(readFileSync(resolve("public", pointer.dataUrl.slice(1))));
    const riseList = contract.finder.catSongs[riseZone];
    assert.equal(riseList.length, 29);
    assert.equal(riseList[0], "시니컬");
    assert.equal(riseList[10], "트랜스미션");
    assert.equal(riseList[24], "버닝 슈퍼노바 feat. neur6sia");
    assert.deepEqual(riseList.slice(25), ["무제", "타임 원더러", "화이트메어", "이글 스트라이크"]);
    assert.ok(riseList.every((title, i) => {
      const rows = (contract.navIndex.cats[title] ?? []).filter(row => row.tile === riseZone);
      return rows.length === 1 && rows[0].pos === i + 1 && rows[0].total === 29 && rows[0].src === "실측";
    }));
    // Complete cabinet-observed 29-song RISE contract supersedes the legacy 4-song overlay.
    assert.equal(riseObservation(contract), undefined);
    assert.equal(riseRows(contract, "normal"), undefined);
    assert.equal(riseRows(contract, "all"), undefined);
    // Partial/corrupted 29-song RISE contract must fail closed (unconfirmed, empty rows).
    const brokenObserved = structuredClone(contract);
    brokenObserved.navIndex.cats["트랜스미션"].find(row => row.tile === riseZone).src = "추정(RISE VOL.1 순서 · 기체 미실측)";
    assert.equal(riseObservation(brokenObserved).total, null);
    assert.deepEqual(riseRows(brokenObserved, "normal"), []);
    // Legacy 25-song estimated contract still binds the 2026-12-28 4-song cabinet photo strictly to its scope.
    const legacy = structuredClone(contract);
    const legacyMembers = [
      "시니컬", "라이즈 업 (feat. Miori Celesta)", "에르시타이트", "왕의 무덤",
      "취낙원무", "불행의 여신", "풀 미 업 (Feat. Monya)", "앤티크 세레나데",
      "위 러브 유어 스텝", "럭키 스타", "체스 앤드 체이스", "패스트리 믹스",
      "버닝 슈퍼노바 feat. neur6sia", "갤럭틱 메트로놈", "언더 더 크리스마스 스타즈",
      "러브 위치", "드롭 프론티어", "트랜스미션", "스카이바운드", "실라프즈",
      "리인카네이트 인 “A”", "더 디컨스트럭션", "갤럭틱 터미너스",
      "더 라스트 스탠드", "모리건",
    ];
    legacy.finder.catSongs[riseZone] = [...legacyMembers];
    for (const [idx, title] of legacyMembers.entries()) {
      legacy.navIndex.cats[title] = [{ tile: riseZone, pos: idx + 1, total: 25, src: "추정(RISE VOL.1 순서 · 기체 미실측)" }];
    }
    for (const title of ["무제", "타임 원더러", "화이트메어", "이글 스트라이크"]) {
      delete legacy.navIndex.cats[title];
    }
    const original = riseObservation(legacy);
    assert.equal(original.total, 29);
    assert.equal(original.titles.length, 29);
    assert.deepEqual(riseRows(legacy, "normal").map(row => row.position), [4, 5, 6, 7]);
    assert.deepEqual(riseRows(legacy, "all"), []);
    const unrelated = structuredClone(legacy);
    unrelated.contentHash = "1".repeat(64);
    unrelated.finder.chartMeta["진공"].S19.tags = ["synthetic"];
    assert.deepEqual(riseObservation(unrelated), original);
    const changedRows = structuredClone(legacy);
    changedRows.navIndex.cats["불행의 여신"].find(row => row.tile === riseZone).pos = 8;
    assert.equal(riseObservation(changedRows).total, null);
    assert.deepEqual(riseRows(changedRows, "normal"), []);
    assert.equal(riseObservation(changedRows).titles.length, 29);
    const changedOrder = structuredClone(legacy);
    changedOrder.finder.catSongs[riseZone].reverse();
    assert.equal(riseObservation(changedOrder).total, null);
    assert.deepEqual(riseRows(changedOrder, "all"), []);
    const changedLinked = structuredClone(legacy);
    changedLinked.navIndex.series["무제"] = { zone: "synthetic", pos: { all: 1 } };
    assert.equal(riseObservation(changedLinked).total, null);
    assert.ok(!riseObservation(changedLinked).titles.includes("무제"));
  });
  pass("independent RISE observations reject a coherent same-count position swap", () => {
    const pointer = JSON.parse(readFileSync(resolve("public/data/current.json")));
    const contract = JSON.parse(readFileSync(resolve("public", pointer.dataUrl.slice(1))));
    assert.doesNotThrow(() => assertObservedRise(contract));

    // Keep IDs, membership, count, positions and evidence grade internally coherent.
    // The independent fixture must still reject this swapped real order.
    const swapped = structuredClone(contract);
    const list = swapped.finder.catSongs[riseZone];
    [list[8], list[9]] = [list[9], list[8]];
    for (const i of [8, 9]) {
      swapped.navIndex.cats[list[i]].find(row => row.tile === riseZone).pos = i + 1;
    }
    assert.equal(riseObservation(swapped), undefined);
    assert.throws(() => assertObservedRise(swapped), /RISE 실측 순번 9 불일치/);

    const wrongId = structuredClone(contract);
    wrongId.songs.find(song => song.title === list[8]).id = "wrong-stable-id";
    assert.throws(() => assertObservedRise(wrongId), /RISE 실측 곡 ID 불일치/);
    const wrongTotal = structuredClone(contract);
    wrongTotal.navIndex.cats[list[8]].find(row => row.tile === riseZone).total = 30;
    assert.throws(() => assertObservedRise(wrongTotal), /RISE 실측 위치·분모·근거 불일치/);
    const wrongGrade = structuredClone(contract);
    wrongGrade.navIndex.cats[list[8]].find(row => row.tile === riseZone).src = "추정";
    assert.throws(() => assertObservedRise(wrongGrade), /RISE 실측 위치·분모·근거 불일치/);
  });
  pass("valid production build sealed", () => {
    const { result, worker } = sealFixture("goodseal");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(worker.includes("/data/current.json") && !worker.includes("required33 = null"));
  });
  for (const [name, mutation] of [
    ["search", (d) => writeFileSync(resolve(d, "nav_search.js"), "wrong search")],
    ["contract", (d, p) => {
      const file = resolve(d, p.dataUrl.split("/").at(-1));
      writeFileSync(file, readFileSync(file, "utf8").replace("alpha", "bad"));
    }],
    ["pointer", (d, p) => writeFileSync(resolve(d, "current.json"), JSON.stringify({ ...p, contentHash: "0".repeat(64) }))],
  ]) {
    pass(`seal rejects mismatched ${name}`, () => {
      const { result, worker } = sealFixture("badseal-" + name, mutation);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.equal(worker, "const required33 = null;");
    });
  }
  console.log(`freshness45: ${assertCount.length} conditions passed`);
} finally {
  const real = realpathSync(root);
  const parent = realpathSync(tmpdir());
  assert.ok(real.startsWith(parent + sep) && real.split(sep).at(-1).startsWith("finder-fresh45-"));
  rmSync(real, { recursive: true, force: true });
}
