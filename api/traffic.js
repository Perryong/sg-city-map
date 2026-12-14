// /api/traffic: live speed bands and incidents from LTA DataMall. The AccountKey stays on the server (env LTA_KEY).
// The built payload is kept 5 min per warm instance. A later speed page that fails keeps the pages already read.
import { speedSegments, incidentPoints } from "../public/geo.js";

const SPEED = "https://datamall2.mytransport.sg/ltaodataservice/v4/TrafficSpeedBands";
const INCIDENTS = "https://datamall2.mytransport.sg/ltaodataservice/TrafficIncidents";
const TTL = 5 * 60 * 1000, PAGE = 500, MAX_PAGES = 60;

let cache = null; // { t, body }

async function lta(url) {
  const r = await fetch(url, {
    headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`LTA ${r.status}`);
  return r.json();
}

async function speedRows() {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const skip = page * PAGE;
    let json;
    try {
      json = await lta(skip ? `${SPEED}?$skip=${skip}` : SPEED);
    } catch (e) {
      if (page === 0) throw e;
      break;
    }
    const value = Array.isArray(json?.value) ? json.value : [];
    rows.push(...value);
    if (value.length < PAGE) break;
  }
  return rows;
}

const collection = (features) => ({ type: "FeatureCollection", features });

async function build() {
  const speeds = speedSegments(await speedRows());
  const incidents = incidentPoints((await lta(INCIDENTS))?.value);
  return {
    speeds: collection(speeds.map((s) => ({
      type: "Feature",
      properties: { band: s.band, road: s.road },
      geometry: { type: "LineString", coordinates: [s.start, s.end] },
    }))),
    incidents: collection(incidents.map((p) => ({
      type: "Feature",
      properties: { type: p.type, message: p.message },
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    }))),
  };
}

export default async function handler(req, res) {
  const send = (status, body, cacheable) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheable ? "public, s-maxage=300, stale-while-revalidate=60" : "no-store");
    res.end(JSON.stringify(body));
  };
  if (!process.env.LTA_KEY) return send(503, { error: "LTA_KEY not set" });
  if (cache && Date.now() - cache.t < TTL) return send(200, cache.body, true);
  try {
    const body = await build();
    cache = { t: Date.now(), body };
    send(200, body, true);
  } catch {
    if (cache) return send(200, cache.body, true);
    send(502, { error: "LTA unavailable" });
  }
}
