// /api/planes: live ADS-B around Singapore, relayed because the feeds don't allow browser (CORS) calls. A Vercel
// function in deployment; server.mjs serves the same handler locally. Each warm instance asks upstream at most once
// per 5 s, and the CDN keeps a response for 5 s, so the feeds see about one request per 5 s however many watch.
// 1.35N 103.85E, 120 nm: Changi and Seletar approaches, the Strait, Johor and the Riau islands
import ships from "../lib/ships.js";

const FEEDS = ["https://api.adsb.lol/v2/point/1.35/103.85/120", "https://opendata.adsb.fi/api/v2/lat/1.35/lon/103.85/dist/120"];

let planes = { t: 0, body: null, pending: null };
async function fetchPlanes() {
  for (const url of FEEDS) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "sg-city-map" }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const j = await r.json();
      const ac = (j.ac || j.aircraft || []).filter((a) => a.lat != null && a.lon != null).map((a) => ({
        h: a.hex, f: (a.flight || "").trim(), t: a.t, r: a.r, alt: a.alt_baro, gs: a.gs, trk: a.track ?? a.true_heading, vr: a.baro_rate ?? a.geom_rate, lat: a.lat, lon: a.lon, sq: a.squawk,
      }));
      return JSON.stringify({ now: Date.now(), src: new URL(url).host, ac });
    } catch (e) { console.warn("planes", url, e.message); }
  }
  return null;
}
export async function getPlanes() {
  if (Date.now() - planes.t < 5000 && planes.body) return planes.body;
  planes.pending ||= fetchPlanes().then((b) => { if (b) planes = { t: Date.now(), body: b, pending: null }; else planes.pending = null; return b || planes.body; });
  return planes.pending;
}

export default async function handler(req, res) {
  if (new URL(req.url, "http://localhost").searchParams.get("feed") === "ships") return ships(req, res);
  const body = await getPlanes();
  res.statusCode = body ? 200 : 502;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", body ? "public, s-maxage=5, stale-while-revalidate=5" : "no-store");
  res.end(body || '{"error":"ADS-B feeds unavailable"}');
}
