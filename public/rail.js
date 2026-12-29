// MRT and LRT: the lines and stations from OpenStreetMap (data/rail.json, built by tools/build-rail.mjs), and
// simulated trains running them. There is no public live feed of train positions in Singapore, so the trains are
// evenly spaced at a typical headway and speed, on the same clock for every viewer, during operating hours.
import { measure, along, project, trainDistances, metres } from "./geo.js";
import { showCard, isOpen, esc, fitPadding, followButton } from "./ui.js";
import { eased, onActivity } from "./pace.js";
import { mpp } from "./sprites.js";
import { vehicleLayer } from "./vehicle-layer.js";
import { CROWD_LEVELS, crowdPlatforms, crowdReadings, watchCrowding } from "./station-crowding.js";

// average speed including station stops (m/s) and headway (s)
const RUN = { MRT: { speed: 11, headway: 300 }, LRT: { speed: 7, headway: 420 } };
const TRAIN_ZOOM = 12.5;   // dots below this, rendered trains above
const fc = (features) => ({ type: "FeatureCollection", features });
const crowdTime = new Intl.DateTimeFormat("en-SG", {
  timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit",
});

// sprites: from loadSprites (sprites.js), or null to draw trains as dots only
export async function initRail(map, app, sprites) {
  const data = await fetch("data/rail.json").then((r) => r.json());
  const LINE = Object.fromEntries(data.lines.map((l) => [l.id, l]));
  const paths = data.paths.map((p, i) => {
    const m = measure(p.coords), ends = (p.name.match(/\((.+) → (.+)\)/) || []).slice(1);
    const lrt = /LRT|Sentosa/.test(p.name);
    const sprite = sprites?.lines.includes(p.line) ? p.line : lrt ? (p.line === "SE" ? "SE" : "LRT") : null;   // which train livery
    return { ...p, i, m, ends, sprite, loop: metres(p.coords[0], p.coords.at(-1)) < 300, kind: lrt ? "LRT" : "MRT", run: RUN[lrt ? "LRT" : "MRT"] };
  });
  const stations = data.stations.map((s, i) => ({ ...s, i }));
  // where two drawn paths of one line run over the same track (CCL's loop and branch, the LRT loops), each runs half
  // as often, so the shared track keeps the line's real frequency
  // ponytail: per-path, judged on every 10th vertex; per-section headways if a branch ever needs its own frequency
  for (const p of paths) {
    const others = paths.filter((o) => o !== p && o.line === p.line), pts = p.coords.filter((_, k) => k % 10 === 0);
    const shared = pts.filter((c) => others.some((o) => project(o.m, c).off < 40)).length;
    if (shared > pts.length / 2) p.run = { ...p.run, headway: p.run.headway * 2 };
  }

  // feature ids (1-based: 0 is unreliable) so the line highlight (feature-state) works
  map.addSource("rail", { type: "geojson", data: fc(paths.map((p) => ({ type: "Feature", id: p.i + 1, properties: { line: p.line, colour: p.colour }, geometry: { type: "LineString", coordinates: p.coords } }))) });
  map.addSource("stations", { type: "geojson", data: fc(stations.map((s) => ({ type: "Feature", properties: { i: s.i, name: s.name, colour: s.lines.length > 1 ? "#1d1b18" : LINE[s.lines[0]].colour, big: s.lines.length > 1 ? 1 : 0 }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } }))) });
  map.addSource("trains", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  map.addLayer({ id: "rail-casing", type: "line", source: "rail", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": z(3.5, 11) } });
  map.addLayer({ id: "rail-line", type: "line", source: "rail", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": ["get", "colour"], "line-width": z(1.8, 6.5), "line-opacity": ["case", ["boolean", ["feature-state", "dim"], false], 0.2, 1] } });
  map.addLayer({ id: "rail-train", type: "circle", source: "trains", ...(sprites && { maxzoom: TRAIN_ZOOM }), paint: { "circle-color": ["get", "colour"], "circle-radius": z(2.6, 8), "circle-stroke-color": "#fff", "circle-stroke-width": z(1, 2.5) } });
  map.addLayer({ id: "rail-station", type: "circle", source: "stations", paint: { "circle-color": "#fff", "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, ["case", ["==", ["get", "big"], 1], 3.2, 2.4], 16, ["case", ["==", ["get", "big"], 1], 10.5, 8]], "circle-stroke-color": ["get", "colour"], "circle-stroke-width": z(1.2, 3) } });
  // zoomed in, each train is the Blender-rendered one in its line's colours, turned to the way it is going on screen
  // (each frame moves a train a quarter of a pixel or more, so a wider view redraws less often)
  const trains3d = sprites && vehicleLayer(map, { id: "rail-train-3d", minzoom: TRAIN_ZOOM, sheet: sprites.trains, vehicles: trainSprites,
    repaintIn: () => (eased() || app.replay.at() != null ? null : Math.min(250, (250 * mpp(map.getZoom())) / RUN.MRT.speed)) });
  if (trains3d) map.addLayer(trains3d.layer);
  map.addLayer({ id: "rail-label", type: "symbol", source: "stations", minzoom: 12.2, layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": z(10, 14), "text-offset": [0, 1.1], "text-anchor": "top" }, paint: { "text-color": "#1d1b18", "text-halo-color": "#fff", "text-halo-width": 1.6 } });
  // red on top of the line's own colour. An empty filter matches nothing, so a normal service draws no red.
  map.addLayer({
    id: "rail-alert", type: "line", source: "rail", filter: ["in", ["get", "line"], ["literal", []]],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#d42e12", "line-width": z(2.4, 7.5), "line-opacity": ["case", ["boolean", ["feature-state", "dim"], false], 0.2, 1] },
  }, "rail-train");
  map.addSource("rail-alert-stations", { type: "geojson", data: fc([]) });
  map.addLayer({
    id: "rail-alert-station", type: "circle", source: "rail-alert-stations",
    paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 6, 16, 16], "circle-color": "transparent", "circle-stroke-color": "#d42e12", "circle-stroke-width": z(2, 3.5) },
  }, "rail-label");
  app.groups.rail = ["rail-casing", "rail-line", "rail-alert", "rail-station", "rail-alert-station", "rail-label"];
  app.groups.trains = ["rail-train", "rail-train-3d"];

  const crowdLayer = "rail-crowding", crowdToggle = document.querySelector('[data-group="crowding"]');
  const railToggle = document.querySelector('[data-group="rail"]');
  const platforms = stations.map(crowdPlatforms);
  let stopCrowding, stationCard, crowdByLine = new Map();
  map.addSource(crowdLayer, { type: "geojson", data: fc([]) });
  map.addLayer({
    id: crowdLayer, type: "circle", source: crowdLayer,
    layout: { visibility: "none" },
    paint: { "circle-radius": z(5, 14), "circle-color": "transparent",
      "circle-stroke-color": ["get", "colour"], "circle-stroke-width": z(2, 4) },
  }, "rail-label");
  app.groups.crowding = [crowdLayer];

  function crowdDetails(s) {
    if (!stopCrowding || !platforms[s.i].length) return "";
    const rows = crowdReadings(platforms[s.i], crowdByLine, Date.now()).map(({ line, reading }) => {
      const value = reading
        ? `${CROWD_LEVELS[reading.level].label} · ${crowdTime.format(reading.startsAt)} to ${crowdTime.format(reading.endsAt)} SGT`
        : "Reading unavailable";
      return `<li>${esc(LINE[line].name)} · ${esc(value)}</li>`;
    });
    return `<h3>Platform crowding</h3><ul>${rows.join("")}</ul><p class="note">LTA DataMall · Station rings show the busiest reported platform.</p>`;
  }

  function paintCrowding(byLine, now) {
    crowdByLine = byLine;
    const points = stations.flatMap((s) => {
      const level = crowdReadings(platforms[s.i], byLine, now).reduce((highest, { reading }) => {
        const level = CROWD_LEVELS[reading?.level];
        return level && (!highest || level.rank > highest.rank) ? level : highest;
      }, null);
      return level ? [{ type: "Feature", properties: { colour: level.colour },
        geometry: { type: "Point", coordinates: [s.lon, s.lat] } }] : [];
    });
    map.getSource(crowdLayer).setData(fc(points));
    if (stationCard && isOpen(stationCard.id)) {
      document.getElementById("platform-crowding").innerHTML = crowdDetails(stationCard.station);
    }
  }

  function syncCrowding(replaying = false) {
    const enabled = crowdToggle.checked && railToggle.checked && !replaying;
    map.setLayoutProperty(crowdLayer, "visibility", enabled ? "visible" : "none");
    if (enabled && !stopCrowding) {
      stopCrowding = watchCrowding(paintCrowding);
    } else if (!enabled && stopCrowding) {
      stopCrowding();
      stopCrowding = null;
      paintCrowding(new Map(), Date.now());
    }
  }

  // ---- simulated trains ----
  // MRT runs about 5:30 am to 12:30 am Singapore time
  const running = (now) => { const h = ((now / 3.6e6 + 8) % 24 + 24) % 24; return h >= 5.5 || h < 0.5; };
  let trainList = [], trainsAt = null;
  // where every train is at this moment (the replay's moment, or now)
  function advance() {
    const now = app.replay.at() ?? (eased() && trainsAt != null ? trainsAt : Date.now()), t = now / 1000;
    if (now === trainsAt) return;
    trainsAt = now;
    trainList = running(now) ? paths.flatMap((p) => trainDistances(p.m.length, p.loop, p.run.speed, p.run.headway, t + p.i * 97).map((tr) => ({ p, ...tr }))) : [];
  }
  const trainProps = (p, k) => ({ k: String(k), line: p.line, colour: p.colour });
  function trainSprites() {
    advance();
    return trainList.flatMap(({ p, d, dir }, k) => (p.sprite
      ? [{ at: along(p.m, d), back: along(p.m, d - 10 * dir), front: along(p.m, d + 10 * dir), row: sprites.lines.indexOf(p.sprite), properties: trainProps(p, k) }] : []));
  }
  function drawDots() {
    advance();
    map.getSource("trains").setData(fc(trainList.map(({ p, d }, k) =>
      ({ type: "Feature", properties: trainProps(p, k), geometry: { type: "Point", coordinates: along(p.m, d) } }))));
  }
  const dotsShown = () => !sprites || map.getZoom() < TRAIN_ZOOM;
  function draw() {
    if (dotsShown()) drawDots();
    else { advance(); map.triggerRepaint(); }
  }
  draw();
  // the sprites keep themselves moving while any is in view; this brings in new arrivals, and moves the dots, which
  // cover less than a pixel a second at their zooms
  setInterval(() => { if (app.replay.at() == null && !eased()) draw(); }, sprites ? 1000 : 100);
  onActivity(() => { if (!eased() && !dotsShown()) map.triggerRepaint(); });
  let hadDots = dotsShown();
  map.on("zoom", () => { if (dotsShown() !== hadDots) { hadDots = !hadDots; if (hadDots) drawDots(); } });

  // ---- cards ----
  // buttons, so a line card opens from here too (the legend is hidden on phones)
  const chips = (ids) => ids.map((id) => `<button class="chip" data-line="${esc(id)}" style="--rail-colour:${LINE[id].colour}">${esc(LINE[id].name)}</button>`).join("");
  function showStation(s, opts) {
    const near = app.bus?.nearby([s.lon, s.lat], 300) || [];
    const id = showCard(`<h2>${esc(s.name)}</h2><p class="sub">${esc(s.codes.join(" · ") || "Station")}</p>${chips(s.lines)}
      <div id="platform-crowding">${crowdDetails(s)}</div>
      <h3>Bus stops within 300 m</h3>${near.length ? `<ul>${near.slice(0, 8).map((b) => `<li><button class="link" data-stop="${esc(b.code)}">${esc(b.name)}</button> <span class="sub">${esc(b.code)} · ${Math.round(b.dist)} m</span></li>`).join("")}</ul>` : `<p class="sub">None</p>`}`, undefined, { kind: "station", id: String(s.i) });
    stationCard = { id, station: s };
    if (opts?.place !== false) map.easeTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 15) });
  }
  function showLine(id) {
    const L = LINE[id], ps = paths.filter((p) => p.line === id), main = ps.reduce((a, b) => (b.m.length > a.m.length ? b : a));
    const mine = stations.filter((s) => s.lines.includes(id));
    // stations in track order along each drawn path (a branch or loop gets its own list)
    const section = (p) => mine.map((s) => ({ s, ...project(p.m, [s.lon, s.lat]) })).filter((x) => x.off < 150).sort((a, b) => a.along - b.along);
    const km = ps.reduce((a, p) => a + p.m.length, 0) / 1000;
    showCard(`<h2><span class="chip" style="--rail-colour:${L.colour}">${esc(id)}</span> ${esc(L.name)}</h2>
      <p class="sub">${mine.length} stations · ${km.toFixed(1)} km of track drawn · trains every ~${Math.round(RUN[main.kind].headway / 60)} min (simulated)</p>
      ${ps.map((p) => `${ps.length > 1 ? `<h3>${esc(p.name)}</h3>` : ""}<ol>${section(p).map(({ s }) => `<li><button class="link" data-station="${s.i}">${esc(s.name)}</button> <span class="sub">${esc(s.codes.join(" "))}</span></li>`).join("")}</ol>`).join("")}`,
      () => paths.forEach((p) => map.setFeatureState({ source: "rail", id: p.i + 1 }, { dim: false })));
    paths.forEach((p) => map.setFeatureState({ source: "rail", id: p.i + 1 }, { dim: p.line !== id }));
    const b = new maplibregl.LngLatBounds(); ps.forEach((p) => p.coords.forEach((c) => b.extend(c)));
    map.fitBounds(b, { padding: fitPadding(), pitch: 0, bearing: 0 });
  }
  function showTrain(k) {
    const tr = trainList[k]; if (!tr) return;
    const { p, dir } = tr, to = p.loop ? (p.name.includes("↺") ? "anticlockwise loop" : "loop") : dir > 0 ? p.ends[1] : p.ends[0];
    showCard(`<h2><span class="chip" style="--rail-colour:${p.colour}">${esc(p.line)}</span> ${esc(LINE[p.line].name)} train</h2>
      <p class="sub">Towards ${esc(to || "the end of the line")}</p>
      ${app.replay.at() == null ? followButton("train", String(k)) : ""}
      <p class="note">Simulated: Singapore publishes no live train positions, so trains run evenly spaced at a typical headway (${Math.round(RUN[p.kind].headway / 60)} min) and speed. For live service status see the operator's alerts.</p>`);
  }

  const trainEntry = { group: "Trains", key: (p) => p.k, label: (p) => `${LINE[p.line].name} train` };
  if (trains3d) app.onClick("rail-train-3d", (f) => showTrain(f.properties.k), trainEntry, trains3d);
  app.onClick("rail-train", (f) => showTrain(f.properties.k), trainEntry);
  app.onClick("rail-station", (f) => showStation(stations[f.properties.i]), {
    group: "Stations", key: (p) => p.i, label: (p) => p.name,
  });

  // legend: every line, click to see its stations
  document.getElementById("legend").innerHTML = data.lines.map((l) => `<button data-line="${l.id}"><span class="swatch" style="background:${l.colour}"></span>${esc(l.name)}</button>`).join("");

  function search(q) {
    const s = q.toLowerCase(), st = stations.find((x) => x.name.toLowerCase() === s || x.codes.some((c) => c.toLowerCase() === s)) || stations.find((x) => x.name.toLowerCase().includes(s));
    if (st) showStation(st);
    return !!st;
  }
  const where = (id) => { advance(); const tr = trainList[id]; return tr ? along(tr.p.m, tr.d) : null; };

  // LTA often names stations with codes such as JUR. rail.json mostly uses NS1-style refs, so an unmatched
  // code highlights the whole line. No partial stretch is drawn.
  let alert = { normal: true, messages: [], segments: [] };
  const banner = document.getElementById("train-alert");
  function paintAlert(next) {
    alert = next;
    const lines = [...new Set(next.segments.map((s) => s.line).filter((id) => LINE[id]))];
    map.setFilter("rail-alert", ["in", ["get", "line"], ["literal", lines]]);
    const codes = new Set();
    for (const seg of next.segments) for (const code of seg.stations) codes.add(String(code).toUpperCase());
    const hits = codes.size ? stations.filter((s) => s.codes.some((c) => codes.has(c.toUpperCase()))) : [];
    map.getSource("rail-alert-stations").setData(fc(hits.map((s) => ({
      type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    }))));
    if (next.normal) {
      banner.hidden = true;
      banner.textContent = "";
      return;
    }
    banner.textContent = next.messages[0] || "Train service disrupted";
    banner.hidden = false;
  }
  banner.addEventListener("click", () => {
    if (alert.normal) return;
    const body = alert.messages.map((m) => `<p>${esc(m)}</p>`).join("") || "<p>Train service disrupted.</p>";
    const shuttles = [...new Set(alert.segments.map((s) => s.shuttle.trim()).filter((s) => s && !/^no$/i.test(s)))];
    const shuttle = shuttles.length ? `<h3>Free shuttle</h3>${shuttles.map((s) => `<p>${esc(s)}</p>`).join("")}` : "";
    showCard(`<h2>Train service</h2>${body}${shuttle}<p class="note">Train alerts: LTA DataMall</p>`);
  });
  async function poll() {
    try {
      const r = await fetch("/api/alerts");
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (typeof j.normal !== "boolean" || !Array.isArray(j.messages) || !Array.isArray(j.segments)) throw new Error("bad payload");
      paintAlert(j);
      app.trainAlertsPolled = true;
    } catch { /* a failed fetch keeps the last alert */ }
  }
  app.applyTrainAlerts = paintAlert;
  if (window.smallsg) window.smallsg.applyTrainAlerts = paintAlert;
  poll();
  setInterval(poll, 90 * 1000);

  return { syncCrowding, showStation: (i, opts) => { const s = stations[i]; if (s) showStation(s, opts); }, showLine, search, count: () => trainList.length, suggestions: stations.map((s) => s.name), where, applyTrainAlerts: paintAlert, drawReplay: draw };
}
