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

const boundedText = value => typeof value === "string" && value.length > 0 && value.length <= 200;
const textArray = value => Array.isArray(value) && value.length <= 100 && value.every(boundedText);
const position = value => Number.isSafeInteger(value) && value > 0;
const boolean = value => typeof value === "boolean";
const certainty = value => value === "confirmed" || value === "estimated";
const timestamp = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
const addFields = { title:boundedText,artist:boundedText,bpm:boundedText,category:boundedText,seriesZone:boundedText,
  premiumOnly:boolean,steamLink:boolean,charts:textArray,certainty };
const repositionFields = { title:boundedText,zoneKind:value=>["series","level","category"].includes(value),zoneKey:boundedText,
  filter:value=>["all","normal","nofull","nofullremix","onlyshort"].includes(value),previousPosition:position,
  confirmedPosition:position,confirmedTotal:position,leftNeighbors:textArray,rightNeighbors:textArray,certainty };

function publicOperation(operation) {
  if (!operation || typeof operation !== "object") return null;
  const fields=operation.op==="add_song"?addFields:operation.op==="reposition"?repositionFields:null;
  if (!fields) return null;
  const projected={op:operation.op};
  for(const [key,check] of Object.entries(fields)) if(check(operation[key])) projected[key]=operation[key];
  if(!projected.title) return null;
  if(projected.op==="reposition"&&(!projected.zoneKind||!projected.zoneKey||!projected.filter||!projected.confirmedPosition)) return null;
  return projected;
}

function publicPatch(patch) {
  if (!patch || patch.status!=="active" || typeof patch.id!=="string" || !/^[a-zA-Z0-9._:-]{1,100}$/.test(patch.id) ||
      !["anchor_reposition","notice_new_songs"].includes(patch.kind) ||
      !["photo_ai","notice_cron","admin_approved"].includes(patch.source) || !timestamp(patch.createdAt))return null;
  const operations=(Array.isArray(patch.operations)?patch.operations:[]).map(publicOperation).filter(Boolean);
  if(!operations.length)return null;
  const additions=operations.filter(operation=>operation.op==="add_song").length;
  const moves=operations.length-additions;
  const singleMove=moves===1?operations.find(operation=>operation.op==="reposition"):null;
  // The stored free-form summary is an admin/AI note. Generate a short public
  // summary only from verified operation kinds; never copy that raw note.
  return {id:patch.id,kind:patch.kind,source:patch.source,status:"active",createdAt:patch.createdAt,
    ...(typeof patch.confidence==="number"&&Number.isFinite(patch.confidence)&&patch.confidence>=0&&patch.confidence<=1?{confidence:patch.confidence}:{}),
    summary:[additions?`신곡 확인 ${additions}곡`:null,singleMove?`위치 보정 ${singleMove.title} · ${singleMove.zoneKey} ${singleMove.confirmedPosition}번`:moves?`위치 보정 ${moves}건`:null].filter(Boolean).join(" · "),
    ...(typeof patch.noticeWrId==="string"&&/^\d{1,20}$/.test(patch.noticeWrId)?{noticeWrId:patch.noticeWrId}:{}),operations};
}

export function sanitizePublicOverrides(doc) {
  const patches = (Array.isArray(doc?.patches) ? doc.patches : [])
    .map(publicPatch).filter(Boolean);
  return {
    schemaVersion: 1,
    updatedAt: timestamp(doc?.updatedAt)?doc.updatedAt:null,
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
  { blobClient = defaultBlobClient(), globalLimit = 30, ipLimit = 5, now = new Date() } = {},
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
