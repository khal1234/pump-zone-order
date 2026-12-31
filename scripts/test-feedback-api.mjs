process.env.ADMIN_SESSION_SECRET = "test-session-secret-that-is-long-enough";
process.env.SUGGESTION_ADMIN_PASSWORD = "test-password";

const { default: adminSession } = await import("../api/admin-session.js");
const { default: suggestions } = await import("../api/suggestions.js");
const { default: reminder, createReminderHandler, pendingFingerprint, REMINDER_STATE } = await import("../api/suggestion-reminder.js");

function response() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    status(value) { this.statusCode = value; return this; },
    setHeader(key, value) { this.headers[key] = value; return this; },
    json(value) { this.payload = value; return this; },
  };
}

const checks = [];
const check = (name, condition) => {
  if (!condition) throw new Error(`FAIL ${name}`);
  checks.push(name);
};

let res = response();
await adminSession({ method: "POST", headers: {}, body: { password: "wrong" } }, res);
check("wrong admin password rejected", res.statusCode === 401 && !res.headers["Set-Cookie"]);

res = response();
await adminSession({ method: "POST", headers: {}, body: { password: "test-password" } }, res);
const cookie = res.headers["Set-Cookie"]?.split(";")[0];
check("valid admin login issues secure cookie", res.statusCode === 200 && cookie?.startsWith("zone_feedback_admin=") && res.headers["Set-Cookie"].includes("HttpOnly") && res.headers["Set-Cookie"].includes("SameSite=Strict"));

res = response();
await adminSession({ method: "GET", headers: { cookie } }, res);
check("signed admin cookie authenticates", res.payload.authenticated === true);

res = response();
await suggestions({ method: "POST", headers: {}, socket: {}, body: { message: "   " } }, res);
check("empty anonymous suggestion rejected before storage", res.statusCode === 400);

res = response();
await reminder({ method: "GET", headers: {} }, res);
check("cron endpoint requires secret", res.statusCode === 401);

// All storage and Discord operations below are in-memory fixtures.
process.env.CRON_SECRET = "fixture-cron";
process.env.DISCORD_SUGGESTION_WEBHOOK = "https://fixture.invalid/webhook";
const cron = { method: "GET", headers: { authorization: "Bearer fixture-cron" } };
const entry = (number, etag = "v1") => ({ pathname: `suggestions/open/1766920000000-00000000-0000-4000-8000-${String(number).padStart(12, "0")}.json`, etag });
let open = [entry(1), entry(2), entry(3)];
let saved = null, revision = 0, posts = [], failDiscord = false, pauseDiscord = null, startedDiscord = null, clock = 1767000000000;
const blobClient = {
  async list({ prefix, cursor }) {
    if (prefix !== "suggestions/open/") throw new Error("Unexpected prefix");
    // Deliberately split pages even for this small fixture.
    const start = Number(cursor || 0);
    return { blobs: open.slice(start, start + 2), hasMore: start + 2 < open.length, cursor: String(start + 2) };
  },
  async get(key) {
    if (key !== REMINDER_STATE) throw new Error("Unexpected state key");
    return saved ? { stream: new Response(saved.body).body, blob: { etag: saved.etag } } : null;
  },
  async put(key, body, options) {
    if (key !== REMINDER_STATE || options.access !== "private" || options.addRandomSuffix !== false) throw new Error("Unsafe state write");
    if (saved ? options.ifMatch !== saved.etag : options.allowOverwrite !== false) throw new Error("Revision conflict");
    saved = { body, etag: `revision-${++revision}` };
    return { etag: saved.etag };
  },
};
const handler = createReminderHandler({ blobClient, now: () => clock, fetchImpl: async (url, options) => {
  if (url !== "https://fixture.invalid/webhook") throw new Error("Unexpected webhook");
  posts.push(JSON.parse(options.body));
  startedDiscord?.();
  if (pauseDiscord) await pauseDiscord;
  return { ok: !failDiscord };
} });
async function run(request = cron) { const result = response(); await handler(request, result); return result; }

res = await run();
check("first notification includes three unique pending across pages", res.statusCode === 200 && res.payload.newPending === 3 && posts.length === 1 && posts[0].content.includes("**3건**") && !posts[0].content.includes(open[0].pathname));
clock += 86400000;
res = await run();
check("same three records on next day send nothing", res.payload.pending === 3 && res.payload.sent === false && res.payload.newPending === 0 && posts.length === 1);
open = [entry(2), entry(3), entry(4)];
res = await run();
check("same count with a genuinely new entry sends one", res.payload.newPending === 1 && posts.length === 2);
open = [entry(3), entry(4)];
res = await run();
check("closing a record is silent", res.payload.sent === false && res.payload.pending === 2 && posts.length === 2);
open.push(entry(2, "reopened"));
res = await run();
check("reopened record is announced once", res.payload.newPending === 1 && posts.length === 3);
const beforeManual = saved.body;
res = await run({ method: "POST", headers: { cookie } });
check("manual connection test sends but leaves acknowledgment alone", res.payload.sent === true && posts.length === 4 && saved.body === beforeManual);

open.push(entry(5));
failDiscord = true;
res = await run();
check("Discord error retains outstanding version for retry", res.statusCode === 502 && !JSON.parse(saved.body).notified.includes(pendingFingerprint(entry(5))));
failDiscord = false;
res = await run();
check("successful retry marks exactly the newly sent version", res.payload.newPending === 1 && JSON.parse(saved.body).notified.includes(pendingFingerprint(entry(5))));

open.push(entry(6));
let release;
pauseDiscord = new Promise(resolve => { release = resolve; });
const started = new Promise(resolve => { startedDiscord = resolve; });
const first = run();
await Promise.race([started, first.then(() => { throw new Error("Expected outstanding webhook"); })]);
const beforeOverlap = posts.length;
res = await run();
check("overlapping cron cannot send a second notification", res.payload.inProgress === true && posts.length === beforeOverlap);
release();
await first;
pauseDiscord = null;
startedDiscord = null;
res = await run();
check("after completion the overlap remains acknowledged", res.payload.sent === false && res.payload.newPending === 0);

open = [];
res = await run();
check("zero pending clears acknowledged set silently", res.payload.pending === 0 && res.payload.sent === false && JSON.parse(saved.body).notified.length === 0);
saved.body = "{broken";
open = [entry(7)];
const beforeBroken = posts.length;
res = await run();
check("unreadable state fails closed instead of repeating notifications", res.statusCode === 503 && posts.length === beforeBroken);

console.log(`OK ${checks.length} feedback API checks`);
