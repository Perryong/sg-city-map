// /api/places?q=Jewel: Singapore places from OpenStreetMap via Nominatim.
// OneMap's search refused an unauthenticated call, so this is the geocoder the page can use.
// The query is kept 60 s. A failed lookup is an empty list, not an error the page has to special-case.
import { placeResults } from "../public/geo.js";
import transitRoute from "../lib/transit-route.js";

const TTL = 60 * 1000;
const cache = new Map();

export default async function handler(req, res) {
  const params = new URL(req.url, "http://x").searchParams;
  if (params.get("route") === "1") return transitRoute(req, res);
  const q = (params.get("q") || "").trim();
  const send = (body) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "public, s-maxage=60");
    res.end(JSON.stringify(body));
  };
  if (q.length < 2 || q.length > 80) return send({ places: [] });
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return send(hit.body);
  try {
    const url = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({
      q, format: "jsonv2", countrycodes: "sg", limit: "5",
    });
    const r = await fetch(url, {
      headers: { "User-Agent": "SmallSG/1.0 (https://sg-city-map.vercel.app)", accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const body = { places: placeResults(await r.json()) };
    cache.set(key, { t: Date.now(), body });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    send(body);
  } catch {
    send({ places: [] });
  }
}
