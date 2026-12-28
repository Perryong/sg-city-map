const ONE_MAP = "https://www.onemap.gov.sg/api/public/routingsvc/route";
const AUTH = "https://www.onemap.gov.sg/api/auth/post/getToken";
const TOKEN_BUFFER = 60_000;
let session, authenticating, retryAfter = 0;

async function sessionToken(email, password, rejected) {
  if (session && session.token !== rejected && session.expires > Date.now() + TOKEN_BUFFER) return session.token;
  if (Date.now() < retryAfter) throw new Error("OneMap authentication unavailable");
  authenticating ??= fetch(AUTH, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  }).then(async (response) => {
    if (!response.ok) throw new Error("OneMap authentication unavailable");
    const { access_token: token, expiry_timestamp } = await response.json();
    const expires = Number(expiry_timestamp) * 1000;
    if (typeof token !== "string" || !token || !Number.isFinite(expires) || expires <= Date.now() + TOKEN_BUFFER) {
      throw new Error("Invalid OneMap token");
    }
    session = { token, expires };
    return token;
  }).catch((error) => {
    retryAfter = Date.now() + 30_000;
    throw error;
  }).finally(() => { authenticating = null; });
  return authenticating;
}
const singaporeClock = new Intl.DateTimeFormat("en-SG", {
  timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const MODE = new Map([["WALK", "walk"], ["BUS", "bus"], ["SUBWAY", "rail"], ["RAIL", "rail"], ["TRAM", "rail"]]);

function inside(lat, lon) {
  return lat >= 1.15 && lat <= 1.48 && lon >= 103.58 && lon <= 104.1;
}

function parsePoint(value) {
  if (typeof value !== "string" || !/^\d{1,3}(?:\.\d{1,12})?,\d{1,3}(?:\.\d{1,12})?$/.test(value)) return null;
  const [lat, lon] = value.split(",").map(Number);
  return inside(lat, lon) ? [lat, lon].join(",") : null;
}

function decode(points) {
  if (typeof points !== "string" || !points.length || points.length > 150_000) return null;
  const coords = [];
  let i = 0, lat = 0, lon = 0;
  const delta = () => {
    let value = 0;
    for (let shift = 0; shift <= 25 && i < points.length; shift += 5) {
      const digit = points.charCodeAt(i++) - 63;
      if (digit < 0 || digit > 63) break;
      value |= (digit & 31) << shift;
      if (digit < 32) return value & 1 ? ~(value >> 1) : value >> 1;
    }
    return NaN;
  };
  while (i < points.length) {
    lat += delta();
    lon += delta();
    if (!inside(lat / 1e5, lon / 1e5)) return null;
    coords.push([lon / 1e5, lat / 1e5]);
  }
  return coords.length >= 2 ? coords : null;
}

const seconds = (value) => Number.isFinite(value) && value >= 0;
export function routeItinerary(itineraries) {
  for (const trip of itineraries) {
    if (!seconds(trip?.duration) || !Array.isArray(trip.legs) || !trip.legs.length) continue;
    const legs = trip.legs.map((leg) => {
      const mode = MODE.get(leg?.mode);
      const coordinates = decode(leg?.legGeometry?.points);
      if (!mode || !seconds(leg.duration)) return null;
      return {
        mode, coordinates, duration: leg.duration, service: String(leg.route ?? ""),
        name: String(leg.routeLongName ?? ""), from: String(leg.from?.name ?? ""),
        to: String(leg.to?.name ?? ""), stop: String(leg.from?.stopCode ?? ""),
      };
    });
    if (legs.every(Boolean) && legs.some((leg) => leg.coordinates)) return { duration: trip.duration, legs };
  }
  return null;
}

export default async function handler(req, res) {
  function send(status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(body));
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { error: "Method not allowed" });
  }
  const params = new URL(req.url, "http://localhost").searchParams;
  const start = parsePoint(params.get("from")), end = parsePoint(params.get("to"));
  if (!start || !end || start === end) return send(400, { error: "Choose two different locations in Singapore." });
  const { ONEMAP_ROUTING_TOKEN: suppliedToken, ONEMAP_EMAIL: email, ONEMAP_EMAIL_PASSWORD: password } = process.env;
  const canRenew = Boolean(email && password);
  if (!suppliedToken && !canRenew) return send(503, { error: "Transit directions are unavailable." });
  const parts = Object.fromEntries(singaporeClock.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  const query = new URLSearchParams({
    start, end, routeType: "pt", mode: "TRANSIT", numItineraries: "3",
    date: `${parts.month}-${parts.day}-${parts.year}`, time: `${parts.hour}:${parts.minute}:${parts.second}`,
  });
  try {
    const routeWith = (token) => fetch(`${ONE_MAP}?${query}`, {
      headers: { Authorization: token, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000), redirect: "error",
    });
    const token = canRenew ? await sessionToken(email, password) : suppliedToken;
    let response = await routeWith(token);
    if (response.status === 401 && canRenew) {
      await response.body?.cancel();
      response = await routeWith(await sessionToken(email, password, token));
    }
    if (!response.ok) throw new Error("OneMap unavailable");
    const data = await response.json();
    const trips = data?.plan?.itineraries;
    if ((!trips && Number(data?.error?.id) === 404) || (Array.isArray(trips) && !trips.length)) {
      return send(404, { error: "No public-transport route found." });
    }
    if (!Array.isArray(trips)) throw new Error("Invalid OneMap response");
    const route = routeItinerary(trips);
    if (!route) throw new Error("Unreadable OneMap routes");
    return send(200, route);
  } catch {
    return send(502, { error: "Transit directions are unavailable. Try again shortly." });
  }
}
