// /api/traffic: live speed bands and incidents from LTA DataMall. The AccountKey stays on the server (env LTA_KEY).
// The built payload is kept 5 min per warm instance. A later speed page that fails keeps the pages already read.
import { speedSegments, incidentPoints } from "../public/geo.js";

const SPEED = "https://datamall2.mytransport.sg/ltaodataservice/v4/TrafficSpeedBands";
const INCIDENTS = "https://datamall2.mytransport.sg/ltaodataservice/TrafficIncidents";
const TTL = 5 * 60 * 1000, PAGE = 500, MAX_PAGES = 60;

const cache = new Map();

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

function speedBands(speeds) {
  // The map paints by band. Group separate lines with the same band without joining their endpoints.
  const bands = new Map();
  for (const { properties: { band }, geometry: { coordinates } } of speeds.features) {
    if (!bands.has(band)) bands.set(band, []);
    bands.get(band).push(coordinates);
  }
  return collection(Array.from(bands, ([band, coordinates]) => ({
    type: "Feature",
    properties: { band },
    geometry: { type: "MultiLineString", coordinates },
  })));
}

const feeds = {
  speeds: async () => collection(speedSegments(await speedRows()).map((s) => ({
    type: "Feature",
    properties: { band: s.band, road: s.road },
    geometry: { type: "LineString", coordinates: [s.start, s.end] },
  }))),
  incidents: async () => collection(incidentPoints((await lta(INCIDENTS))?.value).map((p) => ({
    type: "Feature",
    properties: { type: p.type, message: p.message },
    geometry: { type: "Point", coordinates: [p.lon, p.lat] },
  }))),
};

function load(part) {
  const entry = cache.get(part);
  if (entry?.until > Date.now()) return entry.body;
  if (entry?.pending) return entry.pending;
  const pending = feeds[part]().then((body) => {
    cache.set(part, { body, until: Date.now() + TTL });
    return body;
  }).catch((error) => {
    if (entry) {
      cache.set(part, entry);
      return entry.body;
    }
    cache.delete(part);
    throw error;
  });
  cache.set(part, { pending });
  return pending;
}

export default async function handler(req, res) {
  const send = (status, body, cacheable) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheable ? "public, s-maxage=300, stale-while-revalidate=60" : "no-store");
    res.end(JSON.stringify(body));
  };
  const params = new URL(req.url, "http://localhost").searchParams;
  const part = params.get("part");
  if (part !== null && !Object.hasOwn(feeds, part)) return send(400, { error: "Unknown traffic feed" });
  if (!process.env.LTA_KEY) return send(503, { error: "LTA_KEY not set" });
  try {
    const parts = part === null ? Object.keys(feeds) : [part];
    const body = Object.fromEntries(await Promise.all(parts.map(async (name) => [name, await load(name)])));
    if (part === "speeds" && params.get("format") === "bands") body.speeds = speedBands(body.speeds);
    send(200, body, true);
  } catch {
    send(502, { error: "LTA unavailable" });
  }
}
