import { CROWD_FEEDS } from "../public/station-crowding.js";

const FEED = "https://datamall2.mytransport.sg/ltaodataservice/PCDRealTime";
const CACHE_MS = 60_000;
const LEVELS = new Map([["l", "light"], ["m", "moderate"], ["h", "crowded"]]);
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const cache = new Map();

function readings(value) {
  if (!Array.isArray(value)) throw new Error("Invalid station crowding feed");
  const stations = {};
  for (const row of value) {
    const code = row?.Station;
    if (typeof code !== "string" || !/^[A-Z]{2}(?:\d{1,2}[A-Z]?|C)$/.test(code)) continue;
    if (!TIMESTAMP.test(row.StartTime) || !TIMESTAMP.test(row.EndTime)) continue;
    const startsAt = Date.parse(row.StartTime), endsAt = Date.parse(row.EndTime);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt >= endsAt) continue;
    if (stations[code]?.startsAt >= startsAt) continue;
    stations[code] = { level: LEVELS.get(row.CrowdLevel) ?? null, startsAt, endsAt };
  }
  if (value.length && !Object.keys(stations).length) throw new Error("No usable station readings");
  return stations;
}

async function fetchLine(line, key) {
  const url = new URL(FEED);
  url.searchParams.set("TrainLine", line);
  const response = await fetch(url, {
    headers: { AccountKey: key, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("LTA station crowding unavailable");
  const payload = await response.json();
  return { line, stations: readings(payload?.value) };
}

function loadLine(line, key) {
  const entry = cache.get(line);
  if (entry?.pending) return entry.pending;
  if (entry?.until > Date.now()) return entry;
  const pending = fetchLine(line, key).then((body) => {
    const result = { body, until: Date.now() + CACHE_MS };
    cache.set(line, result);
    return result;
  }).catch((error) => {
    cache.delete(line);
    throw error;
  });
  cache.set(line, { pending });
  return pending;
}

export default async function handler(req, res) {
  const send = (status, body, cacheControl = "no-store") => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheControl);
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { error: "Method not allowed" });
  }
  const lines = new URL(req.url, "http://localhost").searchParams.getAll("line");
  const [line] = lines;
  if (lines.length !== 1 || !CROWD_FEEDS.includes(line)) return send(400, { error: "Unsupported train line" });
  const key = process.env.LTA_KEY;
  if (!key) return send(503, { error: "Station crowding is not configured" });
  try {
    const { body, until } = await loadLine(line, key);
    const seconds = Math.max(0, Math.floor((until - Date.now()) / 1000));
    return send(200, body, `public, s-maxage=${seconds}`);
  } catch {
    return send(502, { error: "LTA station crowding unavailable" });
  }
}
