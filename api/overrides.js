import { isAdmin, json } from "./_auth.js";
import { sendDiscordNotification } from "./_lib/discord.js";
import {
  appendOverridePatch,
  loadOverrides,
  revertOverridePatch,
  sanitizePublicOverrides,
} from "./_lib/overrides.js";
import { del, get, put } from "@vercel/blob";

function validSuggestionPath(pathname) {
  return typeof pathname === "string" && /^suggestions\/(open|done)\/\d{13}-[0-9a-f-]{36}\.json$/.test(pathname);
}

async function readSuggestion(pathname) {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result?.stream) return null;
  return new Response(result.stream).json();
}

export default async function handler(request, response) {
  try {
    if (request.method === "GET") {
      const doc = await loadOverrides();
      const body = sanitizePublicOverrides(doc);
      response.status(200)
        .setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=60")
        .json(body);
      return;
    }

    if (request.method === "POST") {
      if (!isAdmin(request)) return json(response, 401, { ok: false, error: "관리자 로그인이 필요합니다." });
      const body = typeof request.body === "string" ? JSON.parse(request.body || "{}") : (request.body || {});
      if (body.action === "revert") {
        const patchId = String(body.patchId || "").trim();
        if (!patchId) return json(response, 400, { ok: false, error: "되돌릴 패치 ID가 없습니다." });
        const result = await revertOverridePatch(patchId);
        if (!result.ok) return json(response, 404, result);
        await sendDiscordNotification({
          username: "존 파인더 AI",
          content: `↩️ 패치 롤백 완료: ${result.patch?.summary || patchId}\nhttps://pump-zone-order.vercel.app/?admin=feedback`,
        });
        return json(response, 200, { ok: true, patch: result.patch, patches: sanitizePublicOverrides(result.doc).patches });
      }

      if (body.action === "apply_suggestion") {
        const pathname = String(body.pathname || "").trim();
        if (!validSuggestionPath(pathname)) return json(response, 400, { ok: false, error: "잘못된 건의 경로입니다." });
        const row = await readSuggestion(pathname);
        if (!row) return json(response, 404, { ok: false, error: "건의를 찾지 못했습니다." });
        if (!row.proposedPatch) return json(response, 400, { ok: false, error: "이 건의에 적용 가능한 AI 제안 패치가 없습니다." });
        const { patch } = await appendOverridePatch({
          ...row.proposedPatch,
          source: "admin_approved",
        });
        const nextPath = `suggestions/done/${pathname.split("/").at(-1)}`;
        await put(
          nextPath,
          JSON.stringify({
            ...row,
            status: "done",
            aiDecision: "admin_approved",
            patchId: patch.id,
            updatedAt: new Date().toISOString(),
          }),
          { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true },
        );
        if (nextPath !== pathname) await del(pathname);
        await sendDiscordNotification({
          username: "존 파인더 AI",
          content: `✅ 관리자 승인 반영 완료: ${patch.summary}\nhttps://pump-zone-order.vercel.app/?admin=feedback`,
        });
        return json(response, 200, { ok: true, patch });
      }

      return json(response, 400, { ok: false, error: "지원하지 않는 action입니다." });
    }

    return json(response, 405, { ok: false, error: "지원하지 않는 요청입니다." });
  } catch (error) {
    console.error("overrides", error);
    return json(response, 500, { ok: false, error: "오버레이 처리 중 오류가 발생했습니다." });
  }
}
