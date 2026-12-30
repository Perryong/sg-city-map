// Free taxis: data.gov.sg (Singapore Open Data Licence), updated about every minute. Zoomed out, one gold dot per taxi,
// and a soft gold glow where they bunch up.
// From zoom CAR_ZOOM, a taxi that has moved since the last update is a gold car pointing the way it went (taxiHeadings);
// one that hasn't yet stays a dot. Not clickable, so a click lands on the bus, stop or camera underneath. A failed
// refresh keeps the last positions.
import { taxiPositions, taxiHeadings, taxiGlideFrom, taxiGlideAt, screenSprite } from "./geo.js";
import { eased, onActivity } from "./pace.js";

const FEED = "https://api.data.gov.sg/v1/transport/taxi-availability";
const CAR_ZOOM = 14;
const GLIDE_MS = 60000;
const fc = (features) => ({ type: "FeatureCollection", features });

// sprites: from loadSprites (sprites.js); without its taxi sheet, taxis are dots at every zoom
export function initTaxis(map, app, sprites) {
  const cars = !!sprites?.taxiSize;
  map.addSource("taxis", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  // One taxi stays faint. Overlap turns the same gold up. The glow is gone at CAR_ZOOM, where the cars take over.
  const gold = (a) => `rgba(196, 160, 53, ${a})`;
  map.addLayer({
    id: "taxi-heat", type: "heatmap", source: "taxis",
    paint: {
      "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 10, 0.35, 13, 0.7],
      "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, gold(0), 0.25, gold(0.3), 0.6, gold(0.6), 1, gold(0.85)],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 10, 10, 14, 26],
      "heatmap-opacity": ["interpolate", ["linear"], ["zoom"], 12, 0.85, 14, 0],
    },
  });
  const dot = (id, extra) => map.addLayer({
    id, type: "circle", source: "taxis", ...extra,
    paint: { "circle-color": "#c4a035", "circle-radius": z(1.2, 2.5), "circle-stroke-color": "#fff", "circle-stroke-width": z(0.6, 1) },
  });
  dot("taxi-dot", cars ? { maxzoom: CAR_ZOOM } : {});
  app.groups.taxis = ["taxi-heat", "taxi-dot"];
  if (cars) {
    dot("taxi-dot-still", { minzoom: CAR_ZOOM, filter: ["!", ["has", "img"]] });
    map.addLayer({ id: "taxi-car", type: "symbol", source: "taxis", minzoom: CAR_ZOOM, filter: ["has", "img"],
      layout: { "icon-image": ["get", "img"], "icon-size": sprites.taxiSize, "icon-rotate": ["get", "rot"], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-pitch-alignment": "viewport", "icon-rotation-alignment": "viewport", "symbol-z-order": "viewport-y" } });
    app.groups.taxis.push("taxi-dot-still", "taxi-car");
  }

  let snap = null, failed = false, drawnReplay;
  const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  let reduced = !!motion?.matches;
  motion?.addEventListener("change", () => { reduced = motion.matches; draw(); });
  let glideTimer = 0;
  // A car's frame depends on how its bearing looks on screen, so it is worked out again when the map moves. Only
  // taxis in view get one; the rest stay dots until they come into view. While zoomed in, a matched taxi slides
  // from where it was to where it is over the minute until the next poll. Zoomed out, the dots take the new place at once.
  function gliding() {
    return !reduced && cars && app.layerEnabled("taxis") && map.getZoom() >= CAR_ZOOM && snap?.moving && Date.now() - snap.t0 < GLIDE_MS;
  }
  function draw(force = false) {
    if (!snap || app.replay.at() != null || (!force && eased())) return;
    const near = cars && map.getZoom() >= CAR_ZOOM, view = near && map.getBounds(), slide = gliding();
    const t = slide ? (Date.now() - snap.t0) / GLIDE_MS : 1;
    map.getSource("taxis").setData(fc(snap.points.map((to, i) => {
      const coordinates = slide ? taxiGlideAt(snap.from[i], to, t) : to;
      const properties = {}, b = snap.bearings[i];
      if (near && b != null && view.contains(coordinates)) {
        const p = map.project(coordinates), m = 8 / 111320, r = (b * Math.PI) / 180;
        const q = map.project([coordinates[0] + (m * Math.sin(r)) / Math.cos((coordinates[1] * Math.PI) / 180), coordinates[1] + m * Math.cos(r)]);
        const { frame, rot } = screenSprite(q.x - p.x, q.y - p.y);
        properties.img = `taxi-${frame}`; properties.rot = rot;
      }
      return { type: "Feature", properties, geometry: { type: "Point", coordinates } };
    })));
    if (slide && !glideTimer) glideTimer = setTimeout(() => { glideTimer = 0; draw(); }, 100);
  }
  function drawReplay() {
    if (app.replay.at() == null) {
      drawnReplay = undefined;
      draw(true);
      return;
    }
    const frame = app.replay.frame("taxis");
    if (frame === drawnReplay) return;
    drawnReplay = frame;
    const coords = frame?.data, features = [];
    for (let i = 0; i < (coords?.length ?? 0); i += 2) {
      features.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [coords[i], coords[i + 1]] } });
    }
    map.getSource("taxis").setData(fc(features));
  }
  drawReplay();
  onActivity(() => draw());
  async function poll() {
    try {
      const r = await fetch(FEED, { signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(r.status);
      const json = await r.json();
      if (!Array.isArray(json?.features) || !json.features.some((f) =>
        f?.geometry?.type === "MultiPoint" && Array.isArray(f.geometry.coordinates))) throw new Error("bad taxi payload");
      const { points } = taxiPositions(json);
      const from = taxiGlideFrom(snap?.points, points);
      const at = Date.now();
      snap = { points, bearings: taxiHeadings(snap, points), from, moving: from.some(Boolean), t0: at };
      app.replay.capture("taxis", at, () => {
        const coords = new Float64Array(points.length * 2);
        points.forEach((point, i) => coords.set(point, i * 2));
        return coords;
      });
      failed = false;
      draw();
    } catch { failed = true; }   // keep the last positions and bearings; do not clear the source
  }
  poll();
  setInterval(poll, 60000);
  if (cars) {
    let queued = false;
    map.on("move", () => {
      if (queued || map.getZoom() < CAR_ZOOM - 0.5) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; draw(); });
    });
    map.on("zoomend", () => draw());   // crossing CAR_ZOOM adds or drops the car properties
  }
  return {
    drawReplay,
    count: () => snap?.points.length,
    unavailable: () => failed && !snap,
  };
}
