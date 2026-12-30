// Live aircraft from ADS-B (api/planes, relayed by server.mjs from adsb.lol / adsb.fi), carried along their track at
// ground speed between 5 s updates, with the path each has flown since the page opened. Click one for its flight:
// airline, origin and destination from adsbdb, drawn as the great-circle route flown so far and still to fly.
import { deadReckon, greatCircle } from "./geo.js";
import { showCard, updateCard, esc, followButton } from "./ui.js";
import { eased, onActivity } from "./pace.js";
import { mpp } from "./sprites.js";
import { vehicleLayer } from "./vehicle-layer.js";
import { replayTime } from "./replay.js";

const fc = (features) => ({ type: "FeatureCollection", features });
const TRAIL = 60;   // reports kept per plane (5 minutes at 5 s)

// Altitude in feet to colour, in 2,000 ft steps: one row of the sheet each
const ALTITUDES = [[0, "#e8590c"], [8000, "#c2255c"], [20000, "#5f3dc4"], [38000, "#1864ab"]];
const STEP = 2000, ROWS = 20;
export const altitudeRow = (feet) => Math.max(0, Math.min(ROWS - 1, Math.round(feet / STEP)));
export function altitudeColour(feet) {
  const i = Math.max(1, ALTITUDES.findIndex(([f]) => f >= feet)), [[f0, c0], [f1, c1]] = [ALTITUDES[i - 1], ALTITUDES[i]];
  const part = (c, k) => parseInt(c.slice(k, k + 2), 16), t = (feet - f0) / (f1 - f0);
  return `rgb(${[1, 3, 5].map((k) => Math.round(part(c0, k) + (part(c1, k) - part(c0, k)) * t)).join(", ")})`;
}

// The sheet's columns are outlines: white by day, thicker the smaller the plane is drawn, so it stays about 1.5 px on
// screen; then the warm glow at night.
const OUTLINE = [[3.3, "#fff"], [2.2, "#fff"], [1.5, "#fff"], [4, "#ffe7a3"]];
const CELL = 64;   // css px at full size; the plane itself is 43
function planeSheet() {
  const c = document.createElement("canvas"); c.width = CELL * 2 * OUTLINE.length; c.height = CELL * 2 * ROWS;
  const g = c.getContext("2d");
  const shape = new Path2D("M0 -21Q3.2 -18 3.2 -10V-4L21 6V10L3.2 5L2.6 14L8.5 19V21.5L0 19.5L-8.5 21.5V19L-2.6 14L-3.2 5L-21 10V6L-3.2 -4V-10Q-3.2 -18 0 -21Z");
  g.lineJoin = "round";
  for (let row = 0; row < ROWS; row++) OUTLINE.forEach(([width, colour], col) => {
    g.setTransform(2, 0, 0, 2, (col + 0.5) * CELL * 2, (row + 0.5) * CELL * 2);
    g.lineWidth = width * 2; g.strokeStyle = colour; g.stroke(shape);
    g.fillStyle = altitudeColour(row * STEP); g.fill(shape);
  });
  return c;
}
const planeSize = (zoom) => 0.45 + 0.55 * Math.max(0, Math.min(1, (zoom - 8) / 6));

export function initPlanes(map, app) {
  map.addSource("plane-trails", { type: "geojson", data: fc([]) });
  map.addSource("plane-route", { type: "geojson", data: fc([]) });
  map.addLayer({ id: "plane-trail", type: "line", source: "plane-trails", paint: { "line-color": "#5f3dc4", "line-width": 1.2, "line-opacity": 0.35 } });
  map.addLayer({ id: "plane-route-flown", type: "line", source: "plane-route", filter: ["==", ["get", "kind"], "flown"], paint: { "line-color": "#1864ab", "line-width": 2.2 } });
  map.addLayer({ id: "plane-route-ahead", type: "line", source: "plane-route", filter: ["==", ["get", "kind"], "ahead"], paint: { "line-color": "#1864ab", "line-width": 2.2, "line-dasharray": [2, 2] } });
  const planes3d = vehicleLayer(map, { id: "plane", flat: true, vehicles: planeSprites,
    sheet: { img: planeSheet(), cell: CELL * 2, frames: OUTLINE.length, rows: ROWS, size: planeSize },
    labels: { size: 11, haloWidth: 1.4, dy: 24, minzoom: 10, hide: true },
    // half a pixel a frame at 250 m/s
    repaintIn: () => (eased() || app.replay.at() != null ? null : Math.min(250, (500 * mpp(map.getZoom())) / 250)) });
  map.addLayer(planes3d.layer);
  app.groups.planes = ["plane", "plane-trail", "plane-route-flown", "plane-route-ahead"];

  const planes = new Map();   // hex -> { a: latest report, at: when it arrived, trail }
  let selected = null, pending = false, replaying = false;
  async function poll() {
    if (pending) return;
    pending = true;
    try {
      const r = await fetch("api/planes", { cache: "no-store", signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (!Array.isArray(j.ac)) throw new Error("bad aircraft payload");
      const at = Date.now();
      const reports = j.ac.filter((a) => a?.h && Number.isFinite(a.lat) && Number.isFinite(a.lon));
      for (const a of reports) {
        a.alt = a.alt === "ground" ? 0 : +a.alt || 0;
        const p = planes.get(a.h) || { trail: [] };
        p.trail.push([a.lon, a.lat]); if (p.trail.length > TRAIL) p.trail.shift();
        planes.set(a.h, { ...p, a, at });
      }
      for (const [h, p] of planes) if (at - p.at > 60000) planes.delete(h);
      if (!eased()) map.triggerRepaint();
      if (!Number.isFinite(j.now) || at - j.now < 60_000) app.replay.capture("planes", at, () => reports);
    } catch (e) { console.warn("planes", e); }
    finally { pending = false; }
  }
  const ready = poll(); setInterval(poll, 5000);

  const now = (p) => (p.a.gs && p.a.trk != null && p.a.alt > 0 ? deadReckon(p.a.lon, p.a.lat, p.a.gs, p.a.trk, Math.min(30, (Date.now() - p.at) / 1000)) : [p.a.lon, p.a.lat]);
  function planeSprites() {
    const size = planeSize(map.getZoom()), frame = app.night?.on() ? 3 : size < 0.57 ? 0 : size < 0.84 ? 1 : 2;
    const sprite = (a, at, capturedAt) => {
      const f = a.f || a.r || a.h;
      return { at, heading: a.trk || 0, frame, row: altitudeRow(a.alt), label: { text: f, color: "#3b2f80", halo: "#fff" },
        properties: { h: a.h, f, ...(capturedAt != null && { capturedAt }) } };
    };
    if (app.replay.at() == null) return [...planes.values()].map((p) => sprite(p.a, now(p)));
    const captured = app.replay.frame("planes");
    return captured ? captured.data.map((a) => sprite(a, [a.lon, a.lat], captured.at)) : [];
  }
  // the trails and the route, which end at the plane: twice a second is close enough that the plane covers the gap
  function drawLines(force = false) {
    if (app.replay.at() != null || (!force && eased())) return;
    map.getSource("plane-trails").setData(fc([...planes.values()].filter((p) => p.trail.length > 1)
      .map((p) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [...p.trail, now(p)] } }))));
    if (selected) drawRoute();
  }
  setInterval(drawLines, 500);
  onActivity(() => { if (!eased()) map.triggerRepaint(); });
  function drawReplay() {
    map.triggerRepaint();
    const on = app.replay.at() != null;
    if (!on) drawLines(true);
    else if (!replaying) {
      map.getSource("plane-trails").setData(fc([]));
      map.getSource("plane-route").setData(fc([]));
    }
    replaying = on;
  }

  // ---- a plane's card and route ----
  let route = null;   // { o: [lon,lat], d: [lon,lat] } from adsbdb
  function drawRoute() {
    const p = planes.get(selected); if (!p) return;
    const c = now(p), feats = [];
    if (route) feats.push({ type: "Feature", properties: { kind: "flown" }, geometry: { type: "LineString", coordinates: greatCircle(route.o, c) } },
      { type: "Feature", properties: { kind: "ahead" }, geometry: { type: "LineString", coordinates: greatCircle(c, route.d) } });
    map.getSource("plane-route").setData(fc(feats));
  }
  const airport = (x) => (x ? `<b>${esc(x.iata_code || x.icao_code)}</b> ${esc(x.name)}<br><span class="sub">${esc(x.municipality)}, ${esc(x.country_name)}</span>` : "?");
  const facts = (a) => `<table>
      <tr><td>Altitude</td><td>${a.alt ? a.alt.toLocaleString() + " ft" : "On the ground"}${a.vr ? ` (${a.vr > 0 ? "climbing" : "descending"} ${Math.abs(a.vr).toLocaleString()} ft/min)` : ""}</td></tr>
      <tr><td>Speed</td><td>${a.gs ? Math.round(a.gs) + " kt (" + Math.round(a.gs * 1.852) + " km/h)" : "–"}</td></tr>
      <tr><td>Heading</td><td>${a.trk != null ? Math.round(a.trk) + "°" : "–"}</td></tr>
      <tr><td>Aircraft</td><td>${esc(a.t || "?")} · ${esc(a.r || a.h)}</td></tr></table>`;
  async function showPlane(h) {
    if (app.replay.at() != null) return;
    const p = planes.get(h); if (!p) return;
    const a = p.a; selected = h; route = null;
    const head = `<h2>${esc(a.f || a.r || a.h)}</h2>${followButton("plane", String(h))}`;
    const id = showCard(`${head}<div class="card-details">${facts(a)}<p class="sub">Looking up the flight…</p></div>`, () => { selected = null; route = null; map.getSource("plane-route").setData(fc([])); }, { kind: "plane", id: String(h) });
    const get = (u) => fetch(u).then((r) => r.json()).then((j) => (typeof j.response === "object" ? j.response : null)).catch(() => null);
    const [fr, ac] = await Promise.all([a.f ? get(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(a.f)}`) : null, get(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(a.h)}`)]);
    if (selected !== h) return;
    const f = fr?.flightroute, craft = ac?.aircraft;
    if (f?.origin && f?.destination) { route = { o: [f.origin.longitude, f.origin.latitude], d: [f.destination.longitude, f.destination.latitude] }; drawRoute(); }
    updateCard(id, `<p class="sub">${esc(f?.airline?.name || craft?.registered_owner || "")}</p>
      ${f ? `<h3>Route</h3><table><tr><td>From</td><td>${airport(f.origin)}</td></tr><tr><td>To</td><td>${airport(f.destination)}</td></tr></table>` : `<p class="sub">Route unknown for this callsign.</p>`}
      <h3>Now</h3>${facts(planes.get(h)?.a || a)}${craft ? `<p class="sub">${esc(craft.manufacturer)} ${esc(craft.type)}</p>` : ""}
      <p class="note">Position: live ADS-B (adsb.lol / adsb.fi). Route: adsbdb, by callsign; the line is the great-circle path, not the filed flight plan.</p>`);
  }
  app.onClick("plane", ({ properties: { h, capturedAt } }) => {
    if (app.replay.at() == null) {
      if (capturedAt == null) showPlane(h);
      return;
    }
    const frame = app.replay.frame("planes");
    const a = frame && frame.at === capturedAt && frame.data.find((report) => report.h === h);
    if (a) showCard(`<h2>${esc(a.f || a.r || a.h)}</h2>${facts(a)}<p class="note">Captured in this tab at ${replayTime(frame.at)} · ADS-B</p>`);
  }, {
    group: "Planes", key: (p) => p.h, label: (p) => `Flight ${p.f}`,
  }, planes3d);
  const where = (id) => { const p = planes.get(String(id)); return p ? now(p) : null; };
  return { count: () => planes.size, where, show: showPlane, ready, drawReplay };
}
