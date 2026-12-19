// Live speed bands and incidents from LTA DataMall, via /api/traffic. Speed lines are not clickable, so a click
// lands on whatever is underneath. A failed refresh keeps the last lines and dots.
import { showCard, esc } from "./ui.js";
import { initErp } from "./erp.js";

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
    showCard(`<h2>${esc(p.type)}</h2><p>${esc(p.message)}</p><p class="note">Traffic: LTA DataMall</p>`);
  });
  app.groups.traffic = ["traffic-speed", "traffic-incident", ...initErp(map, app)];

  let incidents = null, failed = false; // null until a fetch has been drawn; a later failure leaves the count
  async function poll() {
    try {
      const r = await fetch("/api/traffic");
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (j.speeds?.type !== "FeatureCollection" || j.incidents?.type !== "FeatureCollection") throw new Error("bad payload");
      map.getSource("traffic-speed").setData(j.speeds);
      map.getSource("traffic-incident").setData(j.incidents);
      incidents = j.incidents.features.length;
      failed = false;
    } catch { failed = true; } // keep the last lines and dots
  }
  poll();
  setInterval(poll, 60000);
  return {
    incidents: () => incidents,
    unavailable: () => failed && incidents == null,
  };
}
