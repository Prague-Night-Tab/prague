// Night Tab stats Worker. Keeps your Plausible Stats API key on the server.
// Secrets to set in Cloudflare (Workers > this Worker > Settings > Variables and Secrets):
//   PLAUSIBLE_KEY  your Plausible Stats API key (type: Secret)
//   STATS_PASS     a passcode only you know (type: Secret). The app asks for it.
const SITE = "nighttab.cz";
const ORIGINS = ["https://nighttab.cz", "https://www.nighttab.cz"];
const RANGES = { today: "day", "7d": "7d", "30d": "30d", "6mo": "6mo", year: "12mo" };

function cors(req) {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Headers": "X-Stats-Pass, Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors(req) } });

async function q(env, body) {
  const r = await fetch("https://plausible.io/api/v2/query", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.PLAUSIBLE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ site_id: SITE, ...body }),
  });
  if (!r.ok) throw new Error("Plausible " + r.status);
  return (await r.json()).results || [];
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    if (req.method !== "GET") return json(req, { error: "method" }, 405);
    if (!env.PLAUSIBLE_KEY || !env.STATS_PASS) return json(req, { error: "not configured" }, 500);
    if (req.headers.get("X-Stats-Pass") !== env.STATS_PASS) return json(req, { error: "wrong passcode" }, 401);
    const range = RANGES[new URL(req.url).searchParams.get("range")] || "7d";
    try {
      const [tot, pages, src, ctry, dev, rt] = await Promise.all([
        q(env, { metrics: ["visitors", "pageviews", "bounce_rate", "visit_duration"], date_range: range }),
        q(env, { metrics: ["visitors", "pageviews"], date_range: range, dimensions: ["event:page"], order_by: [["pageviews", "desc"]], pagination: { limit: 8 } }),
        q(env, { metrics: ["visitors"], date_range: range, dimensions: ["visit:source"], order_by: [["visitors", "desc"]], pagination: { limit: 8 } }),
        q(env, { metrics: ["visitors"], date_range: range, dimensions: ["visit:country_name"], order_by: [["visitors", "desc"]], pagination: { limit: 8 } }),
        q(env, { metrics: ["visitors"], date_range: range, dimensions: ["visit:device"], order_by: [["visitors", "desc"]], pagination: { limit: 4 } }),
        q(env, { metrics: ["visitors"], date_range: "realtime" }).catch(() => []),
      ]);
      const m = (tot[0] && tot[0].metrics) || [0, 0, 0, 0];
      const rows = (a) => a.map((x) => ({ name: x.dimensions[0] || "(none)", v: x.metrics[0], p: x.metrics[1] }));
      return json(req, {
        range,
        visitors: m[0], pageviews: m[1], bounce: m[2], duration: m[3],
        now: (rt[0] && rt[0].metrics[0]) || 0,
        pages: rows(pages), sources: rows(src), countries: rows(ctry), devices: rows(dev),
      });
    } catch (e) {
      return json(req, { error: String(e.message || e) }, 502);
    }
  },
};
