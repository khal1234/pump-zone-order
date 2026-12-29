import { del, get, list, put } from "@vercel/blob";
import { applyPatchesToContract } from "./apply-patches.js";
import { sendDiscordNotification } from "./discord.js";
import { parseNoticeWithGemini } from "./gemini.js";
import { appendOverridePatch, loadOverrides } from "./overrides.js";

const NOTICE_BASE_URL = "https://piugame.com/";
const NOTICE_LIST_URL = "https://piugame.com/phoenix2_notice?sca=update";
const NOTICE_STATE_KEY = "notice/state.json";

function defaultBlobClient() {
  return { get, put, list, del };
}

function collectSetCookies(response, jar) {
  const headers = response?.headers;
  if (!headers) return;
  const rawList = typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : (headers.get?.("set-cookie") ? [headers.get("set-cookie")] : []);
  for (const raw of rawList) {
    for (const part of String(raw || "").split(/,(?=\s*[^;=,\s]+=)/)) {
      const pair = part.split(";")[0]?.trim();
      if (!pair || !pair.includes("=")) continue;
      const idx = pair.indexOf("=");
      jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function fetchWithJar(url, jar, fetchImpl = fetch, maxRedirects = 5) {
  let current = url;
  for (let i = 0; i <= maxRedirects; i += 1) {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8",
    };
    const cookie = cookieHeader(jar);
    if (cookie) headers.Cookie = cookie;
    const response = await fetchImpl(current, { headers, redirect: "manual" });
    collectSetCookies(response, jar);
    if (response.status >= 300 && response.status < 400 && response.headers?.get?.("location")) {
      current = new URL(response.headers.get("location"), current).toString();
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${current}`);
    return await response.text();
  }
  throw new Error(`리다이렉트 한도 초과: ${url}`);
}

export function stripHtmlToLines(html) {
  const bodyMatch = String(html || "").match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const body = (bodyMatch ? bodyMatch[1] : String(html || ""))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"');
  return body
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function parseNoticeListHtml(html) {
  const seen = new Set();
  const items = [];
  const re = /wr_id=(\d+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    const wrId = Number(match[1]);
    if (!Number.isInteger(wrId) || seen.has(wrId)) continue;
    const title = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!title || title.length < 4) continue;
    seen.add(wrId);
    items.push({ wrId, title });
  }
  items.sort((a, b) => b.wrId - a.wrId);
  return items;
}

function normalizeCategory(raw) {
  const value = String(raw || "").trim().toUpperCase();
  if (value.includes("K-POP") || value.includes("KPOP")) return "K-POP";
  if (value.includes("ORIGINAL")) return "ORIGINAL";
  if (value.includes("WORLD")) return "WORLD MUSIC";
  if (value.includes("J-MUSIC") || value.includes("JMUSIC")) return "J-MUSIC";
  if (value.includes("XROSS")) return "XROSS";
  if (value.includes("R!SE") || value.includes("RISE")) return "RISE VOL.1";
  return String(raw || "").trim();
}

function parseCharts(raw) {
  return String(raw || "")
    .split(",")
    .map((item) => item.trim().toUpperCase())
    .filter((item) => /^(?:S\d+|D\d+|CO-OP\(X\d+\))$/.test(item));
}

export function parseUpdateNoticeHtml(html, wrId = null) {
  const lines = stripHtmlToLines(html);
  const titleLine = lines.find((line) => /PIU\s+PHOENIX\s*2.*업데이트/i.test(line)) || "";
  const dateMatch = lines.join("\n").match(/작성일\s*:\s*(\d{4}-\d{2}-\d{2})/);
  const date = dateMatch ? dateMatch[1] : null;

  const newSongs = [];
  const riseArcadeSongs = [];
  let section = "";
  let inRiseVol1Arcade = false;
  let currentSong = null;

  const flushSong = () => {
    if (currentSong && currentSong.title) {
      newSongs.push(currentSong);
    }
    currentSong = null;
  };

  for (const line of lines) {
    if (/^1\.\s*신곡\s*업데이트/i.test(line)) {
      flushSong();
      section = "new_songs";
      inRiseVol1Arcade = false;
      continue;
    }
    if (/^2\.\s*STEAM\s*LINK.*RISE.*아케이드/i.test(line)) {
      flushSong();
      section = "rise_arcade";
      inRiseVol1Arcade = true;
      continue;
    }
    if (/^[3-9]\.\s*/.test(line) || /^감사합니다\.?$/.test(line)) {
      flushSong();
      section = "other";
      inRiseVol1Arcade = false;
      continue;
    }

    if (section === "new_songs") {
      const titleMatch = line.match(/^\d+\)\s*타이틀\s*:\s*(.+)$/);
      if (titleMatch) {
        flushSong();
        currentSong = {
          title: titleMatch[1].trim(),
          artist: "",
          bpm: "",
          category: "",
          premiumOnly: false,
          charts: [],
        };
        continue;
      }
      if (!currentSong) continue;
      if (/프리미엄\s*모드\s*전용/.test(line)) {
        currentSong.premiumOnly = true;
        continue;
      }
      const artistMatch = line.match(/^아티스트\s*:\s*(.+)$/);
      if (artistMatch) { currentSong.artist = artistMatch[1].trim(); continue; }
      const bpmMatch = line.match(/^BPM\s*:\s*(.+)$/);
      if (bpmMatch) { currentSong.bpm = bpmMatch[1].trim(); continue; }
      const catMatch = line.match(/^카테고리\s*:\s*(.+)$/);
      if (catMatch) { currentSong.category = normalizeCategory(catMatch[1]); continue; }
      const diffMatch = line.match(/^난이도\s*:\s*(.+)$/);
      if (diffMatch) { currentSong.charts = parseCharts(diffMatch[1]); continue; }
    } else if (section === "rise_arcade" && inRiseVol1Arcade) {
      if (line.startsWith("-") && !line.startsWith("- (") && !line.startsWith("-(")) {
        const songTitle = line.slice(1).trim();
        if (songTitle && !/STEAM\s*LINK|ARCADE\s*MIX/i.test(songTitle)) {
          riseArcadeSongs.push(songTitle);
        }
      }
    }
  }
  flushSong();

  return { wrId, title: titleLine, date, newSongs, riseArcadeSongs };
}

export function buildNoticePatch(parsed, effectiveContract) {
  const existingTitles = new Set((effectiveContract.songs || []).map((song) => song.title));
  const navCats = effectiveContract.navIndex?.cats || {};
  const operations = [];

  for (const song of parsed.newSongs || []) {
    if (!song?.title || existingTitles.has(song.title)) continue;
    operations.push({
      op: "add_song",
      title: song.title,
      artist: song.artist || "",
      bpm: song.bpm || "",
      category: normalizeCategory(song.category),
      seriesZone: "PHOENIX 2",
      premiumOnly: Boolean(song.premiumOnly),
      charts: Array.isArray(song.charts) ? song.charts : [],
      certainty: "estimated",
    });
  }

  for (const riseTitle of parsed.riseArcadeSongs || []) {
    if (!riseTitle) continue;
    const alreadyInRise = Boolean(navCats[riseTitle]?.some((row) => /^R[!I]SE VOL\.1$/i.test(row.tile)) || effectiveContract.finder?.pendingNoticePositions?.[riseTitle]?.steamLink);
    if (alreadyInRise) continue;
    operations.push({
      op: "add_song",
      title: riseTitle,
      category: "RISE VOL.1",
      premiumOnly: false,
      steamLink: true,
      charts: [],
      certainty: "estimated",
    });
  }

  if (!operations.length) return null;
  const newCount = operations.filter((op) => op.category !== "RISE VOL.1").length;
  const riseCount = operations.filter((op) => op.category === "RISE VOL.1").length;
  const summaryParts = [];
  if (newCount) summaryParts.push(`신곡 ${newCount}곡`);
  if (riseCount) summaryParts.push(`R!SE Vol.1 ${riseCount}곡`);
  return {
    kind: "notice_new_songs",
    source: "notice_cron",
    noticeWrId: parsed.wrId != null ? String(parsed.wrId) : undefined,
    confidence: 0.9,
    summary: `[공지 wr_id=${parsed.wrId ?? "?"}] ${parsed.title || "업데이트"} — ${summaryParts.join(" · ")} 선제 등록(순번 확인 대기)`,
    operations,
  };
}

async function readNoticeState(blobClient) {
  try {
    const result = await blobClient.get(NOTICE_STATE_KEY, { access: "private", useCache: false });
    if (!result?.stream) return null;
    return await new Response(result.stream).json();
  } catch {
    return null;
  }
}

export async function runNoticeWatch({
  contract,
  blobClient = defaultBlobClient(),
  fetchImpl = fetch,
  dryRun = false,
  useGeminiFallback = true,
} = {}) {
  const jar = new Map();
  await fetchWithJar(NOTICE_BASE_URL, jar, fetchImpl);
  const listHtml = await fetchWithJar(NOTICE_LIST_URL, jar, fetchImpl);
  const allItems = parseNoticeListHtml(listHtml);
  const p2Items = allItems.filter((item) => /PHOENIX\s*2.*업데이트/i.test(item.title));

  const state = (await readNoticeState(blobClient)) || {
    lastSeenWrId: 0,
    processedWrIds: [],
  };
  const processed = new Set(Array.isArray(state.processedWrIds) ? state.processedWrIds.map(Number) : []);

  let targets = p2Items.filter((item) => !processed.has(item.wrId));
  // 최초 실행 시 과거 공지 폭탄 방지: 계약 dataDate 이후 공지 또는 최신 1건만 확인한다.
  if (!state.lastSeenWrId && targets.length > 1) {
    targets = targets.slice(0, 1);
  }
  targets.sort((a, b) => a.wrId - b.wrId);

  const overridesDoc = await loadOverrides({ blobClient });
  let effective = applyPatchesToContract(contract, overridesDoc.patches).contract;
  const appliedPatches = [];
  const inspected = [];

  for (const item of targets) {
    const postUrl = `${NOTICE_LIST_URL}&wr_id=${item.wrId}`;
    const html = await fetchWithJar(postUrl, jar, fetchImpl);
    let parsed = parseUpdateNoticeHtml(html, item.wrId);
    if (!parsed.newSongs.length && !parsed.riseArcadeSongs.length && useGeminiFallback && process.env.GEMINI_API_KEY) {
      const text = stripHtmlToLines(html).join("\n");
      const gem = await parseNoticeWithGemini({ noticeTitle: item.title, noticeText: text, fetchImpl }).catch(() => null);
      if (gem && (gem.newSongs?.length || gem.riseArcadeSongs?.length)) {
        parsed = { ...parsed, newSongs: gem.newSongs || [], riseArcadeSongs: gem.riseArcadeSongs || [] };
      }
    }
    const isTooOld = Boolean(state.lastSeenWrId === 0 && parsed.date && contract.dataDate && parsed.date < contract.dataDate);
    const patch = isTooOld ? null : buildNoticePatch(parsed, effective);
    inspected.push({
      wrId: item.wrId,
      title: item.title,
      date: parsed.date,
      newSongsCount: parsed.newSongs.length,
      riseArcadeCount: parsed.riseArcadeSongs.length,
      patchOperations: patch ? patch.operations.length : 0,
      skippedOld: isTooOld,
    });
    if (patch && !dryRun) {
      const { patch: savedPatch } = await appendOverridePatch(patch, { blobClient });
      appliedPatches.push(savedPatch);
      effective = applyPatchesToContract(effective, [savedPatch]).contract;
      const lines = patch.operations.map((op) => `- ${op.title}${op.category ? ` [${op.category}]` : ""}${op.premiumOnly ? " (프리미엄 전용)" : ""}`).slice(0, 15);
      await sendDiscordNotification({
        username: "존 파인더 공지 감시",
        content: `🆕 **${parsed.title}** 감지 · **${patch.operations.length}건** 선제 등록(순번 확인 대기)\n${lines.join("\n")}\nhttps://pump-zone-order.vercel.app/?admin=feedback`,
        fetchImpl,
      });
    }
    processed.add(item.wrId);
  }

  const maxWrId = Math.max(state.lastSeenWrId || 0, ...p2Items.map((i) => i.wrId));
  if (!dryRun) {
    const nextState = {
      lastSeenWrId: maxWrId,
      processedWrIds: [...new Set([...processed, ...p2Items.map((i) => i.wrId)])].sort((a, b) => b - a).slice(0, 100),
      updatedAt: new Date().toISOString(),
    };
    await blobClient.put(NOTICE_STATE_KEY, JSON.stringify(nextState), {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  }

  return {
    ok: true,
    dryRun,
    checkedCount: inspected.length,
    appliedCount: appliedPatches.length,
    lastSeenWrId: maxWrId,
    inspected,
    appliedPatches: appliedPatches.map((p) => ({ id: p.id, summary: p.summary })),
  };
}
