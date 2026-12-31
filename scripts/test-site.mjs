import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const pointer = JSON.parse(await readFile(resolve("public/data/current.json"), "utf8"));
const contractPath = resolve("public", pointer.dataUrl.replace(/^\//, ""));
const contractText = (await readFile(contractPath, "utf8")).trimEnd();
const contract = JSON.parse(contractText);
const searchBytes = await readFile(resolve("public/data/nav_search.js"));
const appSource = await readFile(resolve("src/App.tsx"), "utf8");
const typesSource = await readFile(resolve("src/types.ts"), "utf8");
const dataSource = await readFile(resolve("src/data.ts"), "utf8");
const feedbackSource = await readFile(resolve("src/Feedback.tsx"), "utf8");
const stylesSource = await readFile(resolve("src/styles.css"), "utf8");
const reminderSource = await readFile(resolve("api/suggestion-reminder.js"), "utf8");

const titles0 = new Set(contract.songs.map((song) => song.title));
const checks = [];
const check = (name, condition) => {
  if (!condition) throw new Error(`FAIL ${name}`);
  checks.push(name);
};
check("pointer and contract schema", pointer.schemaVersion === 1 && contract.schemaVersion === 1);
check("pointer hash matches contract", pointer.contentHash === contract.contentHash);
const bodyText = contractText.replace(/^\{"contentHash":"[0-9a-f]{64}",/, "{");
check("contentHash covers canonical body", bodyText !== contractText && sha(Buffer.from(bodyText)) === contract.contentHash);
check("shared search hash", sha(searchBytes) === contract.search.sha256);
check("all song IDs are unique", contract.songs.length === new Set(contract.songs.map((song) => song.id)).size);
check("all song titles are unique", contract.songs.length === new Set(contract.songs.map((song) => song.title)).size);
check("site consumes common search", appSource.includes("NAV_SEARCH.rankTitles") && !appSource.includes("function normalize"));
check("offline cache is explicit", dataSource.includes('state: "cached"') && appSource.includes("오프라인 저장본"));
check("no personal/local markers", !/c:\\users|d:\\xsanity|play_history|my_records|credential/i.test(JSON.stringify(contract)));
const originalAnchorShift = contract.navIndex.cats["러브 이즈 어 데인저 존 2 (Try To B.P.M)"]?.find((row) => row.tile === "ORIGINAL");
check("ORIGINAL inferred positions retain their evidence grade", (originalAnchorShift?.pos ?? 0) > 0 && originalAnchorShift.src === "구간확정");
// 11-14 점검 — 화면이 안 쓰는 근거 표·판독 작업 메모는 공개 자료에 없고, 기준일·기체에서 빠진 곡 목록은 있다.
check("public data ships no unused evidence or work memos", !("evidence" in contract) && !Object.values(contract.navIndex.cats).some((rows) => rows.some((row) => "seen" in row)));
check("public data ships no personal constants or weak marks", !("charts" in contract.navIndex));  // 11-14 점검 E-6
check("data date is shown", /^\d{4}-\d{2}-\d{2}$/.test(contract.dataDate ?? "") && appSource.includes("contract.dataDate"));
check("songs pulled from the cabinet are named, not silently replaced", (contract.navIndex.gone ?? []).includes("퀸카") && !titles0.has("퀸카") && appSource.includes("기체에서 빠진 곡입니다") && appSource.includes("setMissingSong(title)"));
check("song-opened zone list marks and centres that song", appSource.includes("data-mark=") && appSource.includes('pendingScroll.current = mark ? "mark" : "first"'));
check("unavailable songs say why and what to do", appSource.includes("하트 가득") && appSource.includes("unavailableShort(why)") && !appSource.includes("현재 선택한 하트 조건에서는 이 곡을 고를 수 없습니다"));
check("recent list has a back button left of clear and no English label", appSource.includes("← 돌아가기</button>{recent.length > 0 && <button className=\"text-button\" onClick={onClear}>기록 지우기") && !appSource.includes("ON THIS DEVICE"));  // 11-14 주인
check("normal credit draws only four heart slots", appSource.includes("Array.from({ length: max }") && !appSource.includes("length: MODE_MAX.premium }"));  // 11-14 주인
// 11-14 주인 «ctrl K는 왜 있는거지» → «추천대로 해» — 딱지 없음 · PC 는 열자마자 검색 칸 초점 · 아무 데서나 치면 검색 칸으로
check("no shortcut chip; typing anywhere goes to search", !appSource.includes("<kbd>") && appSource.includes('matchMedia("(hover: hover) and (pointer: fine)")') && appSource.includes("event.key.length === 1") && appSource.includes('event.key === "Process"'));
// 11-14 주인 «그렇게 해»(물방울 알약)
check("two-value switches are the drop pill", appSource.includes("function DropToggle") && !appSource.includes('className={`duo '));
// 2026-12-28 — «?» 도움말·화면 따라보기는 뻤다. 꼭 필요한 자료 정보(출처·기준일·정확도·저장·저작권)는 하단 «정보» 링크(InfoSheet)로 옮겼다.
check("topbar has no ? help button or walkthrough; quiet info link keeps source, date, disclaimer",
  !appSource.includes("help-button") && !appSource.includes("<HelpSheet") && !appSource.includes("화면 따라 보기") && !appSource.includes("tour-dots") && !appSource.includes("function Tour(")
  && appSource.includes("<InfoSheet") && appSource.includes('className="info-sheet"') && appSource.includes("contract.dataDate")
  && appSource.includes("데이터 출처") && appSource.includes("추정입니다") && appSource.includes("저작권")
  && appSource.includes(">정보</button>") && appSource.includes(">관리</button>"));
// 2026-12-28 — 홈 제목·기준일은 홈에서만, 다른 화면(상세·채널·검색 결과·최근 찾기)은 상단 ⌂ 홈 버튼으로 1탭 복귀. P 로고 클릭은 그대로.
check("home shows the Korean title and data date; other views show a ⌂ 홈 button beside the P logo",
  appSource.includes('const homeView = !selectedTitle && !query.trim() && tab !== "recent" && !(tab === "zones" && zone);')
  && appSource.includes("<strong>펌프 존 위치 찾기</strong>")
  && !appSource.includes("<strong>ZONE FINDER</strong>")
  && appSource.includes('{!homeView && <button className="home-button" onClick={goHome} aria-label="홈으로"><Icon name="home" /><span>홈</span></button>}')
  && appSource.includes('<button className="brand" onClick={goHome}'));
// 2026-12-28 — 싱글 난이도존 홈 타일은 S1~2 묶음 + S3~S24 + S25 OVER = 24칸(6×4). 실제 위치 계산은 S1·S2 그대로, 존 화면 상단 S1 / S2 전환.
check("single difficulty tiles merge only S1~2 for a 6×4 home grid and keep exact S1/S2 channel data",
  appSource.includes('singleItems.push({ key: "S1~2", label: "S1~2", count })')
  && appSource.includes('? setZone({ kind: "level", key: "S1", label: "S1~2", pair: ["S1", "S2"] })')
  && appSource.includes('className="zone-pair" role="group" aria-label="S1 / S2 전환"')
  && appSource.includes('inlineOver={key === side && side === "single"}')
  && appSource.includes('(inlineOver ? "long-inline" : "span2")')
  && stylesSource.includes(".zone-grid.names button.long-inline strong") && stylesSource.includes(".zone-pair button.active"));
// 10-16 «위치 근거는 유저들한테 중요하지 않아 빼» — 근거는 자료에만 남고 곡 화면에는 안 나온다.
check("song details hide the evidence panel", !appSource.includes("<EvidencePanel") && !appSource.includes("확인 정도"));
const s17 = contract.finder.levelSongs.S17;
check("level positions preserve RANDOM slot", s17[0].f.all === 2 && contract.navIndex.levelTotals.S17.all === Math.max(...s17.map((row) => row.f.all)));
// 10-16 사용자 «첫 곡과 마지막 곡은 … 기기 화면 번호 그대로 … 이건 빼» — 설명 문구 없이 번호만.
check("song detail has no screen-number explainer", !appSource.includes("난이도존 1번은 RANDOM") && appSource.includes("onOpenZone={openZoneFromSong}"));
// 10-16 사용자 «새로고침해도 노말·프리미엄·하트 개수 유지» — 저장값이 없을 때만 노말 4하트.
check("default credit is normal four hearts", appSource.includes(': "normal"; } catch { return "normal"; }') && appSource.includes("catch { return MODE_MAX.normal; }") && appSource.includes("localStorage.setItem(CREDIT_KEY, creditMode)"));
// 10-16 «S19 프리미엄 3하트 총 152곡인데 왜 곡수가 안맞지» — 프리미엄은 하트가 줄어도 p_* 조건(프리미엄 전용곡 유지)을 쓴다.
check("hearts derive available song filter", appSource.includes('if (hearts >= 4) return mode === "premium" ? "all" : "normal"') && appSource.includes('const premium = mode === "premium" ? "p_" : ""') && appSource.includes('return `${premium}onlyshort`') && dataSource.includes("addPremiumPositions(contract)"));
check("zone and song routes use compact groups", !appSource.includes('className="zone-tabs"') && appSource.includes('[side, "series", "category"]') && appSource.includes('className="side-toggle"') && appSource.includes('className="route-groups"') && appSource.includes('{ label: "싱글"') && appSource.includes('{ label: "카테고리"'));
check("category tab includes arcade and special channels", appSource.includes("finder.catSongs[tile.name]") && appSource.includes("finder.channelSongs[channelKey]") && appSource.includes('title: "카테고리"'));
check("one heart does not fall back to all songs", appSource.includes("return set[filter]") && !appSource.includes("set.onlyshort"));
check("filtered positions never fall back to premium all", appSource.includes("return set[filter]") && !appSource.includes("set[filter] ?? set.all"));
check("premium-only song explains normal unavailability", appSource.includes('title={filter === "normal" ? "노말 이용 불가"') && appSource.includes("프리미엄 크레딧에서만"));
check("premium-only song cannot leak through static categories", appSource.includes("titleSeries?.pos.all && !pos(titleSeries.pos, filter)") && !contract.navIndex.series["콰투오룩스"].pos.normal);
check("NEW TUNES mirrors latest series", contract.finder.categoryMirrors?.["NEW TUNES"] === "PHOENIX 2" && appSource.includes("finder.categoryMirrors"));
const p2 = contract.finder.seriesSongs["PHOENIX 2"];
const expectedP2 = (filter) => p2.filter((entry) => entry.f[filter]).map((entry) => `${entry.f[filter]}:${entry.t}`);
// 2026-12-24 version 1.04.0: the 48-entry series excludes four RISE-linked songs.
check("NEW TUNES normal equals PHOENIX 2 normal", expectedP2("normal").length === 41 && expectedP2("normal").at(-1) === "41:시노노메");
check("NEW TUNES premium equals PHOENIX 2 premium", expectedP2("all").length === 48 && expectedP2("all").at(-1) === "48:온슬롯");
check("S17 photographed normal anchor matches refreshed data", contract.navIndex.levels["아클루오이아스|S17"]?.normal === 159 && contract.navIndex.levelTotals.S17?.normal === 185);
const riseLinked = ["무제", "타임 원더러", "화이트메어", "이글 스트라이크"];
check("RISE linked charts remain registered without ordinary level fallback", riseLinked.every(t => contract.navIndex.chartsOf[t]?.length && !contract.navIndex.series[t] &&
  !Object.keys(contract.navIndex.levels).some(k => k.startsWith(t+"|")) && !Object.values(contract.finder.levelSongs).some(rows => rows.some(row => row.t===t))));
check("premium cabinet photo anchors reconcile exactly", contract.navIndex.levels["요그 소토스|S17"]?.all===60 &&
  contract.navIndex.levelTotals.S17.all===187 && contract.navIndex.levels["진공|S19"]?.all===79 && contract.navIndex.levelTotals.S19.all===155);
check("genuine premium charts remain registered", contract.navIndex.levels["온슬롯|S17"]?.all>0 &&
  contract.navIndex.levels["피살리스|S19"]?.all>0 && contract.navIndex.levels["콰투오룩스|S19"]?.all>0);
check("Imagination full registered chart set preserved", contract.navIndex.chartsOf["이미지네이션"].join(",")==="S12,S15,S18,S19,D17,D21");
check("locationsFor applies heart filter to static categories", appSource.includes("const filtered = categoryEntries(contract, category.tile, filter)") && appSource.includes("position: hit.position, total: hit.total"));
// 공개 안전 메타 확장: estimated · chartMeta · 최단 이동 배지 (3D 뷰어 링크 제거)
check("public estimated positions present and clean",
  Array.isArray(contract.finder.estimated?.series) && contract.finder.estimated.series.length === 0
  && typeof contract.finder.estimated?.levels === "object" && Object.keys(contract.finder.estimated.levels).length > 0);
const metaEntries = Object.values(contract.finder.chartMeta ?? {}).flatMap((songMeta) => Object.values(songMeta));
check("public chartMeta has const5key, twistTags, and twistSec",
  metaEntries.length > 0
  && metaEntries.some((m) => typeof m.const5key === "number")
  && metaEntries.some((m) => Array.isArray(m.twistTags) && m.twistTags.length > 0)
  && metaEntries.some((m) => typeof m.twistSec === "number" && m.twistSec >= 0));
// 채보 성향 태그 — Pump-It-Up joined_charts.csv 의 5key 태그(tagsKo, 가중치 0.5 이상)를 기존 687곡·채보에만 병합.
// 일반 «틀기»·«체중이동» 은 빼고, 노스텔지어는 S20 겹발·롱잡·폭타 / S14 고속 / D21 겹발·롱잡·점프 / S3 없음.
const nostalgiaMeta = contract.finder.chartMeta?.["노스텔지어"];
check("public chartMeta carries curated 5key trait tags",
  metaEntries.some((m) => Array.isArray(m.tags) && m.tags.length > 0)
  && nostalgiaMeta?.S20?.tags?.join(",") === "겹발,롱잡,폭타"
  && nostalgiaMeta?.S14?.tags?.join(",") === "고속"
  && nostalgiaMeta?.D21?.tags?.join(",") === "겹발,롱잡,점프"
  && nostalgiaMeta?.S3?.tags === undefined && nostalgiaMeta?.S5?.tags === undefined
  && metaEntries.every((m) => (m.tags ?? []).every((tag) => tag !== "틀기" && tag !== "체중이동")));
// 첫 틀기 시각(twistSec)은 대부분 0:06~0:08 이라 실전 변별력이 없어 칩에서 뺐다.
// 칩에는 모양 태그 + 성향 태그를 최대 3개만 보여 준다.
check("combined chart cards show trait tags and hide the first-twist time",
  typesSource.includes("tags?: string[]")
  && appSource.includes("meta?.tags") && appSource.includes("allTags") && appSource.includes('className="chart-tags36"')
  && !appSource.includes("tw-sec") && !appSource.includes("formatTwistSec") && !appSource.includes("TWIST_SEC"));
check("standalone finder keeps absolute location and estimated badges without redundant distance",
  appSource.includes("function ringMove") && !appSource.includes("ringMove(1,") && !appSource.includes("move-badge") && appSource.includes("추정 위치")
  && !appSource.includes("viewerDeepLink") && !appSource.includes("stage.html") && !appSource.includes('className="p3d"'));
check("sparse category positions stay absolute", appSource.includes("function categoryEntries") && appSource.includes("position: category.pos") && appSource.includes("곳 확인 · 전체"));
check("difficulty browser uses physical folded channels", appSource.includes('finder.subs["DIFFICULTY ZONE SINGLE"]') && appSource.includes("function levelLabel") && appSource.includes("seenLevelChannels"));
const physicalLevels = new Set([
  ...(contract.finder.subs["DIFFICULTY ZONE SINGLE"] ?? []),
  ...(contract.finder.subs["DIFFICULTY ZONE DOUBLE"] ?? []),
]);
const exposedLevels = Object.keys(contract.finder.levelSongs);
check("finder exposes only physical difficulty channels", exposedLevels.length === physicalLevels.size && exposedLevels.every((level) => physicalLevels.has(level)) && !contract.finder.levelSongs.S26 && !contract.finder.levelSongs.D28);
check("search results fold chart aliases into OVER labels", appSource.includes("function chartLabels") && appSource.includes("levelLabel(folds[chart] ?? chart, folds)"));
check("typing from any tab opens search results", appSource.includes('if (value.trim()) setTab("search")'));
// 10-16 «화면이 아래로 스크롤되네 … 맨 위로 스크롤 땡기는게 더 나아보이고» — 곡을 열면 맨 위로.
check("song selection scrolls to top", appSource.includes('window.scrollTo({ top: 0, behavior: "instant" })'));
check("search box sits under hearts and is a search field", appSource.indexOf("<CreditControl") < appSource.indexOf("<SearchBox ref") && appSource.includes('type="search"') && !appSource.includes("scrollToSearchSoon"));  // 10-16 «검색은 스크롤 안나오게» — 검색 묶음이 고정이라 입력 때 화면을 굴리지 않는다
check("search results start without a count header", !appSource.includes("곡을 가까운 순서로 찾았어"));
check("basic mode lists 33 official songs", contract.finder.modeSongs?.["베이직 모드"]?.length === 33 && contract.finder.modeSongs["베이직 모드"][0] === "고민중독" && contract.finder.modeSongs["베이직 모드"].every((title) => titles0.has(title)));
check("online matching lists 16 level bands without songs", contract.finder.modeRows?.["온라인 매칭"]?.length === 16 && contract.finder.modeRows["온라인 매칭"][15] === "더블 27 OVER");
check("leaving song detail clears shared URL state", appSource.includes('url.searchParams.delete("song")') && appSource.includes('if (next !== "search") clearSongFromUrl()'));
check("browser back restores search state", appSource.includes('history.pushState({ songZone: fromZone ? zone : null, returnZone: true }, "", `?song=${encodeURIComponent(title)}`)') && appSource.includes('window.addEventListener("popstate", restoreUrlState)'));
check("explicit detail search synchronously commits and focuses the editable field", appSource.includes("flushSync(() => setOverlayQuery(initial))") && appSource.includes('.detail-search-sheet input")?.focus({ preventScroll: true })'));
check("suggestions are described as private", feedbackSource.includes("건의 내용은 공개되지 않습니다") && feedbackSource.includes("관리자만 확인"));
check("short suggestions can be submitted immediately", feedbackSource.includes("짧게 적어도 됩니다") && !feedbackSource.includes("minLength={10}") && !feedbackSource.includes("openedAt"));
check("admin retries eventually consistent suggestion list", feedbackSource.includes("attempt < 3") && feedbackSource.includes("새 건의 반영을 확인하고 있습니다"));
check("private inbox supports done and delete", feedbackSource.includes('status === "open" ? "done" : "open"') && feedbackSource.includes('method: "DELETE"'));
check("daily reminder omits suggestion body", reminderSource.includes("새로 확인할 건의") && !reminderSource.includes("blob.message"));
check("Discord delivery controls are removed from the admin screen", !feedbackSource.includes("Discord 알림 테스트") && reminderSource.includes('const adminRead = request.method === "GET" && isAdmin(request)'));
const discordSource = await readFile(resolve("api/_lib/discord.js"), "utf8");
const vercelConfig = JSON.parse(await readFile(resolve("vercel.json"), "utf8"));
check("Discord delivery is disabled and reminder cron retired, notice watcher remains", discordSource.includes("DISCORD_NOTIFICATIONS_ENABLED = false") && !vercelConfig.crons.some(c => c.path === "/api/suggestion-reminder") && vercelConfig.crons.some(c => c.path === "/api/notice-watch"));
// 공유 링크가 크레딧 상태를 들고 오고(세션 오버라이드), 기기 저장값은 덮어쓰지 않는다.
check("deep links carry credit state without overwriting saved settings",
  appSource.includes("function readCreditLink") && appSource.includes('params.get("mode")') && appSource.includes('params.get("hearts")')
  && appSource.includes("if (creditOverride.current) return;") && appSource.includes('shared.set("mode", mode)') && appSource.includes('shared.set("hearts", String(hearts))'));
// 구간확정 등급 카테고리 칸(러브 이즈 어 데인저 존 2 ORIGINAL 등)도 추정으로 표시한다.
check("inferred evidence grade categories show the estimate badge",
  appSource.includes("function isInferredGrade") && appSource.includes("isInferredGrade(row.src)")
  && (contract.navIndex.cats["러브 이즈 어 데인저 존 2 (Try To B.P.M)"] ?? []).some((row) => row.tile === "ORIGINAL" && row.src === "구간확정"));
// 위치 조회 캐시 — 카드마다 570곡 스캔을 되풀이하지 않는다.
check("location lookups are cached per contract and filter",
  appSource.includes("const contractIndex = new WeakMap") && appSource.includes("function warmCategoryIndex") && appSource.includes("index.locations.get(cacheKey)")
  && appSource.includes("requestIdleCallback") && appSource.includes('rankTitles("노"'));
// 오프라인 껍데기: 매니페스트·아이콘·서비스 워커 등록, nav_search 는 지연 스크립트.
const indexHtml = await readFile(resolve("index.html"), "utf8");
const mainSource = await readFile(resolve("src/main.tsx"), "utf8");
const swSource = await readFile(resolve("public/sw.js"), "utf8");
const manifest = JSON.parse(await readFile(resolve("public/manifest.webmanifest"), "utf8"));
check("pwa manifest links icons and service worker registers",
  indexHtml.includes('rel="manifest"') && indexHtml.includes("/manifest.webmanifest") && indexHtml.includes('src="/data/nav_search.js" defer')
  && mainSource.includes("serviceWorker.register") && manifest.icons.length >= 3 && manifest.start_url === "/" && manifest.display === "standalone");
check("service worker keeps html network-first and cleans old caches",
  swSource.includes('request.mode === "navigate"') && swSource.includes('keys.filter((key) => key.startsWith("pzf-") && key !== CACHE)') && swSource.includes("/assets/") && swSource.includes("/data/"));
// 11-14 주인 «갱신된 거고 예전 버전이면 강제 새로고침 좀 하게 해 달라» — sw.js 가 HTML·current.json 을 no-store 네트워크 우선으로 받고, 새 워커가 뜨면 화면이 한 번 자동 새로고침한다.
check("service worker fetches html and current.json fresh (no-store) and skips waiting",
  swSource.includes('cache: "no-store"') && swSource.includes("HASHED_CONTRACT") && swSource.includes("/data/current.json")
  && swSource.includes("self.skipWaiting()") && swSource.includes("self.clients.claim()") && swSource.includes("SW_VERSION")
  && mainSource.includes('"controllerchange"') && mainSource.includes("reloaded") && mainSource.includes("updatefound")
  && mainSource.includes("reg.update()"));
// 11-14 skill_tags.csv 의 «달리기» 35건 매칭(정확 일치) — 3개가 꽉 찬 22건은 3번째를 바꾸지 않고, 자리 있는 13건에만 맨 뒤에 붙였다.
check("run tags merged only where a slot was free (13 added, full triples untouched)",
  contract.finder.chartMeta["설탕음모론"]?.D20?.tags?.join(",") === "체력,폭타,달리기"
  && contract.finder.chartMeta["호랑풍류가"]?.D22?.tags?.join(",") === "하프,달리기"
  && contract.finder.chartMeta["바로크 바이러스"]?.D21?.tags?.join(",") === "달리기"
  && contract.finder.chartMeta["유포리아닉"]?.S19?.tags?.join(",") === "체력,겹발,달리기"
  && contract.finder.chartMeta["유포리아닉"]?.D18?.tags?.join(",") === "폭타,체력,하프"
  && contract.finder.chartMeta["고민중독"]?.S20?.tags?.join(",") === "체력,떨기,폭타"
  && metaEntries.filter((m) => (m.tags ?? []).includes("달리기")).length === 13
  && metaEntries.every((m) => (m.tags ?? []).length <= 3));
// 코옵(C2~C5) — 채보별 난이도존 위치(navIndex.levels 의 C*)는 없고, CO-OP 채널 135칸(finder.coopSongs)만 있다.
check("co-op uses the CO-OP channel list and never invents C-zone positions",
  (contract.finder.coopSongs ?? []).length === 135
  && contract.finder.coopSongs.find((c) => c.t === "8 6")?.n === 106
  && contract.navIndex.chartsOf["8 6"].includes("C2")
  && !Object.keys(contract.navIndex.levels).some((key) => /\|C\d/.test(key))
  && appSource.includes("function coopFor") && appSource.includes('{ label: "CO-OP"') && appSource.includes("위치 미집계")
  && appSource.includes("coopSongs") && appSource.includes("peopleSrc !== undefined"));
check("co-op chips are amber in both themes and detail level rows are a compact 2-col grid",
  stylesSource.includes("--coop:") && stylesSource.includes('data-mode="C"') && stylesSource.includes('chart-card36[data-mode="C"]')
  && stylesSource.includes(".route-options.level-grid") && stylesSource.includes("repeat(2, minmax(0, 1fr))")
  && appSource.includes("level-grid") && appSource.includes("detail-credit-chip"));

// [플레이 완료] 하트 공식 — 정본은 Pump-It-Up/_modding/scripts/nav_cost.js 의 COST_OF · spend().
//   숏컷 1 · 아케이드 2 · 리믹스 3 · 풀송 4 — 코드의 COST_OF 와 계약의 채널 분류가 같은지 확인한다.
const channelKind = (title) => contract.navIndex.channel[title]?.kind;
const channelKinds = Object.values(contract.navIndex.channel).map((row) => row.kind);
check("play-done heart cost uses the canonical COST_OF (shortcut 1 · arcade 2 · remix 3 · full song 4)",
  appSource.includes('const COST_OF: Record<string, number> = { "숏컷": 1, "아케이드": 2, "리믹스": 3, "풀송": 4 };')
  && appSource.includes("function spend(tokens: number, kind: string, rankOk = true): number")
  && appSource.includes("function songKind(contract: PublicContract, title: string): string")
  && channelKind("유포리아닉 - SHORT CUT -") === "숏컷"
  && channelKind("패러독스") === "리믹스"
  && channelKind("굿 나이트 - FULL SONG -") === "풀송"
  && channelKind("노스텔지어") === undefined
  && channelKinds.length === 117 && channelKinds.every((kind) => ["숏컷", "리믹스", "풀송"].includes(kind)));
// 빌드 차단 불변식 — App.tsx 의 COST_OF · spend() 를 그대로 떼어 실행해 정본 nav_cost.js 의 검증 예시와 견준다.
//   노말 아케이드 4→3→2→0(3곡) · 프리미엄 아케이드 6→5→4→3→2→0(5곡) · 풀송 4→2 · 리믹스 3→1.
const costOfLiteral = appSource.match(/const COST_OF: Record<string, number> = (\{ "숏컷": 1, "아케이드": 2, "리믹스": 3, "풀송": 4 \});/)?.[1];
const spendBody = appSource.match(/function spend\(tokens: number, kind: string, rankOk = true\): number \{([\s\S]*?)\n\}/)?.[1];
const spendFn = costOfLiteral && spendBody ? new Function("tokens", "kind", "rankOk", `const COST_OF = ${costOfLiteral};${spendBody}`) : null;
const spendCases = [
  [4, "아케이드", 3], [3, "아케이드", 2], [2, "아케이드", 0],
  [6, "아케이드", 5], [5, "아케이드", 4],
  [4, "풀송", 2], [3, "리믹스", 1], [4, "리믹스", 2], [4, "숏컷", 3], [1, "숏컷", 0],
];
check("nav_cost spend() invariants: arcade 4→3→2→0 · 6→5→4→3→2→0 · full 4→2 · remix 3→1 · shortcut 4→3",
  !!spendFn && spendCases.every(([tokens, kind, expected]) => spendFn(tokens, kind) === expected)
  && spendFn(4, "아케이드", false) === 2 && spendFn(4, "풀송", false) === 0);
// [플레이 완료] 로비 방출(eject) — 정본 nav_cost.js 의 CHAN_NEED · eject() 를 그대로 떼어 실행해 견준다.
//   못 쓰는 채널(풀송 4 · 리믹스 3 · 숏컷 1) 안에 두지 않고 로비로 방출 · 하트 1개면 숏컷 채널 밖에서는 방출 · 검색 결과·리셋은 그대로.
const chanNeedLiteral = appSource.match(/const CHAN_NEED: Record<string, number> = (\{ "숏컷": 1, "리믹스": 3, "풀송": 4 \});/)?.[1];
const ejectBody = appSource.match(/function ejectKind\(zone: \{ kind: string; key: string \} \| null, remaining: number, returnZone: boolean\): EjectKind \{([\s\S]*?)\n\}/)?.[1];
const ejectFn = chanNeedLiteral && ejectBody ? new Function("zone", "remaining", "returnZone", `const CHAN_NEED = ${chanNeedLiteral};${ejectBody}`) : null;
const chan = (kind, key) => ({ kind, key });
const ejectCases = [
  [chan("channel", "풀송"), 2, true, "channel"], [chan("channel", "풀송"), 3, true, "channel"], [chan("channel", "풀송"), 4, true, null],
  [chan("channel", "리믹스"), 1, true, "shortcut"], [chan("channel", "리믹스"), 2, true, "channel"], [chan("channel", "리믹스"), 3, true, null],
  [chan("channel", "숏컷"), 1, true, null], [chan("channel", "숏컷"), 0, true, null],
  [chan("level", "S20"), 1, true, "shortcut"], [chan("series", "XX"), 1, true, "shortcut"], [chan("category", "K-POP"), 1, true, "shortcut"],
  [chan("level", "S20"), 2, true, null], [null, 1, true, "shortcut"], [null, 1, false, "shortcut"],
  [chan("channel", "풀송"), 2, false, null], [chan("channel", "풀송"), 0, true, null],
];
const chanNeedObj = chanNeedLiteral ? JSON.parse(chanNeedLiteral) : {};
const costOfObj = costOfLiteral ? JSON.parse(costOfLiteral) : {};
check("nav_cost eject() invariants: FULL SONG/REMIX eject below CHAN_NEED · one heart forces SHORT CUT even outside a zone · reset stays",
  !!ejectFn && ejectCases.every(([zone, remaining, returnZone, expected]) => ejectFn(zone, remaining, returnZone) === expected)
  && Object.keys(chanNeedObj).sort().join(",") === [...new Set(channelKinds)].sort().join(",")
  && chanNeedObj["숏컷"] === costOfObj["숏컷"] && chanNeedObj["리믹스"] === costOfObj["리믹스"] && chanNeedObj["풀송"] === costOfObj["풀송"]);
check("play-done eject returns to the lobby with the shortage toast and keeps the zone entry for undo",
  appSource.includes("const eject = ejectKind(songZone, remaining, returnZone);")
  && appSource.includes("ejectPending.current = true;")
  && appSource.includes("if (ejectPending.current) {")
  && appSource.includes("\" · 하트가 부족해 홈으로 돌아왔어요\"")
  && appSource.includes("\" · 하트가 1개 남아 숏컷 채널만 고를 수 있어요\"")
  && appSource.includes("const ejectNote = reset ? \"\"")
  && appSource.includes("setZoneMark(null);") && appSource.includes("setSongZone(null);"));
// 1탭 spend() 차감 → 0이면 자동 리셋(노말 4/4 · 프리미엄 6/6) → «< 결과로» 복귀 → 4초 «되돌리기 ↶» (기기 저장만, 서버 호출 없음).
//   버튼 문구는 «♥4 → ♥3» / 리셋은 «♥2 → 크레딧 완료» + «A 이상 기준» 보조 문구·툴팁.
check("play-done deducts with spend(), resets the credit at zero, returns to results, and keeps a 4s undo toast locally",
  appSource.includes("function completePlay(title: string)") && appSource.includes("function undoPlayDone()")
  && appSource.includes("const PLAY_UNDO_MS = 4000;") && appSource.includes("const remaining = spend(hearts, kind);")
  && appSource.includes("const playAfter = spend(hearts, playKind);")
  && appSource.includes("const reset = remaining <= 0;") && appSource.includes("const next = reset ? max : remaining;")
  && appSource.includes('`크레딧 완료! ♥${hearts} → 새 크레딧 ♥${next}/${max}`')
  && appSource.includes('`«${title}» 플레이 완료 · ♥${hearts} → ♥${next}${ejectNote}`')
  && appSource.includes('`♥${hearts} → 크레딧 완료 · A 이상 기준`') && appSource.includes('`♥${hearts} → ♥${playAfter} · A 이상 기준`')
  && appSource.includes("A 이상(랭크 성공) 기준") && appSource.includes("되돌리기 ↶")
  && appSource.includes("if (returnZone) { history.back(); return; }")
  && appSource.includes("creditOverride.current = false;") && appSource.includes("history.pushState(snapshot.state, \"\", snapshot.url)")
  && appSource.includes('className="play-done-button"') && appSource.includes('onPlayDone={completePlay}')
  && !appSource.includes("hearts - playCost") && !appSource.includes("PLAY_COST") && !appSource.includes("ARCADE_COST")
  && stylesSource.includes(".play-toast") && stylesSource.includes(".play-done-button"));
check("service worker separates sealed builds and preserves the previous shell on partial update", swSource.includes('const SW_VERSION = "2026-12-29-verified-pair";') && swSource.includes('required33?.["/index.html"]') && swSource.includes("offline manifest absent") && swSource.includes("contractCacheFirst(request, url.pathname)") && swSource.includes("return verifiedPrevious;"));
// 2026-12-28 «최근 찾기» 검색창 바로 아래 한 줄(라벨 + 칩 가로 스크롤, 스크롤바 숨김) · 난이도존 위 · 기록 0개면 숨김.
const landingAt = appSource.indexOf("<SearchLanding onChoose={chooseTitle}");
check("recent strip sits right above the zone browser in one scrollable row",
  landingAt > 0 && landingAt < appSource.indexOf("<ZoneBrowser contract={contract} filter={filter} zone={null}")
  && appSource.includes('className="recent-strip"') && appSource.includes('className="recent-label"')
  && appSource.includes("{recent.length > 0 && <div className=\"recent-strip\">")
  && stylesSource.includes(".recent-strip { display: flex; flex-direction: row; flex-wrap: nowrap;")
  && stylesSource.includes(".recent-chips { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: nowrap;")
  && stylesSource.includes("overflow-x: auto") && stylesSource.includes("scrollbar-width: none")
  && stylesSource.includes(".recent-chips::-webkit-scrollbar { display: none; }"));
// 2026-12-28 «장식용인데 … 굳이지싶네» — 48px 격자는 다크·라이트 모두 빼고 민트·틸 방사형 빛만 남긴다.
const lightBg = stylesSource.match(/:root\[data-theme="light"\] body::before[\s\S]*?\n\}/)?.[0] ?? "";
check("backgrounds keep only mint/teal radial glows — the 48px grid is gone in both themes",
  lightBg.includes("radial-gradient(circle at 13% 2%, rgba(16, 152, 118, .24), transparent 29rem)")
  && lightBg.includes("radial-gradient(circle at 88% 12%, rgba(34, 116, 102, .20), transparent 26rem)")
  && !lightBg.includes("linear-gradient(rgba(16, 48, 42")
  && !stylesSource.includes("48px 48px")
  && stylesSource.includes(':root[data-theme="light"] .app-shell .hero::before')
  && stylesSource.includes("radial-gradient(circle at 13% 2%, rgba(36, 159, 125, .2), transparent 27rem)")
  && stylesSource.includes("--surface: #f8fbf9;") && stylesSource.includes("--surface-2: #ffffff;"));
// RULE_ROUTER.md — 주제별 정본으로 가는 한 장(≤50줄) 라우터이자 공개/비공개 경계 표.
const ruleRouter = await readFile(resolve("RULE_ROUTER.md"), "utf8").catch(() => "");
const ruleLines = ruleRouter.trimEnd().split("\n").length;
check("RULE_ROUTER.md routes to canonical sources in one page (<=50 lines, no private backlinks)",
  ruleLines > 0 && ruleLines <= 50
  && ruleRouter.includes("Pump-It-Up/_modding/scripts/nav_cost.js")
  && ruleRouter.includes("joined_charts.csv") && ruleRouter.includes("skill_tags.csv")
  && ruleRouter.includes("scripts/sync-site-data.mjs") && ruleRouter.includes("public/data/current.json")
  && ruleRouter.includes("public/sw.js") && ruleRouter.includes("SW_VERSION") && ruleRouter.includes("scripts/test-site.mjs")
  && !/예인|김용섭|pump-next-plan|https?:\/\//.test(ruleRouter));
check("RULE_ROUTER points to khal1234/naru PROJECT_MAP.md right under the title",
  ruleLines >= 3 && ruleRouter.split("\n")[0].startsWith("# RULE ROUTER")
  && ruleRouter.includes("> 저장소 간 정본 위치·공용 규칙·UI 검사기·재사용 자산은 먼저 khal1234/naru의 PROJECT_MAP.md를 확인한다."));

await import("../public/data/nav_search.js");
const search = globalThis.NAV_SEARCH;
check("search module schema", search?.schemaVersion === 1);
const titles = contract.songs.map((song) => song.title);
const first = (query) => search.rankTitles(query, titles)[0]?.title;
check("노 exact prefix", first("노") === "노스텔지어");
check("놋 pending consonant", first("놋") === "노스텔지어");
check("노ㅅ pending consonant", first("노ㅅ") === "노스텔지어");
check("네읻 typo", first("네읻") === "네이드 네이드");
check("punctuation fallback", first("클!")?.startsWith("클") === true);

console.log(`OK ${checks.length} checks · ${contract.contentHash.slice(0, 12)} · ${contract.songs.length}곡`);
