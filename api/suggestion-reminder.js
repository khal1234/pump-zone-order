import { createHash } from "node:crypto";
import { get, list, put } from "@vercel/blob";
import { isAdmin, json } from "./_auth.js";
import { DISCORD_NOTIFICATIONS_ENABLED } from "./_lib/discord.js";

export const REMINDER_STATE = "notifications/suggestion-reminder.json";

export function pendingFingerprint(blob) {
  if (!blob.etag) throw new Error("Suggestion version missing");
  return createHash("sha256").update(`${blob.pathname}\n${blob.etag}`).digest("hex");
}

async function pendingVersions(blobClient) {
  const versions = new Set();
  let cursor;
  do {
    const page = await blobClient.list({ prefix: "suggestions/open/", limit: 200, cursor });
    for (const blob of page.blobs) {
      if (/^suggestions\/open\/\d{13}-[0-9a-f-]{36}\.json$/.test(blob.pathname)) {
        versions.add(pendingFingerprint(blob));
      }
    }
    cursor = page.hasMore ? page.cursor : undefined;
    if (page.hasMore && !cursor) throw new Error("Incomplete suggestion list");
  } while (cursor);
  return [...versions].sort();
}

async function readState(blobClient) {
  const result = await blobClient.get(REMINDER_STATE, { access: "private", useCache: false });
  if (!result) return { notified: [], leaseUntil: 0, etag: null };
  if (!result.stream || !result.blob?.etag) throw new Error("Reminder state unavailable");
  const state = await new Response(result.stream).json();
  if (state.schemaVersion !== 1 || !Array.isArray(state.notified) ||
      !state.notified.every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) ||
      !Number.isSafeInteger(state.leaseUntil) || state.leaseUntil < 0) {
    throw new Error("Invalid reminder state");
  }
  return { notified: state.notified, leaseUntil: state.leaseUntil, etag: result.blob.etag };
}

function writeState(blobClient, state, previousEtag) {
  return blobClient.put(REMINDER_STATE, JSON.stringify({ schemaVersion: 1, ...state }), {
    access: "private", contentType: "application/json", addRandomSuffix: false,
    allowOverwrite: Boolean(previousEtag), ifMatch: previousEtag || undefined,
  });
}

export function createReminderHandler({ blobClient = { get, list, put }, fetchImpl = fetch, now = Date.now, notificationsEnabled = DISCORD_NOTIFICATIONS_ENABLED } = {}) {
  return async function handler(request, response) {
    const scheduled = request.method === "GET" && process.env.CRON_SECRET && request.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
    const manual = request.method === "POST" && isAdmin(request);
    const adminRead = request.method === "GET" && isAdmin(request);
    if (!scheduled && !manual && !adminRead) return json(response, 401, { ok: false });

    try {
      const pending = await pendingVersions(blobClient);
      if (adminRead) return json(response, 200, { ok: true, pending: pending.length, versions: pending, notificationsEnabled });
      if (!notificationsEnabled) {
        if (manual) return json(response, 410, { ok: false, error: "Discord 알림 발송이 중단됐습니다.", sent: false, disabled: true });
        return json(response, 200, { ok: true, sent: false, disabled: true, pending: pending.length });
      }
      const state = scheduled ? await readState(blobClient) : null;
      const notified = new Set(state?.notified || []);
      const newPending = pending.filter(version => !notified.has(version)).length;
      if (scheduled && state.leaseUntil > now()) {
        return json(response, 200, { ok: true, sent: false, pending: pending.length, newPending, inProgress: true });
      }
      if (scheduled && !newPending) {
        if (state.etag && (state.notified.length !== pending.length || state.leaseUntil)) {
          await writeState(blobClient, { notified: pending, leaseUntil: 0 }, state.etag);
        }
        return json(response, 200, { ok: true, sent: false, pending: pending.length, newPending: 0 });
      }
      if (!process.env.DISCORD_SUGGESTION_WEBHOOK) return json(response, 503, { ok: false, error: "Discord webhook is not configured" });

      // Claim the snapshot before posting so overlapping cron invocations cannot both send it.
      const claim = scheduled ? await writeState(blobClient, {
        notified: state.notified, leaseUntil: now() + 10 * 60_000,
      }, state.etag) : null;
      const content = manual
        ? `✅ 건의함 알림 연결 테스트 성공\n미처리 익명 건의가 **${pending.length}건** 있어.`
        : `📬 새로 확인할 익명 건의 안내\n새로 확인할 건의 **${newPending}건** · 전체 미처리 **${pending.length}건**`;
      try {
        const discord = await fetchImpl(process.env.DISCORD_SUGGESTION_WEBHOOK, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: "존 파인더 건의함",
            content: `${content}\nhttps://pump-zone-order.vercel.app/?admin=feedback`,
            allowed_mentions: { parse: [] },
          }),
        });
        if (!discord.ok) throw new Error("Discord notification failed");
      } catch {
        if (claim) await writeState(blobClient, { notified: state.notified, leaseUntil: 0 }, claim.etag);
        return json(response, 502, { ok: false, error: "Discord notification failed" });
      }
      if (claim) await writeState(blobClient, { notified: pending, leaseUntil: 0 }, claim.etag);
      return json(response, 200, { ok: true, sent: true, pending: pending.length, ...(scheduled ? { newPending } : {}) });
    } catch {
      return json(response, 503, { ok: false, error: "Suggestion reminder state unavailable" });
    }
  };
}

export default createReminderHandler();
