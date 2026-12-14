// Free taxis: data.gov.sg (Singapore Open Data Licence), updated about every minute. One dot per taxi. Dots are not
// clickable, so a click lands on the bus, stop or camera underneath. A failed refresh keeps the last positions.
import { taxiPositions } from "./geo.js";

const FEED = "https://api.data.gov.sg/v1/transport/taxi-availability";
const fc = (features) => ({ type: "FeatureCollection", features });

export function initTaxis(map, app) {
  map.addSource("taxis", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  map.addLayer({
    id: "taxi-dot",
    type: "circle",
    source: "taxis",
    paint: {
      "circle-color": "#c4a035",
      "circle-radius": z(1.2, 2.5),
      "circle-stroke-color": "#fff",
      "circle-stroke-width": z(0.6, 1),
    },
  });
  app.groups.taxis = ["taxi-dot"];

  let drawn = null, failed = false;   // drawn stays null until a fetch has been drawn; a later failure leaves it
  async function poll() {
    try {
      const r = await fetch(FEED);
      if (!r.ok) throw new Error(r.status);
      const { points } = taxiPositions(await r.json());
      map.getSource("taxis").setData(fc(points.map((coordinates) => ({ type: "Feature", geometry: { type: "Point", coordinates } }))));
      drawn = points.length;
      failed = false;
    } catch { failed = true; }   // keep the last positions; do not clear the source
  }
  poll();
  setInterval(poll, 60000);
  return {
    count: () => drawn,
    unavailable: () => failed && drawn == null,
  };
}
