// How many lots are free at each carpark, from LTA DataMall via /api/carparks. The feed has no total capacity, so the
// pin colour is the number of free car lots. A failed refresh keeps the last pins.
import { showCard, esc } from "./ui.js";

const empty = () => ({ type: "FeatureCollection", features: [] });
const LOT = { C: "Cars", Y: "Motorcycles", H: "Heavy vehicles" };

function freeCars(lots) {
  let n = null;
  for (const lot of lots) if (lot.type === "C") n = (n ?? 0) + lot.free;
  return n;
}

function collection(list, places) {
  places.clear();
  return {
    type: "FeatureCollection",
    features: list.map((p) => {
      places.set(p.id, p);
      const cars = freeCars(p.lots);
      const properties = { id: p.id, name: p.name, area: p.area };
      if (cars != null) properties.cars = cars;
      return { type: "Feature", properties, geometry: { type: "Point", coordinates: [p.lon, p.lat] } };
    }),
  };
}

function card(p) {
  const rows = p.lots.map((lot) => `<tr><td>${esc(LOT[lot.type] ?? lot.type)}</td><td><b>${Number(lot.free).toLocaleString("en-SG")}</b></td></tr>`).join("");
  const area = p.area?.trim() ? `<p class="sub">${esc(p.area)}</p>` : "";
  return `<h2>${esc(p.name)}</h2>${area}<table>${rows}</table>
    <p class="note">LTA publishes how many lots are free, not how many there are, so the colour is the number of free car lots.</p>
    <p class="note">Carparks: LTA DataMall</p>`;
}

export function initCarparks(map, app) {
  const places = new Map();
  map.addSource("carparks", { type: "geojson", data: empty() });
  map.addLayer({
    id: "carpark-pin",
    type: "circle",
    source: "carparks",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3, 16, 6],
      "circle-color": ["case",
        ["!", ["has", "cars"]], "#6b655c",
        ["==", ["get", "cars"], 0], "#d42e12",
        ["<", ["get", "cars"], 50], "#e8a317",
        "#1a9b4b"],
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1.5,
    },
  });
  app.groups.carparks = ["carpark-pin"];
  app.onClick("carpark-pin", (f) => {
    const p = places.get(String(f.properties.id));
    if (p) showCard(card(p));
  });

  let drawn = null, failed = false; // drawn stays null until a fetch has been drawn; a later failure leaves it
  async function poll() {
    try {
      const r = await fetch("/api/carparks");
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (!Array.isArray(j.carparks)) throw new Error("bad payload");
      map.getSource("carparks").setData(collection(j.carparks, places));
      drawn = j.carparks.length;
      failed = false;
    } catch { failed = true; } // keep the last pins
  }
  poll();
  setInterval(poll, 60000);
  return {
    count: () => drawn,
    unavailable: () => failed && drawn == null,
    open: (id) => { const p = places.get(String(id)); if (p) showCard(card(p)); },
  };
}
