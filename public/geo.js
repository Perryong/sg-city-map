// Small geometry helpers shared by the layers. Coordinates are [lon, lat].
const R = 6371008.8, RAD = Math.PI / 180;

export function metres(a, b) {
  const x = (b[0] - a[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD), y = (b[1] - a[1]) * RAD;
  return Math.hypot(x, y) * R;
}

// a polyline with the distance to each vertex, for walking along it
export function measure(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + metres(coords[i - 1], coords[i]));
  return { coords, cum, length: cum.at(-1) };
}

export function along(m, d) {
  const { coords, cum } = m;
  d = Math.max(0, Math.min(d, m.length));
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const t = (d - cum[lo]) / (cum[hi] - cum[lo] || 1), a = coords[lo], b = coords[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// The nearest point to p on segment i of the line (the last vertex alone when i is the last), kept between `from`
// and `upTo` metres along: { along, off } in metres, or null when the segment lies outside that stretch.
function onSegment(m, i, p, from, upTo) {
  const k = Math.cos(p[1] * RAD) * RAD * R, xy = (c) => [(c[0] - p[0]) * k, (c[1] - p[1]) * RAD * R];   // metres, p at 0,0
  const [ax, ay] = xy(m.coords[i]);
  if (i === m.coords.length - 1) return m.cum[i] >= from && m.cum[i] <= upTo ? { along: m.cum[i], off: Math.hypot(ax, ay) } : null;
  if (m.cum[i + 1] < from || m.cum[i] > upTo) return null;
  const seg = m.cum[i + 1] - m.cum[i], lo = seg ? Math.max(0, (from - m.cum[i]) / seg) : 0, hi = seg ? Math.min(1, (upTo - m.cum[i]) / seg) : 1;
  const [bx, by] = xy(m.coords[i + 1]), dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = Math.max(lo, Math.min(hi, len2 ? -(ax * dx + ay * dy) / len2 : 0));
  return { along: m.cum[i] + seg * t, off: Math.hypot(ax + dx * t, ay + dy * t) };
}

// The nearest point to p on each segment of the line, in metres: { along, off, dx, dy } with (dx, dy) the way the
// segment runs. `upTo` leaves out the line beyond that far along.
function* segments(m, p, upTo = Infinity) {
  const k = Math.cos(p[1] * RAD) * RAD * R, xy = (c) => [(c[0] - p[0]) * k, (c[1] - p[1]) * RAD * R];   // metres, p at 0,0
  for (let i = 0; i < m.coords.length; i++) {
    if (m.cum[i] > upTo) return;
    const [ax, ay] = xy(m.coords[i]), last = i === m.coords.length - 1, seg = last ? 0 : m.cum[i + 1] - m.cum[i];
    const [bx, by] = last ? [ax, ay] : xy(m.coords[i + 1]), dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const hi = seg ? Math.min(1, (upTo - m.cum[i]) / seg) : 0, t = len2 ? Math.max(0, Math.min(hi, -(ax * dx + ay * dy) / len2)) : 0;
    yield { along: m.cum[i] + seg * t, off: Math.hypot(ax + dx * t, ay + dy * t), dx, dy };
  }
}

// The nearest point on the line to p: how far along the line it is, and how far p is from it (to put a bus on its
// road, order stations along a line, and tell which stations are on it at all), looking no further than `upTo`.
export function project(m, p, upTo = Infinity) {
  let best = { along: 0, off: Infinity };
  for (const r of segments(m, p, upTo)) if (r.off < best.off) best = r;
  return { along: best.along, off: best.off };
}

// A bus at p: where it is on its route line `m`, and which way along the line it is going (dir 1 or -1). Its stops
// `s` (measured, in calling order; `upTo` = how far along them the stop it is coming to is) are the guide, because a
// published line can be drawn either way round, run over the same road twice (out and back) or cross itself:
// - the stretch of its stops it is on: the nearest, before the stop it is coming to, on its own side of the road
// - of the passes of the line near the bus, the one running most nearly the way those stops run
export function onRoute(m, s, p, upTo = Infinity) {
  const sa = project(s, p, upTo).along, c = along(s, sa - 5), d = along(s, sa + 5), k = Math.cos(p[1] * RAD);
  const ux = (d[0] - c[0]) * k, uy = d[1] - c[1], un = Math.hypot(ux, uy) || 1;
  const near = [...segments(m, p)], closest = Math.min(...near.map((r) => r.off));
  let best = null, bestCos = -1;
  for (const r of near) {
    if (r.off > closest + 15) continue;
    const cos = (r.dx * ux + r.dy * uy) / ((Math.hypot(r.dx, r.dy) || 1) * un);   // segment metres vs stops' degrees: both just directions
    if (Math.abs(cos) > bestCos + 1e-9 || (Math.abs(cos) > bestCos - 1e-9 && r.off < best.off)) { best = { ...r, dir: cos < 0 ? -1 : 1 }; bestCos = Math.abs(cos); }
  }
  return { along: best.along, off: best.off, dir: best.dir };
}

// How far along the line p is, counting only the stretch within `reach` metres of `d` along it: the pass of a road
// the line runs over twice that is the one at `d`. null when that stretch comes no nearer than 60 m to p.
export function nearAlong(m, p, d, reach) {
  let best = { along: null, off: 60 };
  for (let i = 0; i < m.coords.length; i++) { const r = onSegment(m, i, p, d - reach, d + reach); if (r && r.off < best.off) best = r; }
  return best.along;
}

// Evenly spaced trains running a line at a steady speed. A loop runs one way round; an end-to-end line runs out and
// back, so half the trains are heading each way. Same clock for everyone, so every viewer sees the same trains.
export function trainDistances(length, loop, speed, headway, tSec) {
  if (!(length > 0)) return [];
  const cycle = loop ? length : 2 * length, n = Math.max(1, Math.floor(cycle / (speed * headway))), out = [];
  for (let k = 0; k < n; k++) {
    const d = (speed * tSec + (k * cycle) / n) % cycle;
    out.push(d <= length ? { d, dir: 1 } : { d: cycle - d, dir: -1 });
  }
  return out;
}

// a plane carried on along its track at its ground speed (knots) for dt seconds
export function deadReckon(lon, lat, gs, trk, dt) {
  const dist = gs * 0.514444 * dt, t = trk * RAD;
  return [lon + (dist * Math.sin(t)) / (R * Math.cos(lat * RAD)) / RAD, lat + (dist * Math.cos(t)) / R / RAD];
}

// great-circle path a → b; longitudes are unwrapped so a path across 180° draws as one line
export function greatCircle(a, b, n = 64) {
  const v = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
  const p = v(a), q = v(b), w = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  if (w < 1e-9) return [a, b];
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, s1 = Math.sin((1 - f) * w) / Math.sin(w), s2 = Math.sin(f * w) / Math.sin(w);
    const x = s1 * p[0] + s2 * q[0], y = s1 * p[1] + s2 * q[1], z = s1 * p[2] + s2 * q[2];
    let lon = Math.atan2(y, x) / RAD;
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD;
    if (out.length) { const prev = out.at(-1)[0]; while (lon - prev > 180) lon -= 360; while (lon - prev < -180) lon += 360; }
    out.push([lon, lat]);
  }
  return out;
}

// compass bearing a → b in degrees (0 = north, clockwise)
export function bearing(a, b) {
  const y = (b[1] - a[1]) * RAD, x = (b[0] - a[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD);
  return ((Math.atan2(x, y) / RAD) + 360) % 360;
}

// The sprite for a vehicle moving (dx, dy) on screen (pixels, y down): which of n frames, and how far to turn it (degrees
// clockwise) to line it up exactly. Frame f is the vehicle turned f x 360/n degrees on the ground, seen by a camera
// looking down `elev` degrees, so it shows on screen at atan2(sin t, sin(elev) cos t). Working from the real on-screen
// direction keeps the sprite along its track whatever the map's pitch, bearing or perspective; the turn covers the
// gap between frames (up to ~17 degrees where the camera squashes them most), small enough not to break the 3D look.
const SHOWN = (elev, n) => Array.from({ length: n }, (_, f) => { const t = (f * 360 / n) * RAD; return Math.atan2(Math.sin(t), Math.sin(elev * RAD) * Math.cos(t)) / RAD; });
const shownFor = {};   // worked out once: this runs for every vehicle on every frame
const turn = (a) => ((((a % 360) + 540) % 360) - 180);
export function screenSprite(dx, dy, elev = 35, n = 16) {
  const want = Math.atan2(dx, -dy) / RAD, shown = (shownFor[`${elev}/${n}`] ||= SHOWN(elev, n));
  let frame = 0, least = Infinity;
  for (let f = 0; f < n; f++) { const gap = Math.abs(turn(want - shown[f])); if (gap < least) { least = gap; frame = f; } }
  return { frame, rot: turn(want - shown[frame]) + 0 };   // + 0: no -0
}

// How far a tap at (x, y) from a vehicle's centre is from its body: a line `half` px each way along its heading (dx, dy).
export function spriteDistance(x, y, dx, dy, half) {
  const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const t = Math.max(-half, Math.min(half, x * ux + y * uy));
  return Math.hypot(x - t * ux, y - t * uy);
}

// How much bigger or smaller the map draws a symbol for its distance from the camera, as a share of its size at the map's
// centre: `depth` is its distance over the centre's. Half the perspective, as MapLibre does for its own symbols.
export const symbolScale = (depth, flat = false) => 0.5 + 0.5 * (flat ? depth : 1 / depth);

// The labels that can be shown without covering each other: earlier ones win. Each is { x, y, w, h }, x and y its centre.
export function clearLabels(labels) {
  const kept = [];
  for (const a of labels) if (!kept.some((b) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h)) kept.push(a);
  return kept;
}

// A bus route's two directions side by side, like a line diagram: `a` in its travel order, `b` (the way back)
// reversed so it runs the same way along the street. Stops across the road from each other (dist <= max) share a
// row; a stop with no partner gets a row of its own, placed by whichever is nearer the row before.
export function ladder(a, b, dist, max) {
  const near = (x, y) => dist(x, y) <= max, rows = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && near(a[i], b[j])) { rows.push([a[i++], b[j++]]); continue; }
    if (j >= b.length) { rows.push([a[i++], null]); continue; }
    if (i >= a.length) { rows.push([null, b[j++]]); continue; }
    const aAlone = a.slice(i + 1, i + 5).some((x) => near(x, b[j])), bAlone = b.slice(j + 1, j + 5).some((y) => near(a[i], y));
    const prev = rows.length ? rows.at(-1)[0] ?? rows.at(-1)[1] : null;
    const aFirst = aAlone !== bAlone ? aAlone : prev == null || dist(prev, a[i]) <= dist(prev, b[j]);
    rows.push(aFirst ? [a[i++], null] : [null, b[j++]]);
  }
  return rows;
}

// ---- weather ----
// A reading at (lon, lat) estimated from the stations that report `key`: each counts by 1 / distance², so a station's
// own spot is its reading. null when none report.
export function idw(stations, key, lon, lat) {
  let sum = 0, wsum = 0;
  for (const s of stations) {
    if (s[key] == null) continue;
    const d2 = ((s.lon - lon) * Math.cos(lat * RAD)) ** 2 + (s.lat - lat) ** 2;
    if (d2 < 1e-12) return s[key];
    sum += s[key] / d2; wsum += 1 / d2;
  }
  return wsum ? sum / wsum : null;
}

// the colour for v on a scale of [value, "#rrggbb"] stops (ascending), as [r, g, b]; clamped at both ends
export function ramp(stops, v) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (v <= stops[0][0]) return rgb(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i], t = (v - a) / (b - a), x = rgb(ca), y = rgb(cb);
      return x.map((c, k) => Math.round(c + (y[k] - c) * t));
    }
  }
  return rgb(stops.at(-1)[1]);
}

// One short streak for a north-up screen. intensity is 0..1. wind is [east, north] in m/s, or null.
// Dry air (below 0.08) and a non-finite intensity draw nothing. Heavier rain is longer and more opaque.
// The streak falls down the screen and leans with the wind. No wind is straight down.
export function rainStreak(intensity, wind) {
  if (!Number.isFinite(intensity) || intensity < 0.08) return null;
  const east = Number.isFinite(wind?.[0]) ? wind[0] : 0;
  const north = Number.isFinite(wind?.[1]) ? wind[1] : 0;
  const len = 8 + intensity * 22;
  const vx = east * 0.07, vy = Math.max(0.35, 1 - north * 0.07), mag = Math.hypot(vx, vy) || 1;
  return { dx: (vx / mag) * len, dy: (vy / mag) * len, alpha: Math.min(1, 0.22 + intensity * 0.7) };
}

// data.gov.sg's traffic camera feed -> [{ id, lon, lat, image, t }], one per camera that has a place, a photo and a
// readable time (a photo of unknown age isn't shown as current)
export function cameraPoints(json) {
  return (json?.items?.[0]?.cameras || [])
    .filter((c) => c.image && c.location?.latitude != null && c.location?.longitude != null)
    .map((c) => ({ id: String(c.camera_id), lon: c.location.longitude, lat: c.location.latitude, image: c.image, t: Date.parse(c.timestamp) }))
    .filter((c) => Number.isFinite(c.t))
    .sort((a, b) => a.id.localeCompare(b.id));
}

// data.gov.sg's free-taxi feed is a FeatureCollection with one MultiPoint. Keep finite [lon, lat] pairs and a
// readable timestamp. A missing feature list, a Point, or a bad coordinate is dropped. The map counts points.
export function taxiPositions(json) {
  const out = { updated: null, points: [] };
  if (!Array.isArray(json?.features)) return out;
  for (const f of json.features) {
    const g = f?.geometry;
    if (g?.type !== "MultiPoint" || !Array.isArray(g.coordinates)) continue;
    const t = Date.parse(f.properties?.timestamp);
    if (out.updated == null && Number.isFinite(t)) out.updated = t;
    for (const pair of g.coordinates) {
      if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) continue;
      out.points.push([pair[0], pair[1]]);
    }
  }
  return out;
}

// LTA gives buses no IDs. Which drawn bus each sighting is: one of the same service, destination and type (LTA reports
// those alike from every stop) that could have driven there since it was last seen, nearest pairs first, else null.
// drawn: [key, { no, dest, type, p, seen }], p its last reported place. The 200 m is because LTA can hold a bus's
// position for up to 36 s and then report the whole drive at once.
// ponytail: two buses of one service running bunched together can still swap.
export function matchBuses(drawn, sightings, now) {
  const pairs = [], used = new Set(), keys = sightings.map(() => null);
  sightings.forEach((s, i) => {
    for (const [key, b] of drawn) {
      if (b.no !== s.no || b.dest !== s.dest || b.type !== s.type) continue;
      const d = metres(b.p, s.p);
      if (d <= Math.min(1000, 200 + (25 * (now - b.seen)) / 1000)) pairs.push([d, key, i]);
    }
  });
  for (const [, key, i] of pairs.sort((a, b) => a[0] - b[0])) if (keys[i] == null && !used.has(key)) { keys[i] = key; used.add(key); }
  return keys;
}

// The taxi feed has no IDs. Match each new position to the nearest previous one within 300 m.
// ponytail: nearest-neighbour matching, so two taxis passing can swap. A move under 15 m is GPS jitter.
const TAXI_CELL = 0.003, TAXI_MATCH_M = 300, TAXI_STILL_M = 15;

function taxiMatches(prevPoints, nextPoints) {
  if (!prevPoints?.length || !nextPoints?.length) return (nextPoints || []).map(() => null);
  const key = (x, y) => `${x},${y}`, grid = new Map();
  prevPoints.forEach((p, i) => {
    const k = key(Math.floor(p[0] / TAXI_CELL), Math.floor(p[1] / TAXI_CELL));
    (grid.get(k) || grid.set(k, []).get(k)).push(i);
  });
  return nextPoints.map((q) => {
    const cx = Math.floor(q[0] / TAXI_CELL), cy = Math.floor(q[1] / TAXI_CELL);
    let best = -1, bd = TAXI_MATCH_M;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const i of grid.get(key(cx + dx, cy + dy)) || []) { const d = metres(prevPoints[i], q); if (d <= bd) { bd = d; best = i; } }
    return best < 0 ? null : { index: best, dist: bd };
  });
}

// Point each taxi along its matched move, degrees clockwise from north. A still taxi keeps its last bearing.
// No match gives null.
export function taxiHeadings(prev, next) {
  if (!prev?.points?.length) return next.map(() => null);
  return taxiMatches(prev.points, next).map((m, n) => {
    if (!m) return null;
    if (m.dist < TAXI_STILL_M) return prev.bearings[m.index] ?? null;
    const p = prev.points[m.index], q = next[n];
    const b = Math.atan2((q[0] - p[0]) * Math.cos(((p[1] + q[1]) / 2) * RAD), q[1] - p[1]) / RAD;
    return (b + 360) % 360;
  });
}

// Where each taxi was a minute ago, or null when it should appear on its new point (no match, or a move under 15 m).
export function taxiGlideFrom(prevPoints, nextPoints) {
  if (!prevPoints?.length) return (nextPoints || []).map(() => null);
  return taxiMatches(prevPoints, nextPoints).map((m) => (m && m.dist >= TAXI_STILL_M ? prevPoints[m.index] : null));
}

// t is 0 at the previous poll and 1 at this one. Outside that, or with no origin, the taxi is on its new point.
export function taxiGlideAt(from, to, t) {
  if (!from || !Number.isFinite(t) || t < 0 || t >= 1) return to;
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

// One position per new point. t of 0 is the old point, t of 1 is the new one, and halfway is the midpoint.
export function taxiGlide(prevPoints, nextPoints, t) {
  const from = taxiGlideFrom(prevPoints, nextPoints);
  return (nextPoints || []).map((q, i) => taxiGlideAt(from[i], q, t));
}

// LTA speed bands: one link from its start to its end. Band is an integer 1 through 8. Anything else is left out.
export function speedSegments(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const r of rows) {
    const band = +r?.SpeedBand, start = [+r?.StartLon, +r?.StartLat], end = [+r?.EndLon, +r?.EndLat];
    if (!start.concat(end).every(Number.isFinite) || !Number.isInteger(band) || band < 1 || band > 8) continue;
    out.push({ id: r.LinkID, road: r.RoadName, category: r.RoadCategory, band, start, end });
  }
  return out;
}

// LTA carpark availability. One place per CarParkID. Location is "lat lon", latitude first. A place with no such
// location is left out. Every finite AvailableLots row for that id is kept. A non-array is no places.
export function carparks(rows) {
  if (!Array.isArray(rows)) return [];
  const latLon = (location) => {
    if (typeof location !== "string") return null;
    const parts = location.trim().split(/\s+/);
    if (parts.length !== 2) return null;
    const lat = +parts[0], lon = +parts[1];
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
  };
  const freeLots = (v) => {
    if (typeof v === "boolean" || v == null || v === "") return null;
    const n = +v;
    return Number.isFinite(n) ? n : null;
  };
  const places = new Map();
  for (const r of rows) {
    if (r?.CarParkID == null || r.CarParkID === "") continue;
    const id = String(r.CarParkID);
    let place = places.get(id);
    if (!place) {
      place = { id, name: r.Development ?? "", area: r.Area ?? "", lat: null, lon: null, lots: [] };
      places.set(id, place);
    }
    if (place.lat == null) {
      const at = latLon(r.Location);
      if (at) { place.lat = at[0]; place.lon = at[1]; }
    }
    const free = freeLots(r?.AvailableLots);
    if (free != null) place.lots.push({ type: r.LotType == null ? "" : String(r.LotType), free });
  }
  const out = [];
  for (const place of places.values()) {
    if (place.lat == null) continue;
    out.push({ id: place.id, name: place.name, area: place.area, lat: place.lat, lon: place.lon, lots: place.lots });
  }
  return out;
}

// NEA PSI, one-hour PM2.5 and UV. A region stays only with a finite 24-hour PSI and a finite label location.
// PM2.5 is that region's one-hour value, or null. UV is the first finite index value, or null.
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
function firstUv(uv) {
  const records = uv?.records;
  if (!Array.isArray(records)) return null;
  for (const rec of records) {
    if (!Array.isArray(rec?.index)) continue;
    for (const row of rec.index) {
      const v = num(row?.value);
      if (v != null) return v;
    }
  }
  return null;
}
export function airReading(psi, pm25, uv) {
  if (!psi || typeof psi !== "object") return { uv: null, regions: [] };
  const bands = psi.items?.[0]?.readings?.psi_twenty_four_hourly;
  const pm = pm25 && typeof pm25 === "object" ? pm25.items?.[0]?.readings?.pm25_one_hourly : null;
  const regions = [];
  for (const r of Array.isArray(psi.regionMetadata) ? psi.regionMetadata : []) {
    const value = num(bands?.[r?.name]);
    const lat = num(r?.labelLocation?.latitude);
    const lon = num(r?.labelLocation?.longitude);
    if (value == null || lat == null || lon == null || typeof r.name !== "string") continue;
    regions.push({ name: r.name, lat, lon, psi: value, pm25: num(pm?.[r.name]) });
  }
  return { uv: firstUv(uv), regions };
}

// NEA 24-hour PSI bands. Below 0, or not a finite number, is null.
const PSI_BANDS = [[50, "Good"], [100, "Moderate"], [200, "Unhealthy"], [300, "Very unhealthy"], [Infinity, "Hazardous"]];
export function psiBand(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  for (const [upto, name] of PSI_BANDS) if (n <= upto) return name;
}

// Degrees above the horizon at Singapore (1.3521 N, 103.8198 E). Geometric centre of the sun.
// A value that is not a Date, or an invalid Date, is null.
const SUN_LAT = 1.3521, SUN_LON = 103.8198, OBLIQUITY = 23.4397 * RAD;
export function sunAltitude(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const days = date.getTime() / 86400000 - 0.5 + 2440588 - 2451545;
  const mean = (357.5291 + 0.98560028 * days) * RAD;
  const centre = (1.9148 * Math.sin(mean) + 0.02 * Math.sin(2 * mean) + 0.0003 * Math.sin(3 * mean)) * RAD;
  const lambda = mean + centre + 102.9372 * RAD + Math.PI;
  const decl = Math.asin(Math.sin(lambda) * Math.sin(OBLIQUITY));
  const ra = Math.atan2(Math.sin(lambda) * Math.cos(OBLIQUITY), Math.cos(lambda));
  const hour = (280.16 + 360.9856235 * days) * RAD + SUN_LON * RAD - ra;
  const phi = SUN_LAT * RAD;
  return Math.asin(Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hour)) / RAD;
}

// True when the sun is below -0.833°, the usual sunrise and sunset with refraction. Null altitude is false.
export function isNight(date) {
  const alt = sunAltitude(date);
  return alt != null && alt < -0.833;
}

// "09-10" is 9.5 minutes. A single number is that many minutes.
// "-" or anything else is null. Each end of a range is clamped to 2..30 before the average,
// so "06-66" cannot become an hour.
export function headwayMinutes(text) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  const one = /^(\d+)$/.exec(s);
  if (one) return +one[1];
  const range = /^(\d+)-(\d+)$/.exec(s);
  if (!range) return null;
  const clamp = (n) => Math.min(30, Math.max(2, n));
  return (clamp(+range[1]) + clamp(+range[2])) / 2;
}

const FREQ_FIELDS = [
  ["amPeak", "AM_Peak_Freq"],
  ["amOff", "AM_Offpeak_Freq"],
  ["pmPeak", "PM_Peak_Freq"],
  ["pmOff", "PM_Offpeak_Freq"],
];

// LTA BusServices rows, in seconds: { "10": { amPeak, amOff, pmPeak, pmOff } }, null where LTA publishes nothing.
// When both directions exist, that band keeps the shorter headway.
export function busHeadways(rows) {
  const services = {};
  if (!Array.isArray(rows)) return services;
  for (const row of rows) {
    const no = typeof row?.ServiceNo === "string" ? row.ServiceNo.trim() : "";
    if (!no) continue;
    let cur = services[no];
    if (!cur) services[no] = cur = { amPeak: null, amOff: null, pmPeak: null, pmOff: null };
    for (const [band, field] of FREQ_FIELDS) {
      const mins = headwayMinutes(typeof row[field] === "string" ? row[field] : "");
      if (mins == null) continue;
      const sec = mins * 60;
      if (cur[band] == null || sec < cur[band]) cur[band] = sec;
    }
  }
  return services;
}

// Which published band applies at `now` (a Date or epoch ms) in Asia/Singapore.
// 06:30 to 08:30 AM peak, 08:30 to 17:00 AM off-peak, 17:00 to 19:00 PM peak, otherwise PM off-peak.
// The start of each band is included. Singapore stays UTC+8.
export function frequencyBand(now) {
  const ms = now instanceof Date ? now.getTime() : now;
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "pmOff";
  const mins = ((ms / 60000 + 8 * 60) % 1440 + 1440) % 1440;
  if (mins >= 6 * 60 + 30 && mins < 8 * 60 + 30) return "amPeak";
  if (mins >= 8 * 60 + 30 && mins < 17 * 60) return "amOff";
  if (mins >= 17 * 60 && mins < 19 * 60) return "pmPeak";
  return "pmOff";
}

// The share link: a query string without the leading #. Empty and bad values are left out, so one bad field
// does not throw away the rest. lat/lon are 5 decimals, zoom 2, bearing and pitch 1.
const VIEW_PLACES = { z: 2, lat: 5, lon: 5, b: 1, p: 1 };
const VIEW_KINDS = new Set(["stop", "service", "station", "plane"]);

export function writeView(state) {
  const parts = [];
  for (const [key, places] of Object.entries(VIEW_PLACES)) {
    const v = state[key];
    if (v == null || v === "" || !Number.isFinite(+v)) continue;
    parts.push(`${key}=${(+v).toFixed(places)}`);
  }
  for (const key of ["on", "wx"]) {
    const v = state[key];
    if (!Array.isArray(v)) continue;
    // An empty list is written, so a link can restore every layer turned off.
    parts.push(`${key}=${v.filter((x) => x != null && x !== "").join(",")}`);
  }
  const sel = state.sel;
  if (sel && VIEW_KINDS.has(sel.kind) && sel.id != null && sel.id !== "") parts.push(`sel=${sel.kind}:${sel.id}`);
  return parts.join("&");
}

export function readView(hash) {
  const out = {};
  const raw = String(hash ?? "").replace(/^#/, "");
  if (!raw) return out;
  const params = new URLSearchParams(raw);
  for (const key of Object.keys(VIEW_PLACES)) {
    if (!params.has(key)) continue;
    const text = params.get(key);
    if (text == null || text.trim() === "") continue;
    const n = +text;
    if (Number.isFinite(n)) out[key] = n;
  }
  for (const key of ["on", "wx"]) {
    if (!params.has(key)) continue;
    const text = params.get(key) ?? "";
    out[key] = text === "" ? [] : text.split(",").filter((x) => x !== "");
  }
  const sel = params.get("sel");
  if (sel) {
    const i = sel.indexOf(":");
    const kind = i > 0 ? sel.slice(0, i) : "";
    const id = i > 0 ? sel.slice(i + 1) : "";
    if (VIEW_KINDS.has(kind) && id !== "") out.sel = { kind, id };
  }
  return out;
}

// LTA train service alerts. The argument is the value object, or the whole response.
// Status 2 is a disruption. Anything else, including a missing body, is normal service
// and keeps no message: a Status 1 note can be about buses.
export function trainAlerts(json) {
  const none = { normal: true, messages: [], segments: [] };
  const v = json?.value && typeof json.value === "object" && !Array.isArray(json.value) ? json.value : json;
  if (!v || typeof v !== "object" || Number(v.Status) !== 2) return none;
  const messages = (Array.isArray(v.Message) ? v.Message : [])
    .map((m) => (typeof m?.Content === "string" ? m.Content.trim() : ""))
    .filter(Boolean);
  const segments = [];
  for (const seg of Array.isArray(v.AffectedSegments) ? v.AffectedSegments : []) {
    const line = String(seg?.Line ?? "").trim();
    if (!line) continue;
    const stations = String(seg?.Stations ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const shuttle = seg?.FreeMRTShuttle == null ? "" : String(seg.FreeMRTShuttle).trim();
    segments.push({ line, stations, shuttle });
  }
  return { normal: false, messages, segments };
}

// LTA incidents. A row with no place, or with nothing to say, is left out.
export function incidentPoints(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const r of rows) {
    const lon = +r?.Longitude, lat = +r?.Latitude;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || typeof r?.Message !== "string" || r.Message === "") continue;
    out.push({ type: r.Type, message: r.Message, lon, lat });
  }
  return out;
}

// Nominatim rows. Keep a finite point and the first three parts of the name. A non-array is no places.
export function placeResults(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const row of rows) {
    const lat = +row?.lat, lon = +row?.lon;
    const name = String(row?.display_name || "").split(", ").slice(0, 3).join(", ").trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    out.push({ name, lon, lat });
    if (out.length === 5) break;
  }
  return out;
}
