// Cloudflare Worker: primary scheduler for Anchorline.
// Cron trigger "* * * * *" calls POST {SITE_URL}/api/tick?src=cron with the Bearer CRON_SECRET.
// Settings → Variables: SITE_URL (text), CRON_SECRET (secret, same value as in Vercel).
// Visiting the worker URL shows the last result; it never exposes the secret.

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(tick(env));
  },
  async fetch(_request, env) {
    const r = await tick(env, "manual");
    return new Response(JSON.stringify(r, null, 2), { headers: { "content-type": "application/json" } });
  },
};

async function tick(env, src = "cron") {
  const site = (env.SITE_URL || "").replace(/\/$/, "");
  if (!site || !env.CRON_SECRET) return { ok: false, error: "SITE_URL or CRON_SECRET not set" };
  const started = Date.now();
  try {
    const res = await fetch(`${site}/api/tick?src=${src === "manual" ? "cron-manual" : "cron"}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      signal: AbortSignal.timeout(60000),
    });
    const body = (await res.text()).slice(0, 400);
    return { ok: res.ok, status: res.status, ms: Date.now() - started, body };
  } catch (e) {
    return { ok: false, error: String(e), ms: Date.now() - started };
  }
}
