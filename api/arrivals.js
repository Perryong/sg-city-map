// /api/arrivals?stops=01012,01013,...: where the incoming buses are, read from LTA DataMall's BusArrival for each stop
// (LTA publishes bus positions only there). The AccountKey stays on the server (env LTA_KEY). Each stop's answer is
// kept 6 s per warm instance, and the CDN keeps a whole response 6 s, so viewers share requests. No
// stale-while-revalidate: with it, a lone viewer is always handed the answer from the poll before.
const LTA = "https://datamall2.mytransport.sg/ltaodataservice/v3/BusArrival?BusStopCode=";
const MAX = 150, TTL = 6000, PARALLEL = 12;
const cache = new Map();   // stop code -> { t, buses }

async function stop(code) {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.t < TTL) return hit.buses;
  const r = await fetch(LTA + code, { headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`LTA ${r.status}`);
  const j = await r.json(), buses = [];
  for (const s of j.Services || []) for (const k of ["NextBus", "NextBus2", "NextBus3"]) {
    const b = s[k], lat = +b?.Latitude, lng = +b?.Longitude;
    if (lat && lng) buses.push({ no: s.ServiceNo, lat, lng, eta: b.EstimatedArrival, load: b.Load, type: b.Type, dest: b.DestinationCode });
  }
  cache.set(code, { t: Date.now(), buses });
  if (cache.size > 6000) cache.delete(cache.keys().next().value);
  return buses;
}

export default async function handler(req, res) {
  const codes = [...new Set((new URL(req.url, "http://x").searchParams.get("stops") || "").split(","))].filter((c) => /^\d{5}$/.test(c)).slice(0, MAX);
  const send = (status, body, cacheable) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheable ? "public, s-maxage=6" : "no-store");
    res.end(JSON.stringify(body));
  };
  if (!process.env.LTA_KEY) return send(503, { error: "LTA_KEY not set" });
  const out = {};
  // a few stops at a time, so LTA isn't hit with 150 requests at once; a stop that fails is just left out
  for (let i = 0; i < codes.length; i += PARALLEL)
    await Promise.all(codes.slice(i, i + PARALLEL).map((c) => stop(c).then((b) => { out[c] = b; }, () => {})));
  send(200, { now: Date.now(), stops: out }, true);
}
