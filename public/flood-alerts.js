import { esc, hideCard, isOpen, showCard } from "./ui.js";

const ID = "flood-alerts";
const POLL = 180_000;
const clock = new Intl.DateTimeFormat("en-SG", { timeZone: "Asia/Singapore", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const collection = (features) => ({ type: "FeatureCollection", features });

export function initFloodAlerts(map, app, changed) {
  map.addSource(ID, { type: "geojson", data: collection([]) });
  map.addLayer({
    id: ID, source: ID, type: "circle",
    paint: { "circle-color": "#6d28a6", "circle-radius": 7, "circle-stroke-width": 2, "circle-stroke-color": "#fff" },
  });
  map.addLayer({
    id: "flood-label", source: ID, type: "symbol",
    layout: { "text-field": "PUB flood alert", "text-font": ["Noto Sans Bold"], "text-size": 12, "text-anchor": "bottom", "text-offset": [0, -0.7] },
    paint: { "text-color": "#50198a", "text-halo-color": "#fff", "text-halo-width": 1.8 },
  });

  let features = [], poll, request, expiry, status = "", open;
  function select({ properties: p }) {
    if (!(p.expires > Date.now()) || !features.some((f) => f.properties.area === p.area && f.properties.issued === p.issued)) return;
    const id = showCard(`<h2>PUB flood alert</h2><h3>${esc(p.area)}</h3>
      <p>${esc(p.description)}</p><p>${esc(p.instruction)}</p>
      <p class="note">Issued ${clock.format(p.issued)} SGT · PUB via LTA DataMall</p>`, () => { open = null; });
    open = { id, area: p.area, issued: p.issued };
  }
  app.onClick(ID, select, { group: "Flood alerts", key: (p) => p.area, label: (p) => p.area });
  app.onClick("flood-label", select);

  function render(next, unavailable = false) {
    clearTimeout(expiry);
    const now = Date.now();
    features = next.filter((f) => f.properties.expires > now);
    map.getSource(ID).setData(collection(features));
    if (open && isOpen(open.id) && !features.some(({ properties: p }) => p.area === open.area && p.issued === open.issued)) hideCard();
    if (features.length) {
      const nextExpiry = Math.min(...features.map((f) => f.properties.expires));
      expiry = setTimeout(() => render(features), nextExpiry - now);
    }
    status = unavailable ? "PUB flood alerts unavailable" : features.length ? "● PUB flood alerts" : "";
    changed();
  }
  async function refresh() {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    try {
      const res = await fetch("/api/weather?path=pub-flood-alerts", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
      if (!res.ok) throw new Error("Flood alerts unavailable");
      const data = await res.json();
      if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Invalid flood alerts");
      if (request === controller) render(data.features);
    } catch {
      if (request === controller) render([], true);
    } finally {
      if (request === controller) request = null;
    }
  }
  return {
    status: () => status,
    raise: () => { map.moveLayer(ID); map.moveLayer("flood-label"); },
    sync(enabled) {
      if (enabled && !poll) {
        poll = setInterval(refresh, POLL);
        refresh();
      } else if (!enabled && poll) {
        clearInterval(poll);
        poll = null;
        request?.abort();
        request = null;
        render([]);
      }
    },
  };
}
