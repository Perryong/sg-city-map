const FEED = "https://datamall2.mytransport.sg/ltaodataservice/EstTravelTimes";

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
  if (!process.env.LTA_KEY) return send(503, { error: "Travel times are not configured" });
  try {
    const response = await fetch(FEED, {
      headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("LTA unavailable");
    const { value } = await response.json();
    if (!Array.isArray(value)) throw new Error("Invalid travel-time response");
    const directions = new Map();
    for (const row of value) {
      if (!row) continue;
      const { Name: road, Direction: direction, FarEndPoint: toward, StartPoint: from, EndPoint: to, EstTime: minutes } = row;
      if (![road, toward, from, to].every((label) => typeof label === "string" && label.trim()) ||
          (direction !== 1 && direction !== 2) || !Number.isInteger(minutes) || minutes < 0) continue;
      const key = JSON.stringify([road, direction, toward]);
      if (!directions.has(key)) directions.set(key, { road, direction, toward, segments: [] });
      directions.get(key).segments.push({ from, to, minutes });
    }
    if (value.length && !directions.size) throw new Error("No usable travel times");
    return send(200, { directions: [...directions.values()] }, "public, s-maxage=300");
  } catch {
    return send(502, { error: "LTA travel times unavailable" });
  }
}
