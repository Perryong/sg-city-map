// Day and night from the sun at Singapore. A shade under the buildings, a darker extrusion, and a warm light on
// the vehicles. The clock decides, unless the weather timeline is showing a past moment. No button.
import { isNight } from "./geo.js";

const SHADE = "#061422", GLOW = "#ffe7a3", WALL = "#1c2838";
// The night glow, in screen px. The plane is an SDF icon drawn at 0.45 (zoom 8) to 1 (zoom 14) of its size, and an SDF
// halo only has about 6 px x that size to draw in: a fixed 4 px floods the icon's whole square when zoomed out.
// (Train and bus sprites are not SDF, so they ignore the halo.)
const GLOW_WIDTH = ["interpolate", ["linear"], ["zoom"], 8, 2, 14, 4];
const HALO = ["rail-train-3d", "bus-sim-3d", "bus-live-3d", "plane"];
const STROKE = ["rail-train", "bus-sim-dot", "bus-live-dot"];
const WORLD = {
  type: "Feature",
  properties: {},
  geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]] },
};

export function initNight(map, app) {
  map.addSource("night-shade", { type: "geojson", data: WORLD });
  map.addLayer({
    id: "night-shade",
    type: "fill",
    source: "night-shade",
    paint: { "fill-color": SHADE, "fill-opacity": 0 },
  }, map.getLayer("building-3d") ? "building-3d" : undefined);

  let buildingDay, buildingSeen = false, mode = null;
  const strokeDay = {}, haloDay = {};

  function remember() {
    if (!buildingSeen && map.getLayer("building-3d")) {
      buildingDay = map.getPaintProperty("building-3d", "fill-extrusion-color");
      buildingSeen = true;
    }
    for (const id of STROKE) {
      if (Object.hasOwn(strokeDay, id) || !map.getLayer(id)) continue;
      strokeDay[id] = map.getPaintProperty(id, "circle-stroke-color");
    }
    for (const id of HALO) {
      if (Object.hasOwn(haloDay, id) || !map.getLayer(id)) continue;
      haloDay[id] = {
        color: map.getPaintProperty(id, "icon-halo-color"),
        width: map.getPaintProperty(id, "icon-halo-width"),
      };
    }
  }

  function instant(date) {
    if (date != null) return new Date(date);
    const t = app.weather?.shownInstant?.();
    return t == null ? new Date() : new Date(t);
  }

  const snap = { duration: 0, delay: 0 };
  function paint(id, prop, value) {
    map.setPaintProperty(id, `${prop}-transition`, snap);
    map.setPaintProperty(id, prop, value);
  }

  // `date` forces that instant (the proof calls this). Omit it and the timeline, or the clock, decides.
  // The 30s pass skips a repeat so the shade does not restart its fade.
  function apply(date) {
    remember();
    const night = isNight(instant(date));
    if (date == null && night === mode) return night;
    mode = night;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (map.getLayer("night-shade")) {
      map.setPaintProperty("night-shade", "fill-opacity-transition", { duration: reduce ? 0 : 400, delay: 0 });
      map.setPaintProperty("night-shade", "fill-opacity", night ? 0.5 : 0);
    }
    if (buildingSeen && map.getLayer("building-3d")) paint("building-3d", "fill-extrusion-color", night ? WALL : buildingDay);
    for (const id of HALO) {
      if (!map.getLayer(id) || !Object.hasOwn(haloDay, id)) continue;
      paint(id, "icon-halo-color", night ? GLOW : haloDay[id].color);
      paint(id, "icon-halo-width", night ? GLOW_WIDTH : haloDay[id].width);
    }
    for (const id of STROKE) {
      if (!map.getLayer(id) || !Object.hasOwn(strokeDay, id)) continue;
      paint(id, "circle-stroke-color", night ? GLOW : strokeDay[id]);
    }
    return night;
  }

  apply();
  setInterval(() => apply(), 30000);
  return { apply };
}
