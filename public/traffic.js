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
  async function poll() {
    try {
      const r = await fetch("/api/traffic", { signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (!Array.isArray(j.speeds?.features) || !Array.isArray(j.incidents?.features) ||
        j.speeds.type !== "FeatureCollection" || j.incidents.type !== "FeatureCollection") throw new Error("bad traffic payload");
      map.getSource("traffic-speed").setData(j.speeds);
      live = j.incidents;
      app.replay.capture("incidents", Date.now(), () => live);
      if (app.replay.at() == null) drawReplay();
      failed = false;
    } catch { failed = true; } // keep the last lines and dots
  }
  poll();
  setInterval(poll, 60000);
  return {
    drawReplay,
    incidents: () => live?.features.length,
    unavailable: () => failed && !live,
  };
}
