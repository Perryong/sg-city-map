import { esc, hideCard, isOpen, showCard, updateCard } from "./ui.js";

const SOURCE = "ev-charging";
const PIN = "ev-pin";
const CLUSTER = "ev-cluster";
const COUNT = "ev-cluster-count";
const POLL_MS = 300_000;
const FRESH_MS = 15 * 60_000;
const TIME = new Intl.DateTimeFormat("en-SG", {
  timeZone: "Asia/Singapore", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});
const licence = '<a href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener">Singapore Open Data Licence</a>';

function stationCard(station, fresh, showName) {
  const operators = station.operators.map(({ name, chargers, available, unknown, plugs }) => {
    const availability = !fresh || unknown === chargers ? "Availability unknown"
      : unknown ? `${available} available · ${unknown} unknown`
        : `${available} available`;
    const plugDetails = plugs.map(({ type, current, kw }) =>
      [type, current, kw == null ? "" : `${kw} kW`].filter(Boolean).join(" "));
    return `<p><b>${esc(name || "Operator unknown")}</b><br>${chargers} ${chargers === 1 ? "charger" : "chargers"} · ${availability}<br>
      <span class="sub">${esc(plugDetails.join(" · ") || "Plug types and power unknown")}</span></p>`;
  }).join("");
  return `${showName ? `<h3>${esc(station.name || "EV charging station")}</h3>` : ""}${station.address ? `<p class="sub">${esc(station.address)}</p>` : ""}${operators}`;
}

export function initEvCharging(map, app) {
  const toggle = document.querySelector('[data-group="ev-charging"]');
  const status = document.getElementById("ev-status");
  const data = (features) => ({ type: "FeatureCollection", features });
  const layout = { visibility: "none" };
  const paint = { "circle-color": "#007974", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 };
  map.addSource(SOURCE, { type: "geojson", data: data([]), cluster: true, clusterRadius: 40, clusterMaxZoom: 15 });
  map.addLayer({
    id: CLUSTER, type: "circle", source: SOURCE, layout, filter: ["has", "point_count"],
    paint: { ...paint, "circle-radius": ["step", ["get", "point_count"], 14, 25, 18, 100, 21] },
  });
  map.addLayer({
    id: COUNT, type: "symbol", source: SOURCE, filter: ["has", "point_count"],
    layout: {
      ...layout, "text-field": ["to-string", ["get", "point_count_abbreviated"]],
      "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true,
    },
    paint: { "text-color": "#fff" },
  });
  map.addLayer({
    id: PIN, type: "circle", source: SOURCE, layout, filter: ["!", ["has", "point_count"]],
    paint: { ...paint, "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 4, 17, 7] },
  });
  app.groups[SOURCE] = [CLUSTER, COUNT, PIN];

  let places = new Map(), updatedAt = null, failed = false, pending = false, lastAttempt = 0;
  let selected, cardId;
  const fresh = () => !failed && Math.abs(Date.now() - updatedAt) <= FRESH_MS;
  function card(location) {
    const many = location.stations.length > 1;
    return `${location.stations.map((s) => stationCard(s, fresh(), many)).join("")}
      <p class="note">LTA DataMall · ${esc(TIME.format(updatedAt))} SGT · ${licence}</p>`;
  }

  app.onClick(PIN, (feature) => {
    const location = places.get(feature.properties.id);
    if (!location) return;
    const title = location.stations.length > 1 ? "EV charging stations" : location.stations[0].name || "EV charging station";
    cardId = showCard(`<h2>${esc(title)}</h2><div class="card-details">${card(location)}</div>`);
    selected = location.id;
  });
  app.onClick(CLUSTER, async (feature) => {
    try {
      const zoom = await map.getSource(SOURCE).getClusterExpansionZoom(feature.properties.cluster_id);
      if (toggle.checked) map.easeTo({ center: feature.geometry.coordinates, zoom });
    } catch { /* the cluster may have changed during a refresh */ }
  });

  function showStatus() {
    status.textContent = !toggle.checked ? ""
      : failed && !places.size ? "EV charging data unavailable"
        : updatedAt == null ? "Loading EV charging…"
          : !places.size ? "No EV charging locations reported"
          : !fresh() ? "EV charging availability unavailable" : "";
    status.hidden = !status.textContent;
  }

  async function refresh() {
    if (!toggle.checked || pending) return;
    pending = true;
    lastAttempt = Date.now();
    try {
      const response = await fetch("/api/ev-charging", { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(String(response.status));
      const result = await response.json();
      const stamp = Date.parse(result.updatedAt);
      if (!Array.isArray(result.locations) || !Number.isFinite(stamp)) throw new Error("Invalid EV data");
      map.getSource(SOURCE).setData(data(result.locations.map(({ id, coordinates }) => ({
        type: "Feature", properties: { id }, geometry: { type: "Point", coordinates },
      }))));
      places = new Map(result.locations.map((p) => [p.id, p]));
      updatedAt = stamp;
      failed = false;
    } catch { failed = true; }
    finally {
      pending = false;
      showStatus();
      if (isOpen(cardId)) {
        const location = places.get(selected);
        if (location) updateCard(cardId, card(location));
        else hideCard();
      }
    }
  }

  setInterval(refresh, POLL_MS);
  return {
    sync() {
      if (!toggle.checked && isOpen(cardId)) hideCard();
      if (toggle.checked && (failed || Date.now() - lastAttempt >= POLL_MS)) refresh();
      showStatus();
    },
  };
}
