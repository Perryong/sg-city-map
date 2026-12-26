const FEED = "https://datamall2.mytransport.sg/ltaodataservice/PubFloodAlerts";
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const time = (value) => stamp.test(value) ? Date.parse(value) : NaN;

export function activeFloodAlerts(rows, now) {
  if (!Array.isArray(rows)) throw new Error("Invalid flood feed");
  const events = new Map();
  for (const row of rows) {
    if (row?.status !== "Actual" || row.senderName !== "PUB" || row.event !== "Flood") continue;
    if (row.msgType !== "Alert" && row.msgType !== "Cancel") continue;
    const issued = time(row.dateTime);
    const area = typeof row.areaDesc === "string" ? row.areaDesc.trim() : "";
    if (!area || !Number.isFinite(issued) || issued > now) continue;
    // The public sample matches cancellations by area. It gives cancels their own IDs.
    const key = area.toLowerCase().replace(/\s+/g, " ");
    const prev = events.get(key);
    if (!prev || issued > prev.issued || (issued === prev.issued && row.msgType === "Cancel")) {
      events.set(key, { row, area, issued });
    }
  }
  return [...events.values()].flatMap(({ row, area, issued }) => {
    const expires = time(row.expires);
    const point = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s+\d+(?:\.\d+)?$/.exec(row.circle?.trim?.());
    if (row.msgType !== "Alert" || !(expires > now) || !point) return [];
    const [, lat, lon] = point.map(Number);
    if (lat < 1 || lat > 1.6 || lon < 103.5 || lon > 104.2) return [];
    return [{
      type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { area, issued, expires, description: row.description ?? "", instruction: row.instruction ?? "" },
    }];
  });
}

export default async function handler(req, res) {
  function send(status, body, cache = "no-store") {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cache);
    res.end(JSON.stringify(body));
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { error: "Method not allowed" });
  }
  if (!process.env.LTA_KEY) return send(503, { error: "Flood alerts are not configured" });
  try {
    const response = await fetch(FEED, {
      headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("LTA unavailable");
    const { value } = await response.json();
    const features = activeFloodAlerts(value, Date.now());
    return send(200, { type: "FeatureCollection", features }, "public, s-maxage=60");
  } catch {
    return send(502, { error: "PUB flood alerts unavailable" });
  }
}
