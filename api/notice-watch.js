import { isAdmin, json } from "./_auth.js";
import { loadServerContract, requestOrigin } from "./_lib/contract.js";
import { runNoticeWatch } from "./_lib/notice.js";

export default async function handler(request, response) {
  try {
    const scheduled = request.method === "GET"
      && Boolean(process.env.CRON_SECRET)
      && request.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
    const manual = request.method === "POST" && isAdmin(request);
    if (!scheduled && !manual) return json(response, 401, { ok: false, error: "권한이 없습니다." });

    const body = request.method === "POST"
      ? (typeof request.body === "string" ? JSON.parse(request.body || "{}") : (request.body || {}))
      : {};
    const contract = await loadServerContract({ origin: requestOrigin(request) });
    const result = await runNoticeWatch({
      contract,
      dryRun: Boolean(body.dryRun),
    });
    return json(response, 200, result);
  } catch (error) {
    console.error("notice-watch", error);
    return json(response, 500, { ok: false, error: error instanceof Error ? error.message : "공지 확인 중 오류가 발생했습니다." });
  }
}
