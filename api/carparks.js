// /api/carparks: how many lots are free at each carpark, from LTA DataMall. The AccountKey stays on the server (env LTA_KEY).
// The built payload is kept 60 s per warm instance. A failed fetch keeps the last payload.
import { carparks } from "../public/geo.js";

const FEED = "https://datamall2.mytransport.sg/ltaodataservice/CarParkAvailabilityv2";
const TTL = 60 * 1000, PAGE = 500, MAX_PAGES = 20;

let cache = null; // { t, body }

async function lta(url) {
  const r = await fetch(url, {
    headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`LTA ${r.status}`);
  return r.json();
}

async function rows() {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const skip = page * PAGE;
    const json = await lta(skip ? `${FEED}?$skip=${skip}` : FEED);
    const value = Array.isArray(json?.value) ? json.value : [];
    out.push(...value);
    if (value.length < PAGE) break;
  }
  return out;
}

export default async function handler(req, res) {
  const send = (status, body, cacheable) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheable ? "public, s-maxage=60, stale-while-revalidate=30" : "no-store");
    res.end(JSON.stringify(body));
  };
  if (!process.env.LTA_KEY) return send(503, { error: "LTA_KEY not set" });
  if (cache && Date.now() - cache.t < TTL) return send(200, cache.body, true);
  try {
    const body = { carparks: carparks(await rows()) };
    cache = { t: Date.now(), body };
    send(200, body, true);
  } catch {
    if (cache) return send(200, cache.body, true);
    send(502, { error: "LTA unavailable" });
  }
}
