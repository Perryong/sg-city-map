import { erpClock, erpToday } from "./erp-schedule.js";
import { esc, showCard, updateCard } from "./ui.js";

const ID = "erp-gantries";
const LAYERS = ["erp-glow", "erp-dot", "erp-price"];
const MIN_ZOOM = 13;
const LICENCE = "https://datamall.lta.gov.sg/content/datamall/en/SingaporeOpenDataLicence.html";
const price = (cents) => `$${(cents / 100).toFixed(2)}`;
const time = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

function card(gantry, today, rates) {
  let details = "<p>Today’s rates are unavailable.</p>";
  if (today) {
    const rows = today.bands.map(([from, to, cents]) =>
      `<tr><td>${time(from)}–${time(to)}</td><td>${price(cents)}</td></tr>`).join("");
    details = `<p><b>${price(today.cents)} now</b></p><h3>Today’s rates · Singapore time</h3><table aria-label="Today’s ERP rates">${rows}</table>`;
  }
  return `<p class="sub">ERP charging location ${esc(gantry.id)} · Passenger cars</p>${details}
    <p class="note"><a href="${esc(rates?.source || "https://onemotoring.lta.gov.sg/content/onemotoring/home/driving/ERP/ERP.html")}">LTA rate table</a>.
    <a href="${LICENCE}">Singapore Open Data Licence</a></p>`;
}

export function initErp(map, app) {
  const collection = (features) => ({ type: "FeatureCollection", features });
  map.addSource(ID, { type: "geojson", data: collection([]) });
  map.addLayer({
    id: "erp-glow", source: ID, type: "circle", minzoom: MIN_ZOOM,
    filter: ["==", ["get", "charging"], true],
    paint: { "circle-color": "#ffad32", "circle-radius": 15, "circle-opacity": 0.45, "circle-blur": 0.76 },
  });
  map.addLayer({
    id: "erp-dot", source: ID, type: "circle", minzoom: MIN_ZOOM,
    paint: {
      "circle-color": ["case", ["boolean", ["get", "charging"], false], "#a44a00", "#53606e"],
      "circle-radius": 5, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: "erp-price", source: ID, type: "symbol", minzoom: MIN_ZOOM,
    layout: {
      "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12,
      "text-anchor": "bottom", "text-offset": [0, -0.55],
      "symbol-sort-key": ["case", ["boolean", ["get", "charging"], false], 0, 1],
    },
    paint: { "text-color": "#3d2c21", "text-halo-color": "#fff", "text-halo-width": 1.6 },
  });

  let gantries = [], rates = null, open = null;
  const show = ({ properties: gantry }) => {
    const html = card(gantry, erpToday(rates, gantry.id, erpClock(new Date())), rates);
    const id = showCard(`<h2>${esc(gantry.name)}</h2><div class="card-details">${html}</div>`, () => { open = null; });
    open = { id, gantry };
  };
  app.onClick("erp-dot", show);
  app.onClick("erp-price", show);

  function render() {
    const clock = erpClock(new Date());
    const features = gantries.map(({ id, name, coordinates }) => {
      const today = erpToday(rates, id, clock);
      return {
        type: "Feature",
        properties: { id, name, charging: today?.cents > 0, label: today ? `ERP ${price(today.cents)}` : "ERP · —" },
        geometry: { type: "Point", coordinates },
      };
    });
    map.getSource(ID).setData(collection(features));
    if (open) updateCard(open.id, card(open.gantry, erpToday(rates, open.gantry.id, clock), rates));
  }

  function tick() {
    render();
    setTimeout(tick, 60000 - Date.now() % 60000);
  }

  async function pollRates() {
    try {
      const data = await json("/api/erp");
      if (typeof data?.firstDate !== "string" || typeof data.lastDate !== "string" ||
          !data.weekday || !Array.isArray(data.holidays) || !Array.isArray(data.earlyClosures)) return;
      rates = data;
      render();
    } catch { /* keep the last published table until its end date */ }
  }

  json("/data/erp-gantries.json").then((data) => { gantries = data; render(); }).catch(() => {});
  pollRates();
  setInterval(pollRates, 60 * 60 * 1000);
  tick();
  return LAYERS;
}
