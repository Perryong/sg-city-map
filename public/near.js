// What is near a point the browser already has. Coordinates stay in this file.
// The closest 3 stops within 400 m, the nearest 3 taxis within 800 m, and up to 3
// carparks within 800 m with the most free car lots. A missing lot count ranks after a known one.
import { metres } from "./geo.js";

const STOP_M = 400, NEAR_M = 800, N = 3;

function finitePoint(coord) {
  if (!Array.isArray(coord) || !Number.isFinite(+coord[0]) || !Number.isFinite(+coord[1])) return null;
  return [+coord[0], +coord[1]];
}

function withDist(origin, coord) {
  const p = finitePoint(coord);
  if (!p) return null;
  const dist = metres(origin, p);
  return Number.isFinite(dist) ? { coord: p, dist } : null;
}

export function nearMe({ origin, stops = [], taxis = [], carparks = [] }) {
  const stopRows = [];
  for (const s of stops) {
    const row = withDist(origin, s?.coord);
    if (!row || row.dist > STOP_M) continue;
    stopRows.push({ code: s.code, name: s.name, dist: row.dist });
  }
  stopRows.sort((a, b) => a.dist - b.dist);

  const taxiRows = [];
  for (const t of taxis) {
    const row = withDist(origin, t);
    if (!row || row.dist > NEAR_M) continue;
    taxiRows.push(row);
  }
  taxiRows.sort((a, b) => a.dist - b.dist);

  const parkRows = [];
  for (const p of carparks) {
    const row = withDist(origin, p?.coord);
    if (!row || row.dist > NEAR_M) continue;
    parkRows.push({ id: p.id, name: p.name, cars: Number.isFinite(p.cars) ? p.cars : null, dist: row.dist });
  }
  parkRows.sort((a, b) => {
    if (a.cars == null && b.cars == null) return a.dist - b.dist;
    if (a.cars == null) return 1;
    if (b.cars == null) return -1;
    if (a.cars !== b.cars) return b.cars - a.cars;
    return a.dist - b.dist;
  });

  return { stops: stopRows.slice(0, N), taxis: taxiRows.slice(0, N), carparks: parkRows.slice(0, N) };
}

// Under 1000 m, nearest 10 m. From 1000 m, one decimal kilometre.
export function formatDistance(m) {
  if (!Number.isFinite(m) || m < 0) return "";
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

// The soonest bus in one stop's /api/arrivals list. eta is epoch ms, or null when the time is missing.
export function nextArrival(buses) {
  let best = null;
  for (const b of Array.isArray(buses) ? buses : []) {
    if (b?.no == null || b.no === "") continue;
    const t = Date.parse(b.eta);
    const eta = Number.isFinite(t) ? t : null;
    if (!best || (eta != null && (best.eta == null || eta < best.eta))) {
      best = { no: String(b.no), eta, load: typeof b.load === "string" ? b.load : "" };
    }
  }
  return best;
}

// Same words as a stop card: due now, or a whole number of minutes.
export function howSoon(eta, now) {
  if (!Number.isFinite(eta) || !Number.isFinite(now)) return "";
  const mins = Math.max(0, Math.round((eta - now) / 60000));
  return mins === 0 ? "Arr" : `${mins} min`;
}
