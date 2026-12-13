// Static files from public/, plus /api/planes: live ADS-B around Singapore, relayed because the feeds don't allow
// browser (CORS) calls. One upstream request per 5 s however many people are watching. Run: node server.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const PORT = +process.env.PORT || 8000;
const ROOT = join(import.meta.dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
// 1.35N 103.85E, 120 nm: Changi and Seletar approaches, the Strait, Johor and the Riau islands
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
async function getPlanes() {
  if (Date.now() - planes.t < 5000 && planes.body) return planes.body;
  planes.pending ||= fetchPlanes().then((b) => { if (b) planes = { t: Date.now(), body: b, pending: null }; else planes.pending = null; return b || planes.body; });
  return planes.pending;
}

http.createServer(async (req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); }
  catch { res.writeHead(400); return res.end("bad request"); }   // a malformed %-escape must not take the server down
  if (path === "/api/planes") {
    const body = await getPlanes();
    res.writeHead(body ? 200 : 502, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(body || '{"error":"ADS-B feeds unavailable"}');
  }
  const file = normalize(join(ROOT, path.endsWith("/") ? path + "index.html" : path));
  if (!file.startsWith(ROOT + sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(PORT, () => console.log(`Small SG on http://localhost:${PORT}`));
