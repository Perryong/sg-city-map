const FEED = "https://api.facha.dev/v1/ship/radius/1.25/103.83/30";
const TTL = 60_000;
export const MAX_SHIP_AGE = 15 * 60_000;
const text = (v) => typeof v === "string" ? v.trim().slice(0, 100) : "";
const bearing = (v) => Number.isFinite(v) && v >= 0 && v < 360;
let cache, pending, retryAt = 0;

export function shipFeatures(rows, now) {
  if (!Array.isArray(rows)) throw new Error("Invalid AIS snapshot");
  const ships = new Map();
  for (const r of rows) {
    const id = String(r?.mmsi), at = Date.parse(r?.timestamp);
    if (!/^\d{9}$/.test(id) || !Number.isFinite(at) || at < now - MAX_SHIP_AGE || at > now + 60_000) continue;
    const { latitude, longitude, courseOverGround, heading, speedOverGround } = r;
    if (![latitude, longitude].every(Number.isFinite) || latitude < 0.9 || latitude > 1.6 || longitude < 103.5 || longitude > 104.2) continue;
    if ((ships.get(id)?.properties.at ?? -Infinity) >= at) continue;
    const course = bearing(courseOverGround) ? courseOverGround : bearing(heading) ? heading : null;
    const speed = Number.isFinite(speedOverGround) && speedOverGround >= 0 && speedOverGround < 102.3 ? speedOverGround : null;
    ships.set(id, {
      type: "Feature", geometry: { type: "Point", coordinates: [longitude, latitude] },
      properties: { id, at, course, speed, name: text(r.name), category: text(r.vesselType), destination: text(r.destination) },
    });
  }
  return [...ships.values()];
}

async function load() {
  const now = Date.now();
  if (cache?.until > now) return cache;
  if (pending) return pending;
  if (now < retryAt) throw new Error("AIS feed in retry delay");
  pending = (async () => {
    try {
      const response = await fetch(FEED, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("AIS feed unavailable");
      const features = shipFeatures(await response.json(), Date.now());
      cache = { body: JSON.stringify({ type: "FeatureCollection", features }), until: Date.now() + TTL };
      return cache;
    } catch (error) {
      retryAt = Date.now() + TTL;
      throw error;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET");
    return res.end('{"error":"Method not allowed"}');
  }
  try {
    const { body, until } = await load();
    res.statusCode = 200;
    res.setHeader("Cache-Control", `public, s-maxage=${Math.max(0, Math.floor((until - Date.now()) / 1000))}`);
    return res.end(body);
  } catch {
    res.statusCode = 502;
    return res.end('{"error":"AIS ship positions unavailable"}');
  }
}
