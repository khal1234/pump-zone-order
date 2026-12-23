export async function sendDiscordNotification({ username = "존 파인더 AI", content, fetchImpl = fetch }) {
  const webhook = process.env.DISCORD_SUGGESTION_WEBHOOK;
  if (!webhook) return { ok: false, skipped: true };
  try {
    const response = await fetchImpl(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        content: String(content || "").slice(0, 1900),
        allowed_mentions: { parse: [] },
      }),
    });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    console.error("discord notify error", error);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
