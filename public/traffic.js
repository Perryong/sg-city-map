// Live speed bands and incidents from LTA DataMall, via /api/traffic. Speed lines are not clickable, so a click
// lands on whatever is underneath. A failed refresh keeps the last lines and dots.
import { showCard, esc } from "./ui.js";
import { initErp } from "./erp.js";
import { replayTime } from "./replay.js";

const empty = () => ({ type: "FeatureCollection", features: [] });

export function initTraffic(map, app) {
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  map.addSource("traffic-speed", { type: "geojson", data: empty() });
  map.addLayer({
    id: "traffic-speed",
    type: "line",
    source: "traffic-speed",
    layout: { "line-cap": "round" },
    paint: {
      "line-color": ["case", ["<=", ["get", "band"], 2], "#d42e12", ["<=", ["get", "band"], 4], "#e8a317", "#1a9b4b"],
      "line-width": z(1.2, 3),
    },
  });
  map.addSource("traffic-incident", { type: "geojson", data: empty() });
  map.addLayer({
    id: "traffic-incident",
    type: "circle",
    source: "traffic-incident",
    paint: {
      "circle-color": "#d42e12",
      "circle-radius": z(4, 7),
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1.5,
    },
  });
  app.onClick("traffic-incident", (f) => {
    const p = f.properties;
    const frame = app.replay.frame("incidents");
    if (app.replay.at() != null ? !frame || frame.at !== p.capturedAt : p.capturedAt != null) return;
    const note = frame ? `Captured in this tab at ${replayTime(frame.at)} · LTA DataMall` : "Traffic: LTA DataMall";
    showCard(`<h2>${esc(p.type)}</h2><p>${esc(p.message)}</p><p class="note">${esc(note)}</p>`);
  });
  app.groups.traffic = ["traffic-speed", "traffic-incident", ...initErp(map, app)];

  let live, failed = false, drawnReplay;
  function drawReplay() {
    const source = map.getSource("traffic-incident");
    if (app.replay.at() == null) {
      drawnReplay = undefined;
      source.setData(live ?? empty());
      return;
    }
    const frame = app.replay.frame("incidents");
    if (frame === drawnReplay) return;
    drawnReplay = frame;
    const data = empty();
    if (frame) data.features = frame.data.features.map((f) => ({
      ...f, properties: { ...f.properties, capturedAt: frame.at },
    }));
    source.setData(data);
  }
  async function fetchPart(part) {
    const query = part === "speeds" ? "speeds&format=bands" : part;
    const response = await fetch(`/api/traffic?part=${query}`, { signal: AbortSignal.timeout(25_000) });
    if (!response.ok) throw new Error(String(response.status));
    const data = (await response.json())[part];
    if (data?.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Bad traffic feed");
    return data;
  }

  async function pollIncidents() {
    try {
      live = await fetchPart("incidents");
      app.replay.capture("incidents", Date.now(), () => live);
      if (app.replay.at() == null) drawReplay();
      failed = false;
    } catch { failed = true; }
  }
  let speedTimer, speedPending = false;
  async function pollSpeed() {
    if (speedPending) return;
    speedPending = true;
    try {
      const data = await fetchPart("speeds");
      if (speedTimer) map.getSource("traffic-speed").setData(data);
    } catch { /* keep the last speed bands */ }
    finally { speedPending = false; }
  }
  function syncSpeed(enabled) {
    if (enabled && !speedTimer) {
      speedTimer = setInterval(pollSpeed, 60000);
      pollSpeed();
    } else if (!enabled && speedTimer) {
      clearInterval(speedTimer);
      speedTimer = undefined;
    }
  }
  pollIncidents();
  setInterval(pollIncidents, 60000);
  setTimeout(() => syncSpeed(app.layerEnabled("traffic") && app.replay.at() == null), 2500);
  return {
    drawReplay,
    syncSpeed,
    incidents: () => live?.features.length,
    unavailable: () => failed && !live,
  };
}
