// /api/frequencies: each bus service's headway from LTA DataMall BusServices.
// The AccountKey stays on the server (env LTA_KEY). The payload is kept 6 hours per warm instance.
// A failed fetch with nothing saved is 502.
import { busHeadways } from "../public/geo.js";

const FEED = "https://datamall2.mytransport.sg/ltaodataservice/BusServices";
const TTL = 6 * 60 * 60 * 1000, PAGE = 500, MAX_PAGES = 10;

let cache = null; // { t, body }

async function lta(url) {
  const r = await fetch(url, {
    headers: { AccountKey: process.env.LTA_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`LTA ${r.status}`);
  return r.json();
}

async function serviceRows() {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const skip = page * PAGE;
    const json = await lta(skip ? `${FEED}?$skip=${skip}` : FEED);
    if (!Array.isArray(json?.value)) throw new Error("LTA shape");
    rows.push(...json.value);
    if (json.value.length < PAGE) break;
  }
  return rows;
}

export default async function handler(req, res) {
  const send = (status, body, cacheable) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", cacheable ? "public, s-maxage=21600" : "no-store");
    res.end(JSON.stringify(body));
  };
  if (!process.env.LTA_KEY) return send(503, { error: "LTA_KEY not set" });
  if (cache && Date.now() - cache.t < TTL) return send(200, cache.body, true);
  try {
    const body = { services: busHeadways(await serviceRows()) };
    cache = { t: Date.now(), body };
    send(200, body, true);
  } catch {
    if (cache) return send(200, cache.body, true);
    send(502, { error: "LTA unavailable" });
  }
}
