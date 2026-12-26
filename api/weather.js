// /api/weather?path=<endpoint>[?query]: NEA readings from data.gov.sg and PUB flood alerts via LTA DataMall.
// Responses are cached at Vercel's edge so every visitor
// shares one copy instead of each browser spending data.gov.sg's per-client rate limit.
import floodAlerts from "../lib/flood-alerts.js";

const API = "https://api-open.data.gov.sg/v2/real-time/api/";
const ALLOWED = /^(wind-speed|wind-direction|air-temperature|relative-humidity|psi|pm25|uv|weather-radar-images\/70km)(\?[\w=&%:.\-]*)?$/;
const LIGHTNING = "weather?api=lightning";

export default async function handler(req, res) {
  const path = new URL(req.url, "http://x").searchParams.get("path") || "";
  if (path === "pub-flood-alerts") return floodAlerts(req, res);
  res.setHeader("Content-Type", "application/json");
  if (path !== LIGHTNING && path !== "two-hr-forecast" && !ALLOWED.test(path)) {
    res.statusCode = 400; return res.end('{"error":"unknown path"}');
  }
  try {
    const r = await fetch(API + path, { signal: AbortSignal.timeout(15000) });
    res.statusCode = r.status;
    const cache = path === LIGHTNING ? "public, s-maxage=25"
      : /[?&]date=/.test(path) ? "public, s-maxage=300" : "public, s-maxage=60, stale-while-revalidate=30";
    res.setHeader("Cache-Control", r.ok ? cache : "no-store");
    res.end(await r.text());
  } catch {
    res.statusCode = 502;
    res.setHeader("Cache-Control", "no-store");
    res.end('{"error":"data.gov.sg unavailable"}');
  }
}
