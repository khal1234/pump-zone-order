import { randomUUID } from "node:crypto";
import { del, get, list, put } from "@vercel/blob";
import { isAdmin, json } from "./_auth.js";
import { loadServerContract, requestOrigin } from "./_lib/contract.js";
import { sendDiscordNotification } from "./_lib/discord.js";
import { analyzeCabinetPhoto } from "./_lib/gemini.js";
import {
  appendOverridePatch,
  checkAndConsumeAiQuota,
  loadOverrides,
} from "./_lib/overrides.js";
import { reconcilePhotoReport } from "./_lib/reconcile.js";

const PREFIX = "suggestions/";
const PHOTO_PREFIX = "suggestions/photos/";
const MAX_LENGTH = 800;
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const recent = new Map();
const MAX_OPEN = 300;          // 미처리 건의 상한 — 관리 목록(loadSuggestions limit 200)을 넘치기 전에 멈추되, 한 번 몰려도 정상 건의가 막히지 않을 만큼
const GLOBAL_GAP_MS = 10_000;  // 누가 보냈든 두 건 사이 최소 간격 — 사람이 글을 쓰는 데 10초보다 오래 걸린다

const MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function validPath(pathname) {
  return typeof pathname === "string" && /^suggestions\/(open|done)\/\d{13}-[0-9a-f-]{36}\.json$/.test(pathname);
}

function validPhotoPath(pathname) {
  return typeof pathname === "string" && /^suggestions\/photos\/\d{13}-[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/.test(pathname);
}

function parsePhotoDataUrl(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl) return null;
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return { error: "지원하지 않는 사진 형식입니다. JPEG, PNG, WebP만 올릴 수 있습니다." };
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const base64Data = match[2].replace(/\s+/g, "");
  const buffer = Buffer.from(base64Data, "base64");
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) {
    return { error: "사진 용량은 3MB 이하로 올려 주세요." };
  }
  return { mimeType, ext: MIME_TO_EXT[mimeType] || "jpg", base64Data, buffer };
}

async function readSuggestion(pathname) {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result?.stream) return null;
  return new Response(result.stream).json();
}

async function loadSuggestions() {
  const { blobs } = await list({ prefix: PREFIX, limit: 200 });
  const rows = await Promise.all(blobs.filter((blob) => validPath(blob.pathname)).map(async (blob) => ({ ...(await readSuggestion(blob.pathname)), pathname: blob.pathname })));
  return rows.filter((row) => row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function servePhoto(request, response, photoPath) {
  if (!isAdmin(request)) return json(response, 401, { ok: false, error: "관리자 로그인이 필요합니다." });
  if (!validPhotoPath(photoPath)) return json(response, 400, { ok: false, error: "잘못된 사진 경로입니다." });
  const result = await get(photoPath, { access: "private", useCache: false });
  if (!result?.stream) return json(response, 404, { ok: false, error: "사진을 찾지 못했습니다." });
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  const contentType = photoPath.endsWith(".png")
    ? "image/png"
    : photoPath.endsWith(".webp") ? "image/webp" : "image/jpeg";
  response.status(200)
    .setHeader("Content-Type", contentType)
    .setHeader("Cache-Control", "private, max-age=300")
    .send(bytes);
}

export async function createSuggestion(request, response, { listImpl = list, putImpl = put } = {}) {
  const body = typeof request.body === "string" ? JSON.parse(request.body || "{}") : (request.body || {});
  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  if (body.website) return json(response, 400, { ok: false, error: "건의를 접수하지 못했습니다." });

  const photoParsed = body.photoDataUrl ? parsePhotoDataUrl(body.photoDataUrl) : null;
  if (photoParsed?.error) return json(response, 400, { ok: false, error: photoParsed.error });

  const message = rawMessage || (photoParsed ? "기체 사진 오류 신고" : "");
  if (!message || message.length > MAX_LENGTH) return json(response, 400, { ok: false, error: "건의 내용을 1~800자로 적어 주세요." });
  if ((message.match(/https?:\/\//gi) || []).length > 2) return json(response, 400, { ok: false, error: "링크는 두 개까지만 넣을 수 있습니다." });

  const client = String(request.headers["x-forwarded-for"] || request.socket?.remoteAddress || "unknown").split(",")[0];
  if ((recent.get(client) || 0) > Date.now() - 60_000) return json(response, 429, { ok: false, error: "건의는 1분에 한 번 등록할 수 있습니다." });
  // 11-14 점검 — 위 Map 은 함수가 새로 뜨면 비어 도배를 못 막는다. 저장소에 남은 미처리 건의로 다시 잰다:
  //   미처리 MAX_OPEN 건이 차면 받지 않고, 마지막 건의가 GLOBAL_GAP_MS 안이면 누가 보냈든 잠깐 막는다(경로 앞 13자리가 접수 시각).
  const { blobs: open } = await listImpl({ prefix: `${PREFIX}open/`, limit: MAX_OPEN });
  if (open.length >= MAX_OPEN) return json(response, 429, { ok: false, error: "건의함이 가득 찼습니다. 나중에 다시 보내 주세요." });
  const newest = Math.max(0, ...open.map((blob) => Number(blob.pathname.split("/").at(-1).slice(0, 13)) || 0));
  if (newest > Date.now() - GLOBAL_GAP_MS) return json(response, 429, { ok: false, error: "잠시 뒤 다시 보내 주세요." });
  recent.set(client, Date.now());

  const nowTs = Date.now();
  const createdAt = new Date(nowTs).toISOString();
  const id = randomUUID();

  let photoPath = null;
  if (photoParsed) {
    photoPath = `${PHOTO_PREFIX}${nowTs}-${id}.${photoParsed.ext}`;
    await putImpl(photoPath, photoParsed.buffer, {
      access: "private",
      contentType: photoParsed.mimeType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  }

  let status = "open";
  let aiMeta = null;

  if (photoParsed) {
    if (!process.env.GEMINI_API_KEY) {
      aiMeta = { decision: "skipped", reason: "AI 키가 아직 연결되지 않아 관리자 확인 대기열로 접수했습니다." };
    } else {
      const quota = await checkAndConsumeAiQuota(client);
      if (!quota.allowed) {
        aiMeta = { decision: "skipped", reason: quota.reason };
      } else {
        try {
          const [extraction, contract, overridesDoc] = await Promise.all([
            analyzeCabinetPhoto({
              base64Data: photoParsed.base64Data,
              mimeType: photoParsed.mimeType,
            }),
            loadServerContract({ origin: requestOrigin(request) }),
            loadOverrides(),
          ]);
          const result = reconcilePhotoReport({
            extraction,
            contract,
            activePatches: overridesDoc.patches,
            userNote: rawMessage,
          });
          if (result.decision === "auto_applied" && result.patch) {
            const { patch } = await appendOverridePatch({
              ...result.patch,
              suggestionId: id,
            });
            status = "done";
            aiMeta = {
              decision: "auto_applied",
              summary: result.summary,
              confidence: result.confidence,
              patchId: patch.id,
            };
            await sendDiscordNotification({
              username: "존 파인더 AI",
              content: `✅ **사진 신고 자동 반영 완료**\n${result.summary} (신뢰도 ${(Number(result.confidence || 0) * 100).toFixed(0)}%)\n되돌리기·확인: https://pump-zone-order.vercel.app/?admin=feedback`,
            });
          } else if (result.decision === "already_accurate") {
            status = "done";
            aiMeta = {
              decision: "already_accurate",
              summary: result.summary,
              confidence: result.confidence,
            };
          } else {
            aiMeta = {
              decision: "pending_review",
              summary: result.summary,
              reason: result.reason,
              confidence: result.confidence,
              proposedPatch: result.proposedPatch || null,
            };
            await sendDiscordNotification({
              username: "존 파인더 AI",
              content: `🔍 **사진 신고 관리자 검토 필요**\n${result.summary}\n사유: ${result.reason}\nhttps://pump-zone-order.vercel.app/?admin=feedback`,
            });
          }
        } catch (error) {
          console.error("ai photo analysis failed", error);
          const rawErr = error instanceof Error ? `${error.name}:${error.message}` : String(error);
          aiMeta = {
            decision: "skipped",
            reason: "AI 판독 중 오류가 발생해 관리자 확인 대기열로 접수했습니다.",
            error: rawErr.replace(/AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]+/g, "<REDACTED>").slice(0, 160),
          };
        }
      }
    }
  }

  const record = {
    id,
    message,
    createdAt,
    status,
    ...(photoPath ? { photoPath } : {}),
    ...(aiMeta ? {
      aiDecision: aiMeta.decision,
      aiSummary: aiMeta.summary || undefined,
      aiReason: aiMeta.reason || undefined,
      aiError: aiMeta.error || undefined,
      aiConfidence: aiMeta.confidence,
      patchId: aiMeta.patchId || undefined,
      proposedPatch: aiMeta.proposedPatch || undefined,
    } : {}),
  };

  const pathname = `${PREFIX}${status}/${nowTs}-${id}.json`;
  await putImpl(pathname, JSON.stringify(record), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });

  // 익명 응답에는 LLM이 읽은 미검증 문자열(rawTitle 등)을 반사하지 않는다(상세 내역은 관리자 전용 Blob에만 저장).
  const publicAi = aiMeta ? {
    decision: aiMeta.decision,
    summary: (aiMeta.decision === "auto_applied" || aiMeta.decision === "already_accurate") ? (aiMeta.summary || null) : null,
    reason: aiMeta.decision === "pending_review"
      ? "자동 반영 기준에 미치지 못해 관리자 확인 대기열로 접수했습니다."
      : (aiMeta.decision === "skipped" ? (aiMeta.reason || null) : null),
    patchId: aiMeta.decision === "auto_applied" ? (aiMeta.patchId || null) : null,
  } : null;

  return json(response, 201, {
    ok: true,
    ...(publicAi ? { ai: publicAi } : {}),
  });
}

async function updateSuggestion(request, response) {
  if (!isAdmin(request)) return json(response, 401, { ok: false, error: "관리자 로그인이 필요합니다." });
  const { pathname, status } = request.body || {};
  if (!validPath(pathname) || !["open", "done"].includes(status)) return json(response, 400, { ok: false, error: "잘못된 건의 상태입니다." });
  const row = await readSuggestion(pathname);
  if (!row) return json(response, 404, { ok: false, error: "건의를 찾지 못했습니다." });
  const nextPath = `${PREFIX}${status}/${pathname.split("/").at(-1)}`;
  await put(nextPath, JSON.stringify({ ...row, status, updatedAt: new Date().toISOString() }), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });
  if (nextPath !== pathname) await del(pathname);
  return json(response, 200, { ok: true });
}

export default async function handler(request, response) {
  try {
    if (request.method === "POST") return await createSuggestion(request, response);
    if (request.method === "GET") {
      const url = new URL(request.url || "/api/suggestions", "http://localhost");
      const photoParam = url.searchParams.get("photo");
      if (photoParam) return await servePhoto(request, response, photoParam);
      if (!isAdmin(request)) return json(response, 401, { ok: false, error: "관리자 로그인이 필요합니다." });
      return json(response, 200, { ok: true, suggestions: await loadSuggestions() });
    }
    if (request.method === "PATCH") return await updateSuggestion(request, response);
    if (request.method === "DELETE") {
      if (!isAdmin(request)) return json(response, 401, { ok: false, error: "관리자 로그인이 필요합니다." });
      const pathname = request.body?.pathname;
      if (!validPath(pathname)) return json(response, 400, { ok: false, error: "잘못된 건의 경로입니다." });
      const row = await readSuggestion(pathname).catch(() => null);
      await del(pathname);
      if (row?.photoPath && validPhotoPath(row.photoPath)) {
        await del(row.photoPath).catch(() => {});
      }
      return json(response, 200, { ok: true });
    }
    return json(response, 405, { ok: false, error: "지원하지 않는 요청입니다." });
  } catch (error) {
    console.error("suggestions", error);
    return json(response, 500, { ok: false, error: "건의함 처리 중 오류가 발생했습니다." });
  }
}
