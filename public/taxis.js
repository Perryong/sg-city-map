// Free taxis: data.gov.sg (Singapore Open Data Licence), updated about every minute. Zoomed out, one gold dot per taxi.
// From zoom CAR_ZOOM, a taxi that has moved since the last update is a gold car pointing the way it went (taxiHeadings);
// one that hasn't yet stays a dot. Not clickable, so a click lands on the bus, stop or camera underneath. A failed
// refresh keeps the last positions.
import { taxiPositions, taxiHeadings, screenSprite } from "./geo.js";

const FEED = "https://api.data.gov.sg/v1/transport/taxi-availability";
const CAR_ZOOM = 14;
const fc = (features) => ({ type: "FeatureCollection", features });

// sprites: from loadSprites (sprites.js); without its taxi sheet, taxis are dots at every zoom
export function initTaxis(map, app, sprites) {
  const cars = !!sprites?.taxiSize;
  map.addSource("taxis", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  const dot = (id, extra) => map.addLayer({
    id, type: "circle", source: "taxis", ...extra,
    paint: { "circle-color": "#c4a035", "circle-radius": z(1.2, 2.5), "circle-stroke-color": "#fff", "circle-stroke-width": z(0.6, 1) },
  });
  dot("taxi-dot", cars ? { maxzoom: CAR_ZOOM } : {});
  app.groups.taxis = ["taxi-dot"];
  if (cars) {
    dot("taxi-dot-still", { minzoom: CAR_ZOOM, filter: ["!", ["has", "img"]] });
    map.addLayer({ id: "taxi-car", type: "symbol", source: "taxis", minzoom: CAR_ZOOM, filter: ["has", "img"],
      layout: { "icon-image": ["get", "img"], "icon-size": sprites.taxiSize, "icon-rotate": ["get", "rot"], "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-pitch-alignment": "viewport", "icon-rotation-alignment": "viewport", "symbol-z-order": "viewport-y" } });
    app.groups.taxis.push("taxi-dot-still", "taxi-car");
  }

  let snap = null, drawn = null, failed = false;   // snap = { points, bearings }; drawn stays null until a fetch has been drawn
  // A car's frame depends on how its bearing looks on screen, so it is worked out again when the map moves. Only
  // taxis in view get one; the rest stay dots until they come into view.
  function draw() {
    if (!snap) return;
    const near = cars && map.getZoom() >= CAR_ZOOM, view = near && map.getBounds();
    map.getSource("taxis").setData(fc(snap.points.map((coordinates, i) => {
      const properties = {}, b = snap.bearings[i];
      if (near && b != null && view.contains(coordinates)) {
        const p = map.project(coordinates), m = 8 / 111320, r = (b * Math.PI) / 180;
        const q = map.project([coordinates[0] + (m * Math.sin(r)) / Math.cos((coordinates[1] * Math.PI) / 180), coordinates[1] + m * Math.cos(r)]);
        const { frame, rot } = screenSprite(q.x - p.x, q.y - p.y);
        properties.img = `taxi-${frame}`; properties.rot = rot;
      }
      return { type: "Feature", properties, geometry: { type: "Point", coordinates } };
    })));
  }
  async function poll() {
    try {
      const r = await fetch(FEED);
      if (!r.ok) throw new Error(r.status);
      const { points } = taxiPositions(await r.json());
      snap = { points, bearings: taxiHeadings(snap, points) };
      drawn = points.length;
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
    map.on("zoomend", draw);   // crossing CAR_ZOOM adds or drops the car properties
  }
  return {
    count: () => drawn,
    unavailable: () => failed && drawn == null,
  };
}
