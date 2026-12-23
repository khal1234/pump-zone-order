import { createHash, randomUUID } from "node:crypto";
import { del, get, list, put } from "@vercel/blob";

const LIVE_KEY = "overrides/live.json";
const HISTORY_PREFIX = "overrides/history/";
const QUOTA_PREFIX = "usage/ai-";

function defaultBlobClient() {
  return { get, put, list, del };
}

async function readJson(pathname, blobClient) {
  try {
    const result = await blobClient.get(pathname, { access: "private", useCache: false });
    if (!result?.stream) return null;
    return await new Response(result.stream).json();
  } catch {
    return null;
  }
}

export async function loadOverrides({ blobClient = defaultBlobClient() } = {}) {
  const doc = await readJson(LIVE_KEY, blobClient);
  if (!doc || !Array.isArray(doc.patches)) {
    return { schemaVersion: 1, updatedAt: null, patches: [] };
  }
  return {
    schemaVersion: 1,
    updatedAt: doc.updatedAt || null,
    patches: doc.patches,
  };
}

export function sanitizePublicOverrides(doc) {
  const patches = (Array.isArray(doc?.patches) ? doc.patches : [])
    .filter((patch) => patch && patch.status === "active")
    .map((patch) => ({
      id: patch.id,
      kind: patch.kind,
      source: patch.source,
      status: patch.status,
      createdAt: patch.createdAt,
      confidence: patch.confidence,
      summary: patch.summary,
      noticeWrId: patch.noticeWrId,
      operations: patch.operations,
    }));
  return {
    schemaVersion: 1,
    updatedAt: doc?.updatedAt || null,
    patches,
  };
}

export async function appendOverridePatch(patchInput, { blobClient = defaultBlobClient() } = {}) {
  const current = await loadOverrides({ blobClient });
  const now = new Date().toISOString();
  const id = patchInput.id || `p-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const patch = {
    ...patchInput,
    id,
    status: "active",
    createdAt: patchInput.createdAt || now,
  };
  await blobClient.put(
    `${HISTORY_PREFIX}${Date.now()}-${id}.json`,
    JSON.stringify(current),
    { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true },
  );
  const next = {
    schemaVersion: 1,
    updatedAt: now,
    patches: [...current.patches, patch],
  };
  await blobClient.put(LIVE_KEY, JSON.stringify(next), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return { patch, doc: next };
}

export async function revertOverridePatch(patchId, { blobClient = defaultBlobClient() } = {}) {
  const current = await loadOverrides({ blobClient });
  const target = current.patches.find((patch) => patch.id === patchId);
  if (!target) return { ok: false, error: "패치를 찾지 못했습니다." };
  if (target.status === "reverted") return { ok: true, patch: target, doc: current };
  const now = new Date().toISOString();
  await blobClient.put(
    `${HISTORY_PREFIX}${Date.now()}-revert-${patchId}.json`,
    JSON.stringify(current),
    { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true },
  );
  const nextPatches = current.patches.map((patch) =>
    patch.id === patchId ? { ...patch, status: "reverted", revertedAt: now } : patch,
  );
  const next = { schemaVersion: 1, updatedAt: now, patches: nextPatches };
  await blobClient.put(LIVE_KEY, JSON.stringify(next), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return { ok: true, patch: nextPatches.find((p) => p.id === patchId), doc: next };
}

export async function checkAndConsumeAiQuota(
  ip,
  { blobClient = defaultBlobClient(), globalLimit = 50, ipLimit = 10, now = new Date() } = {},
) {
  const date = now.toISOString().slice(0, 10);
  const quotaKey = `${QUOTA_PREFIX}${date}.json`;
  const ipHash = createHash("sha256").update(String(ip || "unknown")).digest("hex").slice(0, 16);
  const current = (await readJson(quotaKey, blobClient)) || { date, globalCount: 0, byIp: {} };
  const ipCount = Number(current.byIp?.[ipHash] || 0);
  const globalCount = Number(current.globalCount || 0);
  if (globalCount >= globalLimit) {
    return { allowed: false, reason: "오늘 AI 판독 전체 한도를 초과했습니다." };
  }
  if (ipCount >= ipLimit) {
    return { allowed: false, reason: `같은 기기에서 하루 ${ipLimit}회까지만 AI 자동 판독이 가능합니다.` };
  }
  const next = {
    date,
    globalCount: globalCount + 1,
    byIp: { ...(current.byIp || {}), [ipHash]: ipCount + 1 },
  };
  await blobClient.put(quotaKey, JSON.stringify(next), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return { allowed: true, remainingIp: ipLimit - (ipCount + 1), remainingGlobal: globalLimit - (globalCount + 1) };
}
