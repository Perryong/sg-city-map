// Buses: every stop and service route from cheeaun/sgbusdata (data.busrouter.sg, MIT, built from LTA DataMall),
// and live arrivals per stop from arrivelah (LTA DataMall's BusArrival), which also says where each incoming bus is.
// Click a stop for its next buses (their live positions show on the map); click a service for its route.
import { metres, measure, along, onRoute, ladder, trainDistances, frequencyBand, matchBuses, nearAlong } from "./geo.js";
import { showCard, updateCard, refreshCardContent, isOpen, esc, fitPadding, followButton } from "./ui.js";
import { busLoad, busLoadColor } from "./bus-load.js";
import { eased, onActivity } from "./pace.js";
import { mpp } from "./sprites.js";
import { vehicleLayer } from "./vehicle-layer.js";
import { initFavouriteStops } from "./favourite-stops.js";

const DATA = "https://data.busrouter.sg/v1/", ARRIVALS = "https://arrivelah2.busrouter.sg/?id=";
const OPERATOR = { SBST: "SBS Transit", SMRT: "SMRT", TTS: "Tower Transit", GAS: "Go-Ahead" };
const TYPE = { SD: "single deck", DD: "double deck", BD: "bendy" };
const fc = (features) => ({ type: "FeatureCollection", features });
const pt = (c, properties = {}) => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: c } });

const ROUTE = ["#e03174", "#7c3aed"];   // the two directions of a service, as drawn on the map and in its diagram

// a map pin for each end of a route, drawn once
function pinIcon() {
  const c = document.createElement("canvas"); c.width = 36; c.height = 48;
  const g = c.getContext("2d");
  g.fillStyle = ROUTE[0]; g.beginPath(); g.arc(18, 17, 14, Math.PI, 0); g.quadraticCurveTo(32, 30, 18, 46); g.quadraticCurveTo(4, 30, 4, 17); g.fill();
  g.fillStyle = "#fff"; g.beginPath(); g.arc(18, 17, 6, 0, 2 * Math.PI); g.fill();
  return g.getImageData(0, 0, 36, 48);
}

// sprites: from loadSprites (sprites.js), or null to draw buses as numbered dots
export async function initBus(map, app, sprites) {
  // one fetch for the whole fleet. A miss leaves every service on the 10 min fallback.
  let frequencies = null;
  fetch("/api/frequencies").then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j?.services && typeof j.services === "object" && !Array.isArray(j.services)) frequencies = j.services;
  }).catch(() => {});
  const [services, raw] = await Promise.all(["services.min.json", "stops.min.json"].map((f) => fetch(DATA + f).then((r) => r.json())));
  const stops = Object.fromEntries(Object.entries(raw).map(([code, [lon, lat, name, road]]) => [code, { code, lon, lat, name, road }]));
  const bindStar = initFavouriteStops(stops);
  let routesP = null, routeShapes = null;   // 7 MB of route shapes, fetched the first time a route is asked for
  // a failed download is forgotten, so the next service asked for tries again
  const routes = () => (routesP ||= fetch(DATA + "routes.min.geojson").then((r) => r.json())
    .then((data) => (routeShapes = data)).catch((e) => { routesP = null; throw e; }));

  map.addSource("bus-stops", { type: "geojson", data: fc(Object.values(stops).map((s) => pt([s.lon, s.lat], { code: s.code, name: s.name }))) });
  map.addSource("bus-route", { type: "geojson", data: fc([]) });
  map.addSource("bus-live", { type: "geojson", data: fc([]) });
  map.addSource("bus-sim", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 12, a, 17, b];
  // stops under the rail lines; a chosen route over them, under the stations
  const before = map.getLayer("rail-casing") ? "rail-casing" : undefined, routeBefore = map.getLayer("rail-station") ? "rail-station" : undefined;
  const dirColour = ["match", ["get", "pattern"], 0, ROUTE[0], ROUTE[1]];
  map.addImage("pin", pinIcon(), { pixelRatio: 2 });
  map.addLayer({ id: "bus-route-casing", type: "line", source: "bus-route", filter: ["==", "$type", "LineString"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": z(5, 10) } }, routeBefore);
  map.addLayer({ id: "bus-route-line", type: "line", source: "bus-route", filter: ["==", "$type", "LineString"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": dirColour, "line-width": z(2.5, 5.5) } }, routeBefore);
  map.addLayer({ id: "bus-route-stop", type: "circle", source: "bus-route", filter: ["all", ["==", "$type", "Point"], ["!has", "end"]], paint: { "circle-color": "#fff", "circle-radius": z(3, 6), "circle-stroke-color": dirColour, "circle-stroke-width": z(1.5, 2.5) } }, routeBefore);
  map.addLayer({ id: "bus-route-end", type: "symbol", source: "bus-route", filter: ["has", "end"],
    layout: { "icon-image": "pin", "icon-anchor": "bottom", "icon-allow-overlap": true, "text-field": ["format", ["get", "code"], { "font-scale": 0.8 }, "\n", {}, ["get", "name"], {}], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-anchor": "left", "text-offset": [0.9, -1.1], "text-justify": "left" },
    paint: { "text-color": ROUTE[0], "text-halo-color": "#fff", "text-halo-width": 1.8 } });
  map.addLayer({ id: "bus-stop", type: "circle", source: "bus-stops", minzoom: 14.5, paint: { "circle-color": "#fff", "circle-radius": z(2, 5.5), "circle-stroke-color": "#1a9b4b", "circle-stroke-width": 1.6 } }, before);
  map.addLayer({ id: "bus-stop-label", type: "symbol", source: "bus-stops", minzoom: 16.5, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1], "text-anchor": "top" }, paint: { "text-color": "#14532d", "text-halo-color": "#fff", "text-halo-width": 1.4 } }, before);
  // the simulated fleet, under the live buses: small dots out of town, the rendered bus (no number) zoomed in
  map.addLayer({ id: "bus-sim-dot", type: "circle", source: "bus-sim", ...(sprites && { maxzoom: 13 }), paint: { "circle-color": "#1a9b4b", "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1.4, 13, 3.5], "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 13, 1] } });
  const sim3d = sprites && vehicleLayer(map, { id: "bus-sim-3d", minzoom: 13, sheet: sprites.buses, vehicles: () => simShown, repaintIn: () => null });
  if (sim3d) map.addLayer(sim3d.layer);
  app.groups.buses = ["bus-sim-dot", "bus-sim-3d", "bus-live-dot", "bus-live-no", "bus-live-3d"];
  map.addLayer({ id: "bus-live-dot", type: "circle", source: "bus-live", ...(sprites && { maxzoom: 13 }), paint: { "circle-color": busLoadColor(), "circle-radius": z(9, 13), "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  map.addLayer({ id: "bus-live-no", type: "symbol", source: "bus-live", ...(sprites && { maxzoom: 13 }), layout: { "text-field": ["get", "no"], "text-font": ["Noto Sans Bold"], "text-size": z(9, 12), "text-allow-overlap": true }, paint: { "text-color": "#fff" } });
  // zoomed in, each bus is the Blender-rendered double-decker, turned the way it is going, with its number over it.
  // The sprite stays as rendered. This zoom hides the circle, so the number halo carries the load colour.
  const live3d = sprites && vehicleLayer(map, { id: "bus-live-3d", minzoom: 13, sheet: sprites.buses, vehicles: liveSprites,
    labels: { size: 12, haloWidth: 2.2, dy: -22 },
    // a quarter of a pixel a frame at 12 m/s, about as fast as a bus glides between two reports
    repaintIn: () => (eased() ? null : Math.min(250, (250 * mpp(map.getZoom())) / 12)) });
  if (live3d) map.addLayer(live3d.layer);
  app.groups.bus = ["bus-stop", "bus-stop-label", "bus-route-casing", "bus-route-line", "bus-route-stop", "bus-route-end"];

  const railOpacity = map.getLayer("rail-line") ? map.getPaintProperty("rail-line", "line-opacity") : undefined;

  // Live buses glide to their newest reported spot (over 3 s for a clicked stop's buses, over the 12 s between polls
  // for the ones around the view). On their route (once the route lines are in) they glide along it and face along
  // the road; otherwise in a straight line, facing the way they moved.
  // key ("s:" + id for a clicked stop's next buses, "c:" + id around the view) -> { no, dest, type, p, dur, seen, ... }
  // (p = where it was last reported, and with no, dest and type, what tells it from the others: see matchBuses) and
  // { m, a0, a1, dir, t0 } on the route (a = metres along line m, dir = which way along it the bus is going), or
  // { from, to, t0, way: [a, b] }
  const live = new Map();
  let simShown = [];   // the simulated buses around the view, for bus-sim-3d
  const lerp = (b) => Math.min(1, (Date.now() - b.t0) / b.dur);
  const alongNow = (b) => b.a0 + (b.a1 - b.a0) * lerp(b);
  const at = (b) => { if (b.m) return along(b.m, alongNow(b)); const f = lerp(b); return [b.from[0] + (b.to[0] - b.from[0]) * f, b.from[1] + (b.to[1] - b.from[1]) * f]; };
  const way = (b) => { if (!b.m) return b.way; const a = alongNow(b); return [along(b.m, a - 8 * b.dir), along(b.m, a + 8 * b.dir)]; };
  // service `no`'s route line and its stops in calling order, both measured, for the direction that calls at `code`
  // (cached per direction and stop)
  const lines = new Map();
  function routeTo(all, no, code) {
    const d = services[no]?.routes.findIndex((r) => r.includes(code)) ?? -1, k = no + "/" + code;
    if (!lines.has(k)) {
      const f = d < 0 ? null : all.features.find((f) => f.properties.number === no && f.properties.pattern === d);
      const codes = f && services[no].routes[d].filter((c) => stops[c]), s = codes && measure(codes.map((c) => [stops[c].lon, stops[c].lat]));
      // how far along its stops this one is; the last time it comes, for a loop that starts and ends here
      lines.set(k, f && codes.length > 1 && { m: measure(f.geometry.coordinates), s, upTo: s.cum[codes.lastIndexOf(code)] });
    }
    return lines.get(k);
  }
  const dotsShown = () => !sprites || map.getZoom() < 13;
  function liveSprites() {
    return [...live].map(([id, b]) => {
      const [back, front] = way(b), load = b.load || "";
      return { at: at(b), back, front, row: 0, label: { text: b.no, color: "#fff", halo: busLoad(load).color }, properties: { id, no: b.no, load } };
    });
  }
  const drawLive = (force = false) => {
    if (app.replay.at() != null || (!force && eased())) return;
    if (!dotsShown()) return map.triggerRepaint();
    map.getSource("bus-live").setData(fc([...live].map(([id, b]) => pt(at(b), { id, no: b.no, load: b.load || "" }))));
  };
  // the sprites keep themselves moving while any is in view; the dots cover less than a pixel a second at their zooms
  setInterval(() => { if (live.size) drawLive(); }, sprites ? 1000 : 100);
  onActivity(() => { if (live.size && !dotsShown()) drawLive(); });
  const forget = (prefix) => { for (const k of live.keys()) if (k.startsWith(prefix)) live.delete(k); };
  let spareLive = null;
  const clearLive = () => {
    for (const k of [...live.keys()]) if (k.startsWith("s:") && k !== spareLive) live.delete(k);
    drawLive();
  };
  let busId = 0;
  // the buses LTA reports now, each glided on over `dur` ms from where that same bus is drawn; a new one just appears
  function placeAll(prefix, sightings, all, dur) {
    const keys = matchBuses([...live].filter(([k]) => k.startsWith(prefix)), sightings, Date.now()).map((k) => k || prefix + ++busId);
    sightings.forEach((t, i) => place(keys[i], t, all, dur));
    return new Set(keys);
  }
  // bus `key` was reported as `t` ({ no, dest, type, p, load }, heading for stop `code`): glide it there over `dur` ms
  function place(key, { no, dest, type, code, p, load }, all, dur) {
    const b = live.get(key), r = all && routeTo(all, no, code), on = r && onRoute(r.m, r.s, p, r.upTo), c = stops[code];
    const bus = { no, dest, type, p, load: typeof load === "string" ? load : "", dur, seen: Date.now(), t0: Date.now() };
    if (on && on.off < 60) {
      // glide on from where it is drawn, unless that is far round the line. Where the line runs over one road twice,
      // the report can land on the other pass: then glide from the same place on that pass.
      const reach = b && metres(at(b), p) * 3 + 200, same = b?.m?.coords === r.m.coords && Math.abs(alongNow(b) - on.along) < reach;
      const a0 = same ? alongNow(b) : (b && nearAlong(r.m, at(b), on.along, reach)) ?? on.along, moved = on.along - a0;
      // which way it is going: the way it has moved along its road if it has (that settles it), else what it
      // was going before, else the guess from its stops
      const dir = Math.abs(moved) >= 30 ? Math.sign(moved) : same ? b.dir : on.dir;
      live.set(key, { ...bus, m: r.m, a0, a1: on.along, dir });
    } else {
      // off its route (or no route): the way it moved since the last report, else towards this stop
      const from = b ? at(b) : p, w = metres(from, p) > 5 ? [from, p] : b && !b.m ? b.way : [p, [c.lon, c.lat]];
      live.set(key, { ...bus, from, to: p, way: w });
    }
  }

  // ---- real buses around the view, zoomed in: every 12 s, where the incoming buses of the stops on screen are ----
  // (LTA DataMall via /api/arrivals; LTA gives bus positions only per stop, so this is every bus heading for a stop
  // in view, drawn up to 12 s behind as it glides between reports.
  // LTA moves its positions on a 12 s beat, most buses every second beat, so asking more often gains little.)
  const CITY_ZOOM = 14, POLL_MS = 12000;
  let polling = false, lastPoll = 0, cityState = "";   // cityState: "" | "on" | "down"
  const cityOn = () => map.getZoom() >= CITY_ZOOM && app.layerEnabled("buses");
  async function pollCity() {
    if (polling || document.hidden) return;
    if (!cityOn()) { if (cityState) { forget("c:"); cityState = ""; drawLive(); } return; }
    polling = true; lastPoll = Date.now();
    try {
      const b = map.getBounds(), c = map.getCenter(), mid = [c.lng, c.lat];
      // the 150 stops nearest the middle of the view (a tilted view reaches far towards the horizon)
      const codes = Object.values(stops).filter((s) => b.contains([s.lon, s.lat])).map((s) => [s.code, metres(mid, [s.lon, s.lat])])
        .sort((x, y) => x[1] - y[1]).slice(0, 150).map((x) => x[0]).sort();
      const j = codes.length
        ? await fetch("/api/arrivals?stops=" + codes.join(",")).then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        : { stops: {} };
      if (!cityOn()) return;
      // one sighting per bus: the same one seen from several stops, within 80 m
      const sightings = [];
      for (const [code, buses] of Object.entries(j.stops)) for (const x of buses) {
        const p = [x.lng, x.lat];
        if (!sightings.some((t) => t.no === x.no && t.dest === x.dest && t.type === x.type && metres(t.p, p) < 80)) sightings.push({ no: x.no, dest: x.dest, type: x.type, code, p, load: x.load });
      }
      // reported by no stop for 45 s: it has finished its trip or left the view (or the page was hidden)
      for (const [k, b] of live) if (k.startsWith("c:") && Date.now() - b.seen > 45000) live.delete(k);
      placeAll("c:", sightings, routeShapes, POLL_MS);
      cityState = "on";
      drawLive();
      // First sightings can point toward the stop. Later updates use the loaded shapes to follow the road.
      if (sightings.length && !routeShapes) routes().catch(() => {});
    } catch { cityState = "down"; } finally { polling = false; }
  }
  setInterval(pollCity, POLL_MS); pollCity();
  document.addEventListener("visibilitychange", pollCity);
  map.on("moveend", () => { if (app.cameraFollow) return; if (Date.now() - lastPoll > 4000 || !cityOn()) pollCity(); });
  const cityCount = () => [...live.keys()].filter((k) => k.startsWith("c:")).length;

  // ---- the whole city's buses, simulated ----
  // LTA publishes no feed of every bus's position (only the next few buses per stop), so, like the trains, every
  // service direction is spaced on the same clock, at 18 km/h, using that service's frequency for the time of day.
  const SIM = { speed: 5 };   // 18 km/h including stops and lights
  const FALLBACK_HEADWAY = 600;   // 10 min when this band is unpublished, or the list never arrived
  // seconds between buses on this service right now. The page reads this same lookup.
  function headwaySeconds(no, now) {
    const sec = frequencies?.[String(no)]?.[frequencyBand(now)];
    return typeof sec === "number" && sec > 0 ? sec : FALLBACK_HEADWAY;
  }
  let fleet, simCount = 0, simAt = new Map(), dotsAt = 0, hadDots = false;
  let fleetRequestedAt = -Infinity, fleetPending = false;
  function loadFleet() {
    if (fleetPending || Date.now() - fleetRequestedAt < 20_000) return;
    fleetPending = true;
    fleetRequestedAt = Date.now();
    routes().then((all) => {
      fleet = all.features.map((f, i) => ({ no: f.properties.number, m: measure(f.geometry.coordinates), seed: i * 137 }))
        .filter((r) => r.m.length > 500);
      simTick(true);
    }).catch(() => {}).finally(() => { fleetPending = false; });
  }
  const running = (now) => { const h = ((now / 3.6e6 + 8) % 24 + 24) % 24; return h >= 5.5 || h < 0.5; };   // 5:30 am to 12:30 am SGT
  function simTick(force = false) {
    if (!force && eased()) return;
    const replayAt = app.replay.at();
    const now = replayAt ?? Date.now(), t = now / 1000, out = [], at = new Map(), near = !dotsShown();
    // zoomed in, the real buses around the view take over. A followed simulated bus still has a position.
    const followSim = app.following?.()?.kind === "sim-bus";
    const draw = (replayAt != null || map.getZoom() < CITY_ZOOM) && app.layerEnabled("buses");
    if (!fleet && (draw || followSim)) loadFleet();
    if (fleet?.length && running(now) && (draw || followSim)) {
      const b = map.getBounds(), padX = (b.getEast() - b.getWest()) * 0.1, padY = (b.getNorth() - b.getSouth()) * 0.1;
      const W = b.getWest() - padX, E = b.getEast() + padX, S = b.getSouth() - padY, N = b.getNorth() + padY;
      if (draw) simCount = 0;
      let i = 0;
      for (const r of fleet) for (const { d } of trainDistances(r.m.length, true, SIM.speed, headwaySeconds(r.no, now), t + r.seed)) {
        const id = String(i++), c = along(r.m, d);
        at.set(id, c);
        if (!draw) continue;
        simCount++;
        if (c[0] < W || c[0] > E || c[1] < S || c[1] > N) continue;
        out.push({ at: c, properties: { no: r.no, id }, ...(near && { back: along(r.m, d - 8), front: along(r.m, d + 8), row: 0 }) });
      }
    } else simCount = 0;
    simAt = at;
    // a simulated bus covers a tenth of a pixel or less between ticks at these zooms, and a dot less than that a second
    if (near) {
      if (simShown.length || out.length) map.triggerRepaint();
      simShown = out;
    } else if ((hadDots || out.length) && (force || !sprites || Date.now() - dotsAt >= 1000)) {
      map.getSource("bus-sim").setData(fc(out.map((s) => pt(s.at, s.properties))));
      hadDots = out.length > 0; dotsAt = Date.now();
    }
  }
  setInterval(() => { if (app.replay.at() == null) simTick(); }, 200);
  let wereDots = dotsShown();
  map.on("moveend", () => {
    if (app.replay.at() != null) simTick(true);
    if (dotsShown() === wereDots) return;
    wereDots = !wereDots;   // the zoom crossed from dots to buses or back
    simTick(true); drawLive(true);
  });

  // ---- a stop's arrivals, refreshed every 20 s while its card is open ----
  const mins = (a) => (!a?.time ? "" : Math.max(0, Math.round((new Date(a.time) - Date.now()) / 60000)));
  const when = (a) => { const m = mins(a); return m === "" ? "–" : m === 0 ? "<b>Arriving</b>" : `${m} min`; };
  function showStop(code, opts) {
    const s = stops[code]; if (!s) return false;
    const replaying = app.replay.at() != null;
    let timer = 0, alive = true;
    showCard(`<h2>${esc(s.name)}</h2>
      <button id="stop-favourite" type="button" aria-label="Favourite bus stop" title="Favourite bus stop"></button>
      <p class="sub">Bus stop ${s.code} · ${esc(s.road)}</p>
      <p id="favourite-note" class="sub" role="status" hidden></p>
      <div id="stop-arrivals"><p class="sub">${replaying ? "Live arrivals are available in Now." : "Loading arrivals…"}</p></div>`,
      () => { alive = false; clearTimeout(timer); clearLive(); }, { kind: "stop", id: String(code) });
    const arrivals = document.getElementById("stop-arrivals");
    bindStar(document.getElementById("stop-favourite"), document.getElementById("favourite-note"), s.code);
    async function refresh() {
      try {
        const j = await fetch(ARRIVALS + code).then((r) => r.json());
        if (!alive) return;
        const svc = (j.services || []).sort((a, b) => a.no.localeCompare(b.no, "en", { numeric: true }));
        const rows = svc.map((v) => {
          const label = busLoad(v.next?.load).label;
          const load = label ? `<small class="arrival-load"><span class="load ${v.next.load}" aria-hidden="true"></span>${esc(label)}</small>` : "";
          return `<tr><th scope="row" class="svc"><button class="link" data-service="${esc(v.no)}" data-focus-key="${esc(v.no)}" title="${esc(OPERATOR[v.operator] || v.operator)}">${esc(v.no)}</button></th>
          <td>${when(v.next)}${load}</td><td>${when(v.next2)}</td><td>${when(v.next3)}</td>
          <td class="sub">${esc(TYPE[v.next?.type] || "")}${v.next?.feature === "WAB" ? ' <span role="img" aria-label="Wheelchair accessible">♿</span>' : ""}</td></tr>`;
        }).join("");
        refreshCardContent(arrivals, rows ? `<table><caption>Bus arrivals</caption>
          <thead><tr><th scope="col">Bus</th><th scope="col">Next</th><th scope="col">2nd</th><th scope="col">3rd</th><th scope="col">Type</th></tr></thead>
          <tbody>${rows}</tbody></table><p class="note">Live from LTA DataMall, updated ${new Date().toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "2-digit", minute: "2-digit" })}</p>` : `<p class="sub">No buses due right now.</p>`);
        // where the next bus of each service is now (0,0 when the operator isn't reporting it)
        const all = await routes().catch(() => null);   // the route lines, to put each bus on its road
        if (!alive) return;
        const seen = placeAll("s:", svc.filter((v) => v.next?.lat).map(({ no, next: n }) => ({ no, dest: n.destination_code, type: n.type, code, p: [n.lng, n.lat], load: n.load })), all, 3000);
        for (const k of live.keys()) if (k.startsWith("s:") && !seen.has(k)) live.delete(k);
        drawLive();
      } catch { if (alive) refreshCardContent(arrivals, `<p class="sub">Arrivals are unavailable right now.</p>`); }
      if (alive) timer = setTimeout(refresh, 20000);
    }
    if (!replaying) refresh();
    if (opts?.place !== false) map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 16) });
    return true;
  }

  // ---- a service's route, both directions: on the map, and as a line diagram with facing stops side by side ----
  const stopLabel = (c) => `<button class="link" data-stop="${esc(c)}"><small>${esc(c)}</small>${esc(stops[c]?.name || c)}</button>`;
  function diagram(svc) {
    const [a, b = []] = svc.routes.map((r) => r.filter((c) => stops[c]));
    // LTA numbers the stops on either side of a road alike: same first four digits, last digits adding to 10
    // (62129 faces 62121); failing that, two stops within 60 m face each other
    const facing = (x, y) => x.slice(0, 4) === y.slice(0, 4) && +x[4] + +y[4] === 10;
    const dist = (x, y) => (x === y || facing(x, y) ? 0 : metres([stops[x].lon, stops[x].lat], [stops[y].lon, stops[y].lat]));
    const rows = ladder(a, [...b].reverse(), dist, 60);
    const two = b.length > 0, name = (c) => esc(stops[c]?.name || c);
    const head = `<div class="dir L">↓ To ${name(a.at(-1))}</div><div></div><div></div><div></div>${two ? `<div class="dir R">↑ To ${name(b.at(-1))}</div>` : "<div></div>"}`;
    const body = rows.map(([x, y]) => x && x === y
      ? `<div class="end">${stopLabel(x)}</div><div class="rail L"><i></i></div><div class="tie same"></div><div class="rail R"><i></i></div><div></div>`
      : `<div class="lbl L">${x ? stopLabel(x) : ""}</div><div class="rail L">${x ? "<i></i>" : ""}</div><div class="tie${x && y ? " pair" : ""}"></div>
         <div class="rail R${two ? "" : " none"}">${y ? "<i></i>" : ""}</div><div class="lbl R">${y ? stopLabel(y) : ""}</div>`).join("");
    return `<div class="ladder" style="--a:${ROUTE[0]};--b:${ROUTE[1]}">${head}${body}</div>`;
  }
  async function showService(no, bus, opts) {
    const svc = services[no]; if (!svc) return false;
    const counts = svc.routes.map((r) => `${r.length} stops`).join(" · ");
    const follow = bus?.id && app.replay.at() == null ? followButton(bus.kind, bus.id) : "";
    const loadLabel = bus?.kind === "live-bus" ? busLoad(live.get(String(bus.id))?.load).label : "";
    const head = `<div class="svc-head"><span class="badge" aria-hidden="true">${esc(no)}</span><div><h2><span class="sr-only">Bus ${esc(no)}, </span>${esc(svc.name)}</h2><p class="sub">${svc.routes.length} route${svc.routes.length > 1 ? "s" : ""} · ${counts}</p></div></div>${follow}${bus?.kind === "sim-bus" ? '<p class="sub">Simulated bus</p>' : ""}${loadLabel ? `<p class="sub">${esc(loadLabel)}</p>` : ""}`;
    // fade the MRT while a bus route is up, so the route reads first (railOpacity is the style's own, saved at start)
    if (railOpacity !== undefined) map.setPaintProperty("rail-line", "line-opacity", 0.25);
    const id = showCard(`${head}<div class="card-details"><p class="sub">Loading route…</p></div>`, () => {
      map.getSource("bus-route").setData(fc([]));
      if (railOpacity !== undefined) map.setPaintProperty("rail-line", "line-opacity", railOpacity);
      const sid = bus?.kind === "live-bus" ? String(bus.id) : "";
      const cur = app.following?.();
      if (sid.startsWith("s:") && !(cur?.kind === "live-bus" && cur.id === sid)) { live.delete(sid); drawLive(); }
    }, { kind: "service", id: String(no) });
    let all;
    try { all = await routes(); } catch { updateCard(id, `<p class="sub">The route can't be loaded right now.</p>`); return true; }
    if (!isOpen(id)) return true;   // another card opened while the routes downloaded
    const shapes = all.features.filter((f) => f.properties.number === no);
    const ends = new Set(svc.routes.flatMap((r) => [r[0], r.at(-1)]));
    const routeStops = svc.routes.flatMap((codes, d) => codes.filter((c) => stops[c]).map((c) => pt([stops[c].lon, stops[c].lat], { code: c, name: stops[c].name, pattern: d, ...(ends.has(c) && { end: 1 }) })));
    map.getSource("bus-route").setData(fc([...shapes, ...routeStops]));
    updateCard(id, diagram(svc));
    const b = new maplibregl.LngLatBounds(); routeStops.forEach((f) => b.extend(f.geometry.coordinates));
    // Follow already owns the camera. Fitting the whole route would yank it away from the bus.
    const following = document.querySelector("#card [data-follow-kind][aria-pressed='true']");
    // A tapped live bus stays in view: the whole route is too far out for live buses, so there would be none to follow.
    if (!b.isEmpty() && !following && bus?.kind !== "live-bus" && opts?.place !== false) map.fitBounds(b, { padding: fitPadding(), maxZoom: 15 });
    return true;
  }

  // A stop's own buses stop updating when its card closes, so opening one hands over to the same bus in the view's list.
  function lasting(id) {
    const b = String(id).startsWith("s:") && live.get(id);
    if (!b) return id;
    const [best] = [...live].filter(([k, x]) => k.startsWith("c:") && x.no === b.no && x.dest === b.dest && x.type === b.type)
      .map(([k, x]) => [k, metres(at(x), at(b))]).filter(([, d]) => d < 400).sort((x, y) => x[1] - y[1]);
    return best ? best[0] : id;
  }
  const openBus = (kind) => (f) => {
    const id = kind === "live-bus" ? lasting(f.properties?.id) : f.properties?.id;
    spareLive = kind === "live-bus" && id ? String(id) : null;
    showService(f.properties.no, id == null || id === "" ? undefined : { kind, id: String(id) });
    spareLive = null;
  };
  const busEntry = (kind) => ({
    group: "Buses", key: (p) => `${kind}:${p.id}`,
    label: (p) => [`Bus ${p.no}`, kind === "sim-bus" ? "Simulated" : busLoad(p.load).label].filter(Boolean).join(" · "),
  });
  const stopEntry = { group: "Bus stops", key: (p) => p.code, label: (p) => `${p.name} · ${p.code}` };
  const openStop = (f) => showStop(f.properties.code);
  app.onClick("bus-route-end", openStop, stopEntry);
  for (const [kind, dot, custom] of [["live-bus", "bus-live-dot", live3d], ["sim-bus", "bus-sim-dot", sim3d]]) {
    const entry = busEntry(kind), open = openBus(kind);
    if (custom) app.onClick(custom.layer.id, open, entry, custom);
    app.onClick(dot, open, entry);
  }
  for (const layer of ["bus-route-stop", "bus-stop"]) app.onClick(layer, openStop, stopEntry);

  const nearby = (c, r) => Object.values(stops).map((s) => ({ ...s, dist: metres(c, [s.lon, s.lat]) })).filter((s) => s.dist <= r).sort((a, b) => a.dist - b.dist);
  function search(q) {
    const k = q.replace(/^bus\s+/i, "").toUpperCase();
    if (services[k]) return showService(k), true;
    if (/^\d{5}$/.test(k) && stops[k]) return showStop(k);
    const s = Object.values(stops).find((x) => x.name.toLowerCase().includes(q.toLowerCase()));
    return s ? showStop(s.code) : false;
  }
  const where = (kind, id) => {
    if (kind === "live-bus") { const b = live.get(id); return b ? at(b) : null; }
    if (kind === "sim-bus") { const c = simAt.get(String(id)); return c ? [c[0], c[1]] : null; }
    return null;
  };
  const release = (id) => { if (live.delete(String(id))) drawLive(); };
  let wasEnabled = app.layerEnabled("buses");
  function syncVisibility() {
    const enabled = app.layerEnabled("buses");
    if (enabled === wasEnabled) return;
    wasEnabled = enabled;
    pollCity();
    simTick(true);
  }
  return { showStop, showService, nearby, search, where, release, syncVisibility, count: () => live.size,
    drawReplay: () => { simTick(true); drawLive(true); },
    headway: (no) => headwaySeconds(no, Date.now()),
    // the status line: real buses around the view zoomed in, the simulated fleet zoomed out
    status: () => (cityState === "on" ? `${cityCount()} live buses in view` : cityState === "down" ? "live buses unavailable" : cityOn() ? "finding live buses…" : `${simCount} buses (simulated)`), suggestions: Object.keys(services).map((n) => "Bus " + n) };
}
