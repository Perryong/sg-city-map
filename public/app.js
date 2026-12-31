// Small SG: Singapore at a tilt, with its MRT and LRT, every bus route and stop with live arrivals, and the planes
// overhead. The basemap and 3D buildings are OpenFreeMap (OpenStreetMap); each layer lives in its own module.
import { initRail } from "./rail.js";
import { initBus } from "./bus.js";
import { initPlanes } from "./planes.js";
import { initShips } from "./ships.js";
import { initCameras } from "./cameras.js";
import { initTaxis } from "./taxis.js";
import { initTraffic } from "./traffic.js";
import { initTravelTimes } from "./travel-times.js";
import { initCarparks } from "./carparks.js";
import { initEvCharging } from "./ev-charging.js";
import { initWeather } from "./weather.js";
import { initReplay } from "./replay.js";
import { initNight } from "./night.js";
import { loadSprites } from "./sprites.js";
import { followStep, followEase } from "./follow.js";
import { eased, onActivity, watchGestures } from "./pace.js";
import { writeView, readView } from "./geo.js";
import { nearMe, formatDistance, nextArrival, howSoon } from "./near.js";
import { busLoad } from "./bus-load.js";
import { showCard, hideCard, updateCard, isOpen, esc, onCardOpen, cardSel } from "./ui.js";

// A failed registration must not stop the map. The page still loads without the worker.
if (navigator.serviceWorker) navigator.serviceWorker.register("sw.js").catch(() => {});

const savedView = readView(location.hash.slice(1));
const header = document.getElementById("top"), railLegend = document.getElementById("lines");
const panelSizes = new ResizeObserver(() => {
  document.documentElement.style.setProperty("--header-bottom", `${Math.ceil(header.getBoundingClientRect().bottom) + 8}px`);
  document.documentElement.style.setProperty("--rail-panel-height", `${Math.ceil(railLegend.getBoundingClientRect().height)}px`);
});
panelSizes.observe(header);
panelSizes.observe(railLegend);
const layerBoxes = [...document.querySelectorAll("[data-group]")];
const layerEnabled = (group) => layerBoxes.some((box) => box.dataset.group === group && box.checked);
if (savedView.on) for (const box of layerBoxes) box.checked = savedView.on.includes(box.dataset.group);
const initialLatitude = Math.abs(savedView.lat) <= 90 ? savedView.lat : 1.2905;

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [savedView.lon ?? 103.8515, initialLatitude],
  zoom: savedView.z ?? 14.2, pitch: savedView.p ?? 55, bearing: savedView.b ?? -25,
  minZoom: 3,   // low enough to follow a flight route to where it goes
  attributionControl: false,   // credits live in "About the data"; the footer keeps the OpenStreetMap notice its licence asks for
});
watchGestures(map);   // vehicles and weather hold still while the user zooms or pans, then catch up
// the basemap names a few POI icons (atm, gate, office…) its sprite lacks; a blank stands in, as before, without the console warning
map.on("styleimagemissing", (e) => { if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
// the line list starts open only where there is room for it beside the weather pills
document.getElementById("lines").open = innerHeight > 760;
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
const locate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });   // tracking fires trackuserlocationstart, which opens Near me
map.addControl(locate, "bottom-right");
map.getCanvas().setAttribute("aria-label", "Singapore map. Use the arrow keys to pan, or Nearby to open features in view.");

// layers register their click handlers here; a click goes to the first registered layer under the pointer
// (planes, then cameras, incidents, carparks, then trains, stations and stops), so one click never opens two cards.
// `custom` finds features in a layer the map cannot query (vehicle-layer.js).
// Speed lines are not clickable, so a carpark under a line still opens.
const handlers = [];
const app = { layerEnabled, groups: { buildings: ["building-3d"] }, onClick: (layer, fn, nearby, custom) => handlers.push({ layer, fn, nearby, custom }) };
app.replay = initReplay((modeChanged) => {
  if (!document.getElementById("card").hidden) hideCard();
  if (modeChanged) {
    if (followed) setFollow(null);
    applyToggles();
  }
  app.taxis?.drawReplay();
  app.planes?.drawReplay();
  app.traffic?.drawReplay();
  app.rail?.drawReplay();
  app.bus?.drawReplay();
});
window.smallsg = { map, app };   // for poking at from the console
const visibleLayer = (layer) => map.getLayer(layer) && map.getLayoutProperty(layer, "visibility") !== "none";
const hit = (point) => {
  const box = [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]];
  for (const h of handlers) {
    if (!visibleLayer(h.layer)) continue;
    const f = h.custom ? h.custom.pick(point) : map.queryRenderedFeatures(box, { layers: [h.layer] })[0];
    if (f) return { h, f };
  }
};
map.on("click", (e) => { const r = hit(e.point); if (r) r.h.fn(r.f); });
map.on("mousemove", (e) => { map.getCanvas().style.cursor = hit(e.point) ? "pointer" : ""; });

const nearbyBtn = document.getElementById("nearby-btn");
nearbyBtn.addEventListener("click", () => {
  const groups = new Map(["Stations", "Bus stops", "Trains", "Buses", "Planes", "Ships", "Flood alerts", "Travel times"].map((name) => [name, new Map()]));
  const layers = handlers.filter(({ layer, nearby }) => nearby && visibleLayer(layer));
  const byLayer = new Map(layers.map((h) => [h.layer, h]));
  const queried = layers.filter((h) => !h.custom).map((h) => h.layer);
  const features = [...layers.flatMap((h) => h.custom?.inView() ?? []), ...(queried.length ? map.queryRenderedFeatures({ layers: queried }) : [])];
  const centre = map.getCenter().toArray();
  for (const feature of features) {
    const { fn, nearby: { group, key, label } } = byLayer.get(feature.layer.id);
    const entries = groups.get(group), id = key(feature.properties);
    if (entries.has(id)) continue;
    entries.set(id, {
      name: label(feature.properties), distance: maplibregl.LngLat.convert(feature.geometry.coordinates).distanceTo(centre),
      open: () => fn(feature),
    });
  }
  const actions = [];
  let limited = false;
  const rows = [...groups].filter(([, entries]) => entries.size).map(([group, entries]) => {
    const sorted = [...entries.values()].sort((a, b) => a.distance - b.distance);
    limited ||= sorted.length > 8;
    return `<h3>${group}</h3><ul>${sorted.slice(0, 8).map(({ name, open }) => {
      const i = actions.push(open) - 1;
      return `<li><button class="link" type="button" data-nearby-index="${i}">${esc(name)}</button></li>`;
    }).join("")}</ul>`;
  }).join("");
  const info = rows ? (limited ? "Showing up to eight of each type, closest to the map centre. Zoom in to narrow the list." : "")
    : shareReady ? "No stations, stops or vehicles in view. Pan or zoom the map, or turn on more layers." : "The map is loading. Open Nearby again when it’s ready.";
  showCard(`<h2>Nearby on the map</h2>${info ? `<p class="sub">${info}</p>` : ""}${rows}`);
  for (const btn of document.querySelectorAll("[data-nearby-index]")) btn.addEventListener("click", actions[btn.dataset.nearbyIndex]);
});

// A position from the existing locate control opens one Near me card. A denied or failed
// locate stays that control's own message. A later position refreshes the card only while
// it is still open. The browser keeps the coordinates. The only request is the stop codes.
let nearId = 0, nearPending = false, nearAt = null, nearTicket = 0, nearCache = null, nearShown = "";
function sourceFeatures(id) {
  const data = map.getSource(id)?._data;
  return data && Array.isArray(data.features) ? data.features : [];
}
function taxiCoords() {
  const out = [];
  for (const f of sourceFeatures("taxis")) {
    const c = f.geometry?.coordinates;
    if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) out.push([c[0], c[1]]);
  }
  return out;
}
function carparkPlaces() {
  const out = [];
  for (const f of sourceFeatures("carparks")) {
    const c = f.geometry?.coordinates, p = f.properties || {};
    if (!Array.isArray(c) || p.id == null || p.id === "") continue;
    out.push({ id: String(p.id), name: p.name || "", coord: [c[0], c[1]], cars: p.cars });
  }
  return out;
}
function pickNear(origin) {
  const stops = (app.bus?.nearby(origin, 400) || []).map((s) => ({ code: s.code, name: s.name, coord: [s.lon, s.lat] }));
  return nearMe({ origin, stops, taxis: taxiCoords(), carparks: carparkPlaces() });
}
function busDetail(stop, state) {
  const dist = formatDistance(stop.dist);
  if (state.loading || state.failed || !state.arrivals) return dist;
  const next = nextArrival(state.arrivals[stop.code]);
  if (!next) return `${dist} · No bus due`;
  const bit = [next.no, howSoon(next.eta, Date.now()), busLoad(next.load).label].filter(Boolean).join(" · ");
  return `${dist} · ${bit}`;
}
function nearGroup(title, empty, rows) {
  return `<h3>${title}</h3>${rows || `<p class="sub">${empty}</p>`}`;
}
function nearHtml(picked, state) {
  const stops = picked.stops.map((s) => `<li><button class="link" data-stop="${esc(s.code)}" data-focus-key="stop-${esc(s.code)}">${esc(s.name)}</button> <span class="sub">${esc(busDetail(s, state))}</span></li>`).join("");
  const taxis = picked.taxis.map((t) => {
    const coord = `${t.coord[0].toFixed(6)},${t.coord[1].toFixed(6)}`;
    return `<li data-taxi="${coord}"><button class="link" data-focus-key="taxi-${coord}">Free taxi</button> <span class="sub">${esc(formatDistance(t.dist))}</span></li>`;
  }).join("");
  const parks = picked.carparks.map((p) => {
    const lots = p.cars == null ? "lots unknown" : `${Number(p.cars).toLocaleString("en-SG")} free`;
    return `<li data-carpark="${esc(p.id)}"><button class="link" data-focus-key="carpark-${esc(p.id)}">${esc(p.name || p.id)}</button> <span class="sub">${esc(`${formatDistance(p.dist)} · ${lots}`)}</span></li>`;
  }).join("");
  const note = state.loading ? `<p class="sub">Loading arrivals…</p>` : state.failed ? `<p class="sub">Arrivals are unavailable right now.</p>` : "";
  return nearGroup("Next buses", "No stops within 400 m.", stops && `<ul>${stops}</ul>${note}`)
    + nearGroup("Free taxis", "No free taxis within 800 m.", taxis && `<ul>${taxis}</ul>`)
    + nearGroup("Carparks", "No carparks within 800 m.", parks && `<ul>${parks}</ul>`);
}
function paintNear(html) {
  if (html === nearShown && isOpen(nearId)) return;
  nearShown = html;
  if (isOpen(nearId)) updateCard(nearId, html);
  else nearId = showCard(`<h2>Near me</h2><div class="card-details">${html}</div>`, () => { nearId = 0; nearShown = ""; });
}
async function showNear(origin, force) {
  if (app.replay.at() != null) return;
  const ticket = ++nearTicket;
  const picked = pickNear(origin);
  const codes = picked.stops.map((s) => String(s.code)).filter((c) => /^\d{5}$/.test(c));
  if (!codes.length) { paintNear(nearHtml(picked, {})); return; }
  const key = codes.join(",");
  if (!force && nearCache?.key === key && Date.now() - nearCache.at < 20000) { paintNear(nearHtml(picked, nearCache)); return; }
  paintNear(nearHtml(picked, { loading: true }));
  let result;
  try {
    const r = await fetch("/api/arrivals?stops=" + key);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const arrivals = j?.stops && typeof j.stops === "object" && !Array.isArray(j.stops) ? j.stops : {};
    result = { key, at: Date.now(), failed: false, arrivals };
  } catch {
    result = { key, at: Date.now(), failed: true, arrivals: null };
  }
  if (ticket !== nearTicket) return;
  nearCache = result;
  if (isOpen(nearId)) paintNear(nearHtml(picked, result));
}
function originFrom(e) {
  const c = e?.coords || e?.data?.coords;
  if (!c || !Number.isFinite(c.longitude) || !Number.isFinite(c.latitude)) return null;
  return [c.longitude, c.latitude];
}
locate.on("trackuserlocationstart", () => {
  nearPending = true;
  if (!nearAt) return;
  nearPending = false;
  showNear(nearAt, true);
});
locate.on("trackuserlocationend", () => { nearPending = false; });
locate.on("geolocate", (e) => {
  const at = originFrom(e);
  if (!at) return;
  nearAt = at;
  if (!nearPending && !isOpen(nearId)) return;
  const force = nearPending;
  nearPending = false;
  showNear(at, force);
});

// One vehicle, or none. Each frame reads its [lon, lat] and blends the camera toward it.
// Drag, Escape, and the button clear it. Pitch and zoom do not.
const FOLLOW_KINDS = new Set(["train", "sim-bus", "live-bus", "plane"]);
let followed = null, easedAt = 0, raf = 0, pitching = false;
app.following = () => followed;
app.cameraFollow = false;

function vehicleAt(target) {
  let p = null;
  if (target.kind === "train") p = app.rail?.where?.(target.id);
  else if (target.kind === "plane") p = app.planes?.where?.(target.id);
  else if (target.kind === "sim-bus" || target.kind === "live-bus") p = app.bus?.where?.(target.kind, target.id);
  if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
  return [p[0], p[1]];
}
function syncFollowButton() {
  for (const btn of document.querySelectorAll("#card [data-follow-kind]")) {
    const on = !!followed && btn.dataset.followKind === followed.kind && btn.dataset.followId === followed.id;
    btn.textContent = on ? "Following" : "Follow";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
}
// Where the camera must look for the vehicle to sit mid-view. On a phone the card covers the lower half, so that is
// the middle of the map left above it.
function followCentre(pos) {
  const card = document.getElementById("card");
  if (!phone.matches || card.hidden) return pos;
  const p = map.project(pos), middle = (header.getBoundingClientRect().bottom + card.getBoundingClientRect().top) / 2;
  return map.unproject([p.x, p.y + map.getCanvas().clientHeight / 2 - middle]).toArray();
}
function cameraBusy() { return pitching || map.isZooming() || map.isRotating(); }
function setFollow(next) {
  const prev = followed;
  followed = next;
  syncFollowButton();
  if (!followed) {
    easedAt = 0;
    if (prev?.kind === "live-bus" && String(prev.id).startsWith("s:")) app.bus?.release?.(prev.id);
    if (!cameraBusy()) map.stop();
    return;
  }
  if (!prev || prev.kind !== followed.kind || prev.id !== followed.id) easedAt = performance.now();
  if (!raf) raf = requestAnimationFrame(followFrame);
}
function followFrame(now) {
  raf = 0;
  if (!followed || eased()) return;
  const pos = vehicleAt(followed);
  if (!pos) { setFollow(followStep(followed, { type: "gone" })); return; }
  const c = map.getCenter();
  const cmd = followEase(now, easedAt, cameraBusy(), [c.lng, c.lat], followCentre(pos));
  easedAt = now;
  // jumpTo applies this frame's blend. easeTo would restart its curve every call.
  if (cmd) {
    app.cameraFollow = true;
    map.jumpTo({ center: cmd.center });
    app.cameraFollow = false;
  }
  raf = requestAnimationFrame(followFrame);
}
onActivity(() => { if (followed && !raf) raf = requestAnimationFrame(followFrame); });
// The drag already owns the camera, so this only clears the follow value.
map.on("dragstart", () => {
  if (!followed) return;
  followed = followStep(followed, { type: "stop" });
  easedAt = 0;
  syncFollowButton();
});
map.on("pitchstart", () => { pitching = true; });
map.on("pitchend", () => { pitching = false; });

map.on("load", async () => {
  map.addSource("place", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "place-pin", type: "circle", source: "place", paint: { "circle-radius": 8, "circle-color": "#d42e12", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  // the Blender-rendered trains and buses; without them vehicles are drawn as dots
  // weather first: its radar and colour fields lie on the ground, under everything else
  try { app.weather = initWeather(map, app); } catch (e) { console.error("weather", e); }
  const sprites = await loadSprites(map).catch((e) => (console.error("sprites", e), null));
  // planes register first so they win clicks over what's underneath; each layer starts on its own
  const results = await Promise.allSettled([
    Promise.resolve().then(() => (app.planes = initPlanes(map, app))),
    Promise.resolve().then(() => (app.cameras = initCameras(map, app))),
    Promise.resolve().then(() => (app.taxis = initTaxis(map, app, sprites))),
    Promise.resolve().then(() => (app.evCharging = initEvCharging(map, app))),
    Promise.resolve().then(() => (app.traffic = initTraffic(map, app))),
    Promise.resolve().then(() => (app.carparks = initCarparks(map, app))),
    Promise.resolve().then(showLayers),   // hide the layers that start off now, not once the rail and bus data is in
    // bus after rail: its layers slot in between the rail lines and the stations
    initRail(map, app, sprites).then((r) => (app.rail = r)).finally(() => initBus(map, app, sprites).then((b) => (app.bus = b))),
  ]);
  results.filter((r) => r.status === "rejected").forEach((r) => console.error(r.reason));
  // taxis above the buses so a taxi at the same spot is still visible; clicks are not handled, so they fall through.
  // speed lines sit under the vehicles. incident dots sit on top, and carpark pins sit just under those dots.
  for (const id of ["taxi-dot", "taxi-dot-still", "taxi-car"]) if (map.getLayer(id)) map.moveLayer(id);
  const vehicles = ["rail-train", "rail-train-3d", "bus-sim-dot", "bus-sim-3d", "bus-live-dot", "bus-live-no", "bus-live-3d", "taxi-dot", "taxi-dot-still", "taxi-car"];
  const stack = map.getStyle().layers;
  let under = null, underAt = Infinity;
  for (const id of vehicles) {
    const i = stack.findIndex((l) => l.id === id);
    if (i !== -1 && i < underAt) { underAt = i; under = id; }
  }
  if (map.getLayer("traffic-speed") && under) map.moveLayer("traffic-speed", under);
  if (map.getLayer("traffic-incident")) map.moveLayer("traffic-incident");
  if (map.getLayer("carpark-pin")) {
    if (map.getLayer("traffic-incident")) map.moveLayer("carpark-pin", "traffic-incident");
    else if (map.getLayer("traffic-speed")) map.moveLayer("carpark-pin");
  }
  // after the speed lines move under the vehicles, so the glow stays under the dots and above those lines
  if (map.getLayer("taxi-heat") && map.getLayer("taxi-dot")) map.moveLayer("taxi-heat", "taxi-dot");
  app.ships = initShips(map, app);
  if (app.traffic) app.travelTimes = initTravelTimes(map, app);
  app.weather?.raise();
  if (map.getLayer("place-pin")) map.moveLayer("place-pin");
  applyToggles();
  app.night = initNight(map, app);
  restoreView(savedView);
});

// ---- layer switches ----
const LIVE_GROUPS = new Set(["cameras", "carparks", "ev-charging", "ships"]);
const LIVE_LAYERS = new Set(["traffic-speed", "expressway-travel-times", "erp-glow", "erp-dot", "erp-price", "rail-alert", "rail-alert-station", "bus-live-dot", "bus-live-no", "bus-live-3d"]);
function showLayers() {
  const replaying = app.replay.at() != null;
  for (const box of layerBoxes) {
    const group = box.dataset.group;
    for (const id of app.groups[group] || []) {
      if (!map.getLayer(id)) continue;
      const visible = box.checked && !(replaying && (LIVE_GROUPS.has(group) || LIVE_LAYERS.has(id)));
      map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
  }
}
function applyToggles() {
  const replaying = app.replay.at() != null;
  showLayers();
  app.evCharging?.sync();
  app.ships?.sync();
  app.travelTimes?.(layerEnabled("traffic") && !replaying);
  app.traffic?.syncSpeed(layerEnabled("traffic") && !replaying);
  app.bus?.syncVisibility();
  app.rail?.syncCrowding(replaying);
}
document.querySelector(".toggles").addEventListener("change", () => {
  applyToggles();
  if (app.replay.at() != null) app.bus?.drawReplay();
  writeHash();
});

// ---- the address: the camera, the layers that are on, and the open card ----
let shareReady = false, moveTimer = 0;

function currentView() {
  const c = map.getCenter();
  return {
    z: map.getZoom(), lat: c.lat, lon: c.lng, b: map.getBearing(), p: map.getPitch(),
    on: layerBoxes.filter((box) => box.checked).map((box) => box.dataset.group),
    wx: [...document.querySelectorAll("#wx [data-wx]")].filter((p) => p.getAttribute("aria-pressed") === "true").map((p) => p.dataset.wx),
    sel: cardSel(),
  };
}
function writeHash() {
  if (!shareReady) return;
  const hash = writeView(currentView());
  let cur = location.hash.replace(/^#/, "");
  try { cur = decodeURIComponent(cur); } catch { /* keep the raw hash */ }
  if (cur === hash) return;
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
}
function openSel(sel) {
  if (!sel) return;
  if (sel.kind === "stop") app.bus?.showStop(sel.id, { place: false });
  else if (sel.kind === "service") app.bus?.showService(sel.id, undefined, { place: false });
  else if (sel.kind === "station") app.rail?.showStation(sel.id, { place: false });
  else if (sel.kind === "plane") {
    const id = sel.id;
    app.planes?.ready?.then(() => {
      if (!document.getElementById("card").hidden) return;
      app.planes.show(id);
    });
  }
}
function restoreView(view) {
  const usable = view && Object.keys(view).length > 0;
  if (view?.wx) {
    const want = new Set(view.wx);
    for (const pill of document.querySelectorAll("#wx [data-wx]")) pill.setAttribute("aria-pressed", want.has(pill.dataset.wx) ? "true" : "false");
    app.weather?.applyPressed();
  }
  shareReady = true;
  if (usable) openSel(view.sel);
  writeHash();
}
// Follow's jumpTo sets app.cameraFollow for the synchronous moveend. Skip those, or the hash rewrites every frame.
map.on("moveend", () => {
  if (!shareReady || app.cameraFollow) return;
  clearTimeout(moveTimer);
  moveTimer = setTimeout(writeHash, 400);
});
document.getElementById("wx").addEventListener("click", (e) => { if (e.target.closest("[data-wx]")) writeHash(); });
const layersBtn = document.getElementById("layers-btn"), layerPanel = document.getElementById("layer-panel");
const phone = matchMedia("(max-width: 640px)");
function setLayers(open) {
  layerPanel.classList.toggle("open", open);
  layersBtn.setAttribute("aria-expanded", String(open));
}
layersBtn.addEventListener("click", () => setLayers(layersBtn.getAttribute("aria-expanded") !== "true"));
onCardOpen((open) => {
  writeHash();
  if (!open) return;
  syncFollowButton();
  if (phone.matches) setLayers(false);
});

// ---- search: a station, a bus, a stop, or a place in Singapore ----
const searchForm = document.getElementById("search"), qInput = document.getElementById("q"), hits = document.getElementById("hits");
let placeTimer = 0, placeGen = 0;
function localHits(q) {
  const s = q.toLowerCase();
  const names = [...(app.rail?.suggestions || []), ...(app.bus?.suggestions || [])];
  return names.filter((n) => n.toLowerCase().includes(s)).slice(0, 5);
}
function openQuery(q) {
  const busLike = /^(bus\s+)?\d{1,5}[A-Z]?$/i.test(q);
  return busLike ? app.bus?.search(q) : app.rail?.search(q) || app.bus?.search(q);
}
function showPlace(p) {
  const src = map.getSource("place");
  if (src) src.setData({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p.lon, p.lat] } }] });
  map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 16) });
  showCard(`<h2>${esc(p.name)}</h2><p class="note">Place: OpenStreetMap</p>`);
}
function dismissHits() {
  hits.hidden = true;
  clearTimeout(placeTimer);
  placeGen++;
}
async function loadPlaces(q) {
  try {
    const r = await fetch("/api/places?q=" + encodeURIComponent(q));
    const j = r.ok ? await r.json() : { places: [] };
    return Array.isArray(j.places) ? j.places : [];
  } catch { return []; }
}
qInput.addEventListener("input", () => {
  dismissHits();
  const q = qInput.value.trim();
  const local = q.length >= 2 ? localHits(q) : [];
  hits.innerHTML = local.map((n) => `<li><button type="button" data-find="${esc(n)}">${esc(n)}<span class="kind">On the map</span></button></li>`).join("");
  hits.hidden = !local.length;
  if (q.length < 2) return;
  const gen = placeGen;
  placeTimer = setTimeout(async () => {
    const places = await loadPlaces(q);
    if (gen !== placeGen || !places.length) return;
    hits.insertAdjacentHTML("beforeend", places.map((p) => `<li><button type="button" data-place="${esc(p.lon)},${esc(p.lat)}"><span class="nm">${esc(p.name)}</span><span class="kind">Place</span></button></li>`).join(""));
    hits.hidden = false;
  }, 350);
});
hits.addEventListener("click", (e) => {
  const find = e.target.closest("[data-find]");
  const place = e.target.closest("[data-place]");
  if (!find && !place) return;
  qInput.focus({ preventScroll: true });
  dismissHits();
  if (find) { openQuery(find.dataset.find); return; }
  const [lon, lat] = place.dataset.place.split(",").map(Number);
  const name = place.querySelector(".nm")?.textContent || "";
  if (Number.isFinite(lon) && Number.isFinite(lat)) showPlace({ name, lon, lat });
});
searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = qInput.value.trim();
  dismissHits();
  if (!q) return;
  if (openQuery(q)) return;
  const gen = placeGen;
  const [place] = await loadPlaces(q);
  if (gen !== placeGen) return;
  if (place) return showPlace(place);
  showCard(`<h2>Nothing found</h2><p class="sub">No station, bus, stop or place matches “${esc(q)}”.</p>`);
});
searchForm.addEventListener("focusout", (e) => { if (!searchForm.contains(e.relatedTarget)) dismissHits(); });
document.addEventListener("click", (e) => { if (!e.target.closest("#search")) dismissHits(); });

addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.repeat) return;
  if (followed) {
    setFollow(followStep(followed, { type: "stop" }));
  } else if (!hits.hidden) {
    qInput.focus({ preventScroll: true });
    dismissHits();
  } else if (phone.matches && layerPanel.classList.contains("open")) {
    setLayers(false);
    layersBtn.focus({ preventScroll: true });
  } else if (!hideCard()) {
    if (searchForm.contains(document.activeElement)) dismissHits();
    return;
  }
  e.preventDefault();
});

// ---- links inside cards and the legend ----
document.addEventListener("click", (e) => {
  const followBtn = e.target.closest("[data-follow-kind]");
  if (followBtn) {
    const target = { kind: followBtn.dataset.followKind, id: followBtn.dataset.followId };
    if (FOLLOW_KINDS.has(target.kind) && target.id) {
      const same = followed && followed.kind === target.kind && followed.id === target.id;
      setFollow(followStep(followed, same ? { type: "stop" } : { type: "start", target }));
    }
    return;
  }
  const taxi = e.target.closest("[data-taxi]");
  if (taxi) {
    const [lon, lat] = taxi.dataset.taxi.split(",").map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat)) map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 16) });
    return;
  }
  const t = e.target.closest("[data-stop],[data-service],[data-station],[data-line],[data-carpark]");
  if (!t) return;
  if (t.dataset.stop) app.bus?.showStop(t.dataset.stop);
  else if (t.dataset.service) app.bus?.showService(t.dataset.service);
  else if (t.dataset.station) app.rail?.showStation(+t.dataset.station);
  else if (t.dataset.line) app.rail?.showLine(t.dataset.line);
  else if (t.dataset.carpark) app.carparks?.open(t.dataset.carpark);
});

// ---- status line: Singapore time, the weather, what's moving ----
const sgTime = () => new Date().toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "2-digit", minute: "2-digit" });
setInterval(() => {
  document.getElementById("clock").textContent = sgTime() + " SGT";
  const n = (k) => app[k]?.count() ?? 0;
  const taxisOn = document.querySelector('[data-group="taxis"]')?.checked;
  const taxiCount = app.taxis?.count();
  const taxis = !taxisOn ? ""
    : taxiCount != null ? ` · ${taxiCount.toLocaleString("en-SG")} taxis`
    : app.taxis?.unavailable() ? " · taxis unavailable"
    : "";
  const trafficOn = document.querySelector('[data-group="traffic"]')?.checked;
  const incidentCount = app.traffic?.incidents();
  const traffic = !trafficOn ? ""
    : incidentCount != null ? ` · ${incidentCount.toLocaleString("en-SG")} incidents`
    : app.traffic?.unavailable() ? " · traffic unavailable"
    : "";
  const carparksOn = document.querySelector('[data-group="carparks"]')?.checked;
  const carparkCount = app.carparks?.count();
  const carparks = !carparksOn ? ""
    : carparkCount != null ? ` · ${carparkCount.toLocaleString("en-SG")} carparks`
    : app.carparks?.unavailable() ? " · carparks unavailable"
    : "";
  document.getElementById("counts").textContent = `${n("planes")} planes · ${n("rail")} trains (simulated)${app.bus ? " · " + app.bus.status() : ""}${taxis}${traffic}${carparks}`;
}, 1000);

const WMO = { 0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "fog", 51: "drizzle", 53: "drizzle", 55: "drizzle", 61: "light rain", 63: "rain", 65: "heavy rain", 80: "showers", 81: "showers", 82: "heavy showers", 95: "thunderstorm", 96: "thunderstorm, hail", 99: "thunderstorm, hail" };
async function weather() {
  try {
    const c = (await fetch("https://api.open-meteo.com/v1/forecast?latitude=1.3521&longitude=103.8198&current=temperature_2m,relative_humidity_2m,precipitation,weather_code&timezone=Asia%2FSingapore").then((r) => r.json())).current;
    document.getElementById("weather").textContent = `${Math.round(c.temperature_2m)}°C · ${WMO[c.weather_code] ?? "—"} · ${c.relative_humidity_2m}% humidity${c.precipitation ? ` · ${c.precipitation} mm rain` : ""}`;
  } catch { document.getElementById("weather").textContent = ""; }
}
weather(); setInterval(weather, 10 * 60000);

document.getElementById("about-btn").addEventListener("click", () => showCard(`<h2>About Small SG</h2>
  <p>A live map of Singapore, after <a href="https://smallsf.com" target="_blank" rel="noopener">Small SF</a>.</p>
  <p>Day and night follow the sun at Singapore. The weather timeline uses the moment it is showing.</p>
  <p>Vehicle replay shows the last hour of taxi, plane and traffic incident data captured in this tab. Trains and buses use their simulated positions at the selected time.</p>
  <h3>Live</h3><ul>
    <li><b>Bus arrivals</b> and the position of each incoming bus: LTA DataMall, via arrivelah (busrouter.sg); zoomed in, the buses around the view come straight from LTA DataMall.</li>
    <li><b>Planes</b>: ADS-B from volunteer receivers (adsb.lol, adsb.fi). Origin and destination: adsbdb, looked up by callsign.</li>
    <li><b>Weather layers</b>: NEA via data.gov.sg (Singapore Open Data Licence): the rain radar every 5 minutes, and wind, temperature and humidity from its weather stations every minute. Colours between stations are estimates. The timeline steps back 3 hours.</li>
    <li><b>Air quality</b>: NEA via data.gov.sg (Singapore Open Data Licence): 24-hour PSI and one-hour PM2.5 by region, and the UV index.</li>
    <li><b>Weather in the status line</b>: Open-Meteo.</li>
    <li><b>Traffic cameras</b>: LTA via data.gov.sg (Singapore Open Data Licence), a new photo about every minute.</li>
    <li><b>Free taxis</b>: data.gov.sg (Singapore Open Data Licence), updated about every minute.</li>
    <li><b>Traffic speeds and incidents</b>: LTA DataMall, updated about every 5 minutes. The key stays on the server.</li>
    <li><b>ERP charging locations</b> and passenger-car rates from <a href="https://datamall.lta.gov.sg/content/datamall/en/static-data.html">LTA DataMall</a> and <a href="https://onemotoring.lta.gov.sg/content/onemotoring/home/driving/ERP/ERP.html">OneMotoring</a>, accessed 29 Dec 2026 under the <a href="https://datamall.lta.gov.sg/content/datamall/en/SingaporeOpenDataLicence.html">Singapore Open Data Licence</a>. Rates are loaded through 31 Mar 2027.</li>
    <li><b>Train service alerts</b>: LTA DataMall, about every 90 seconds. The key stays on the server.</li>
    <li><b>Carparks</b>: LTA DataMall, updated about every minute. The colour is how many car lots are free. The key stays on the server.</li>
    <li><b>EV charging</b> shows locations and availability reported by LTA DataMall’s EV Charging Points Batch, refreshed about every five minutes under the <a href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener">Singapore Open Data Licence</a>.</li>
    <li><b>Ships</b>: recent AIS positions around Singapore, via <a href="https://api-docs.facha.dev/">Facha’s API</a>. Arrows show course where available. Destinations come from the vessel’s AIS report.</li>
    <li><b>Flood alerts</b>: PUB via LTA DataMall. Live rain shows official alert locations. Markers show where alerts were issued.</li>
    <li><b>Places</b>: OpenStreetMap, via Nominatim. A search for an address, postcode or building stays on the server.</li></ul>
  <h3>Static</h3><ul>
    <li><b>MRT and LRT lines and stations</b>: OpenStreetMap (ODbL), built with <code>tools/build-rail.mjs</code>.</li>
    <li><b>Bus routes and stops</b>: LTA DataMall, via busrouter.sg. Zoomed out, the buses are simulated along these routes.</li>
    <li><b>Basemap and 3D buildings</b>: OpenFreeMap, OpenMapTiles, © OpenStreetMap contributors.</li></ul>
  <h3>Simulated</h3><p>The <b>trains</b> are simulated. Singapore publishes no live train positions, so trains run evenly spaced at a typical speed and headway from 5:30 am to 12:30 am.</p>
  <p>Simulated buses use each service's LTA frequency for the time of day. The key stays on the server.</p>`));
