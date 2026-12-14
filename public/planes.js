// Live aircraft from ADS-B (api/planes, relayed by server.mjs from adsb.lol / adsb.fi), carried along their track at
// ground speed between 5 s updates, with the path each has flown since the page opened. Click one for its flight:
// airline, origin and destination from adsbdb, drawn as the great-circle route flown so far and still to fly.
import { deadReckon, greatCircle, sdfAlpha } from "./geo.js";
import { showCard, updateCard, esc, followButton } from "./ui.js";
import { eased } from "./pace.js";

const fc = (features) => ({ type: "FeatureCollection", features });
const TRAIL = 60;   // reports kept per plane (5 minutes at 5 s)

// a plane silhouette pointing north, drawn once as a real distance field (sdfAlpha), so it can be tinted by altitude
// and take a halo. 64 px leaves ~10 px round the 43 px plane for that halo; a hard-edged mask there filled the whole
// square instead.
function planeIcon() {
  const S = 64, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d", { willReadFrequently: true }); g.translate(S / 2, S / 2); g.fillStyle = "#000";
  g.beginPath();
  g.moveTo(0, -21); g.quadraticCurveTo(3.2, -18, 3.2, -10); g.lineTo(3.2, -4); g.lineTo(21, 6); g.lineTo(21, 10); g.lineTo(3.2, 5);
  g.lineTo(2.6, 14); g.lineTo(8.5, 19); g.lineTo(8.5, 21.5); g.lineTo(0, 19.5); g.lineTo(-8.5, 21.5); g.lineTo(-8.5, 19); g.lineTo(-2.6, 14);
  g.lineTo(-3.2, 5); g.lineTo(-21, 10); g.lineTo(-21, 6); g.lineTo(-3.2, -4); g.lineTo(-3.2, -10); g.quadraticCurveTo(-3.2, -18, 0, -21);
  g.fill();
  const img = g.getImageData(0, 0, S, S), mask = [];
  for (let i = 3; i < img.data.length; i += 4) mask.push(img.data[i] > 127);
  sdfAlpha(mask, S, S).forEach((a, i) => { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 0; img.data[i * 4 + 3] = a; });
  return img;
}

export function initPlanes(map, app) {
  map.addImage("plane", planeIcon(), { sdf: true });
  map.addSource("planes", { type: "geojson", data: fc([]) });
  map.addSource("plane-trails", { type: "geojson", data: fc([]) });
  map.addSource("plane-route", { type: "geojson", data: fc([]) });
  const alt = ["interpolate", ["linear"], ["get", "alt"], 0, "#e8590c", 8000, "#c2255c", 20000, "#5f3dc4", 38000, "#1864ab"];
  map.addLayer({ id: "plane-trail", type: "line", source: "plane-trails", paint: { "line-color": "#5f3dc4", "line-width": 1.2, "line-opacity": 0.35 } });
  map.addLayer({ id: "plane-route-flown", type: "line", source: "plane-route", filter: ["==", ["get", "kind"], "flown"], paint: { "line-color": "#1864ab", "line-width": 2.2 } });
  map.addLayer({ id: "plane-route-ahead", type: "line", source: "plane-route", filter: ["==", ["get", "kind"], "ahead"], paint: { "line-color": "#1864ab", "line-width": 2.2, "line-dasharray": [2, 2] } });
  map.addLayer({
    id: "plane", type: "symbol", source: "planes",
    layout: { "icon-image": "plane", "icon-rotate": ["get", "trk"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map", "icon-allow-overlap": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 8, 0.45, 14, 1],
      "text-field": ["step", ["zoom"], "", 10, ["get", "f"]], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.6], "text-anchor": "top", "text-optional": true },
    paint: { "icon-color": alt, "icon-halo-color": "#fff", "icon-halo-width": 1.5, "text-color": "#3b2f80", "text-halo-color": "#fff", "text-halo-width": 1.4 },
  });
  app.groups.planes = ["plane", "plane-trail", "plane-route-flown", "plane-route-ahead"];

  const planes = new Map();   // hex -> { a: latest report, at: when it arrived, trail }
  let selected = null;
  async function poll() {
    try {
      const j = await fetch("api/planes", { cache: "no-store" }).then((r) => r.json());
      const at = Date.now();
      for (const a of j.ac || []) {
        a.alt = a.alt === "ground" ? 0 : +a.alt || 0;
        const p = planes.get(a.h) || { trail: [] };
        p.trail.push([a.lon, a.lat]); if (p.trail.length > TRAIL) p.trail.shift();
        planes.set(a.h, { ...p, a, at });
      }
      for (const [h, p] of planes) if (at - p.at > 60000) planes.delete(h);
    } catch (e) { console.warn("planes", e); }
  }
  const ready = poll(); setInterval(poll, 5000);

  const now = (p) => (p.a.gs && p.a.trk != null && p.a.alt > 0 ? deadReckon(p.a.lon, p.a.lat, p.a.gs, p.a.trk, Math.min(30, (Date.now() - p.at) / 1000)) : [p.a.lon, p.a.lat]);
  setInterval(() => {
    if (eased()) return;
    const feats = [], trails = [];
    for (const [h, p] of planes) {
      const c = now(p);
      feats.push({ type: "Feature", properties: { h, trk: p.a.trk || 0, alt: p.a.alt, f: p.a.f || p.a.r || h }, geometry: { type: "Point", coordinates: c } });
      if (p.trail.length > 1) trails.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [...p.trail, c] } });
    }
    map.getSource("planes").setData(fc(feats));
    map.getSource("plane-trails").setData(fc(trails));
    if (selected) drawRoute();
  }, 100);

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
  async function showPlane(h) {
    const p = planes.get(h); if (!p) return;
    let a = p.a; selected = h; route = null;
    const facts = () => { a = planes.get(h)?.a || a; return `<table>
      <tr><td>Altitude</td><td>${a.alt ? a.alt.toLocaleString() + " ft" : "On the ground"}${a.vr ? ` (${a.vr > 0 ? "climbing" : "descending"} ${Math.abs(a.vr).toLocaleString()} ft/min)` : ""}</td></tr>
      <tr><td>Speed</td><td>${a.gs ? Math.round(a.gs) + " kt (" + Math.round(a.gs * 1.852) + " km/h)" : "–"}</td></tr>
      <tr><td>Heading</td><td>${a.trk != null ? Math.round(a.trk) + "°" : "–"}</td></tr>
      <tr><td>Aircraft</td><td>${esc(a.t || "?")} · ${esc(a.r || a.h)}</td></tr></table>`; };
    const head = `<h2>${esc(a.f || a.r || a.h)}</h2>${followButton("plane", String(h))}`;
    const id = showCard(`${head}${facts()}<p class="sub">Looking up the flight…</p>`, () => { selected = null; route = null; map.getSource("plane-route").setData(fc([])); }, { kind: "plane", id: String(h) });
    const get = (u) => fetch(u).then((r) => r.json()).then((j) => (typeof j.response === "object" ? j.response : null)).catch(() => null);
    const [fr, ac] = await Promise.all([a.f ? get(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(a.f)}`) : null, get(`https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(a.h)}`)]);
    if (selected !== h) return;
    const f = fr?.flightroute, craft = ac?.aircraft;
    if (f?.origin && f?.destination) { route = { o: [f.origin.longitude, f.origin.latitude], d: [f.destination.longitude, f.destination.latitude] }; drawRoute(); }
    updateCard(id, `${head}<p class="sub">${esc(f?.airline?.name || craft?.registered_owner || "")}</p>
      ${craft?.url_photo_thumbnail ? `<img class="photo" src="${esc(craft.url_photo_thumbnail)}" alt="Photo of ${esc(a.r || "the aircraft")}">` : ""}
      ${f ? `<h3>Route</h3><table><tr><td>From</td><td>${airport(f.origin)}</td></tr><tr><td>To</td><td>${airport(f.destination)}</td></tr></table>` : `<p class="sub">Route unknown for this callsign.</p>`}
      <h3>Now</h3>${facts()}${craft ? `<p class="sub">${esc(craft.manufacturer)} ${esc(craft.type)}</p>` : ""}
      <p class="note">Position: live ADS-B (adsb.lol / adsb.fi). Route: adsbdb, by callsign; the line is the great-circle path, not the filed flight plan.</p>`);
  }
  app.onClick("plane", (feat) => showPlane(feat.properties.h));
  const where = (id) => { const p = planes.get(String(id)); return p ? now(p) : null; };
  return { count: () => planes.size, where, show: showPlane, ready };
}
