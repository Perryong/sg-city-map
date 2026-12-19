const FEED = "https://datamall2.mytransport.sg/ltaodataservice/EVCBatch";
const DOWNLOAD_HOSTS = new Set([
  "dmprod-datasets.s3.ap-southeast-1.amazonaws.com",
  "dm-traffic-flow-data.s3.ap-southeast-1.amazonaws.com",
]);
const CACHE_MS = 60_000;
let cache, pending;

const text = (value) => typeof value === "string" ? value.trim() : "";
const number = (value) => typeof value === "number" || text(value) ? Number(value) : NaN;

function operators(chargers) {
  const groups = new Map();
  for (const charger of chargers) {
    if (!charger || typeof charger !== "object" || Array.isArray(charger)) continue;
    const name = text(charger.operator);
    if (!groups.has(name)) groups.set(name, { name, chargers: 0, available: 0, unknown: 0, plugs: new Map() });
    const group = groups.get(name);
    group.chargers++;
    const status = String(charger.status);
    if (status === "1") group.available++;
    else if (status !== "0" && status !== "100") group.unknown++;
    for (const plug of Array.isArray(charger.plugTypes) ? charger.plugTypes : []) {
      const type = text(plug?.plugType);
      const current = text(plug?.current);
      const power = number(plug?.powerRating);
      const kw = Number.isFinite(power) && power > 0 ? power : null;
      if (type || current || kw) group.plugs.set(JSON.stringify([type, current, kw]), { type, current, kw });
    }
  }
  return [...groups.values()].map((group) => ({ ...group, plugs: [...group.plugs.values()] }));
}

function snapshot(batch) {
  const stamp = text(batch?.LastUpdatedTime);
  const updatedAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp)
    ? new Date(stamp.replace(" ", "T") + "+08:00").toISOString()
    : null;
  const rows = batch?.evLocationsData;
  if (!updatedAt || !Array.isArray(rows)) throw new Error("Invalid EV batch");

  const locations = new Map();
  for (const row of rows) {
    // The island-wide file spells longitude "longtitude" and puts numeric kW in powerRating.
    const lon = number(row?.longtitude ?? row?.longitude), lat = number(row?.latitude);
    if (!Number.isFinite(lon) || Math.abs(lon) > 180 || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
    if (!Array.isArray(row.chargingPoints)) continue;
    const details = operators(row.chargingPoints);
    if (!details.length) continue;
    const id = `${lon},${lat}`;
    if (!locations.has(id)) locations.set(id, { id, coordinates: [lon, lat], stations: [] });
    locations.get(id).stations.push({ name: text(row.name), address: text(row.address), operators: details });
  }
  if (rows.length && !locations.size) throw new Error("No usable EV locations");
  return { updatedAt, locations: [...locations.values()] };
}

async function load(key) {
  const signal = AbortSignal.timeout(15_000);
  const index = await fetch(FEED, { headers: { AccountKey: key, accept: "application/json" }, redirect: "error", signal });
  if (!index.ok) throw new Error("LTA EV index unavailable");
  const url = new URL((await index.json())?.value?.[0]?.Link);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !DOWNLOAD_HOSTS.has(url.hostname) || !url.pathname.startsWith("/ev-batch/")) {
    throw new Error("Invalid EV download URL");
  }
  const file = await fetch(url.href, { redirect: "error", signal });
  if (!file.ok) throw new Error("LTA EV batch unavailable");
  return snapshot(await file.json());
}

export default async function handler(req, res) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", status === 200 ? "public, s-maxage=60" : "no-store");
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { error: "Method not allowed" });
  }
  const key = process.env.LTA_KEY;
  if (!key) return send(503, { error: "EV charging is not configured" });
  if (cache && Date.now() - cache.at < CACHE_MS) return send(200, cache.body);
  try {
    pending ??= load(key).then((body) => {
      cache = { at: Date.now(), body };
      return body;
    }).finally(() => { pending = null; });
    send(200, await pending);
  } catch {
    send(502, { error: "LTA EV charging data unavailable" });
  }
}
