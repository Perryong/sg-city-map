// Local server: static files from public/, plus /api/planes (the ADS-B relay in api/planes.js), /api/arrivals (LTA bus
// positions, api/arrivals.js), /api/traffic (LTA speeds and incidents, api/traffic.js), /api/carparks (free lots,
// api/carparks.js), /api/alerts (LTA train service alerts, api/alerts.js) and /api/frequencies (LTA bus headways,
// api/frequencies.js) and /api/places (address search). Those run as Vercel functions when deployed. Run: node server.mjs (reads LTA_KEY from .env)
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import planes from "./api/planes.js";
import ships from "./lib/ships.js";
import arrivals from "./api/arrivals.js";
import traffic from "./api/traffic.js";
import travelTimes from "./api/travel-times.js";
import erp from "./api/erp.js";
import carparks from "./api/carparks.js";
import alerts from "./api/alerts.js";
import frequencies from "./api/frequencies.js";
import places from "./api/places.js";
import transitRoute from "./lib/transit-route.js";
import weather from "./api/weather.js";
import evCharging from "./api/ev-charging.js";
import stationCrowding from "./api/station-crowding.js";

try { process.loadEnvFile(); } catch {}   // .env is optional

const PORT = +process.env.PORT || 8000;
const ROOT = join(import.meta.dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
http.createServer(async (req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); }
  catch { res.writeHead(400); return res.end("bad request"); }   // a malformed %-escape must not take the server down
  if (path === "/api/planes") return planes(req, res);
  if (path === "/api/ships") return ships(req, res);
  if (path === "/api/arrivals") return arrivals(req, res);
  if (path === "/api/traffic") return traffic(req, res);
  if (path === "/api/travel-times") return travelTimes(req, res);
  if (path === "/api/erp") return erp(req, res);
  if (path === "/api/carparks") return carparks(req, res);
  if (path === "/api/alerts") return alerts(req, res);
  if (path === "/api/frequencies") return frequencies(req, res);
  if (path === "/api/places") return places(req, res);
  if (path === "/api/route") return transitRoute(req, res);
  if (path === "/api/weather") return weather(req, res);
  if (path === "/api/ev-charging") return evCharging(req, res);
  if (path === "/api/station-crowding") return stationCrowding(req, res);
  const file = normalize(join(ROOT, path.endsWith("/") ? path + "index.html" : path));
  if (!file.startsWith(ROOT + sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end("not found"); }
}).listen(PORT, () => console.log(`Small SG on http://localhost:${PORT}`));
