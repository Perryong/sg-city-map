import { esc, showCard, updateCard, isOpen, hideCard } from "./ui.js";

const SOURCE = "ais-ships";
const layers = ["ship-dot", "ship-course"];
const maxAge = 15 * 60_000;
const clock = new Intl.DateTimeFormat("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" });

export function initShips(map, app) {
  map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#075b75";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(12, 2);
  ctx.lineTo(21, 20);
  ctx.lineTo(12, 16);
  ctx.lineTo(3, 20);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  map.addImage("ais-course", ctx.getImageData(0, 0, 24, 24), { pixelRatio: 2 });
  const hasCourse = ["==", ["typeof", ["get", "course"]], "number"];
  map.addLayer({
    id: layers[0], source: SOURCE, type: "circle", filter: ["!", hasCourse], minzoom: 9,
    paint: { "circle-color": "#075b75", "circle-radius": 4, "circle-stroke-width": 1.5, "circle-stroke-color": "#fff" },
  });
  map.addLayer({
    id: layers[1], source: SOURCE, type: "symbol", filter: hasCourse, minzoom: 9,
    layout: { "icon-image": "ais-course", "icon-rotate": ["number", ["get", "course"], 0], "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "viewport", "icon-size": ["interpolate", ["linear"], ["zoom"], 9, 0.8, 16, 1.5] },
  });
  app.groups.ships = layers;

  let features = [], poll, request, open;
  const status = document.getElementById("ship-status");
  const label = (p) => p.name || `Ship ${p.id}`;
  function details(p) {
    const row = (name, value) => `<tr><th scope="row">${name}</th><td>${esc(value)}</td></tr>`;
    return `<table>${row("Vessel type", p.category || "Unknown")}${row("Speed", Number.isFinite(p.speed) ? `${p.speed.toFixed(1)} kn` : "Unreported")}
      ${row("Reported destination", p.destination || "Unreported")}</table>
      <p class="note">AIS report at ${clock.format(p.at)} SGT · MMSI ${esc(p.id)} · Facha AIS</p>`;
  }
  function select({ properties: p }) {
    const ship = features.find((f) => f.properties.id === p.id && Date.now() - f.properties.at <= maxAge)?.properties;
    if (!ship) return;
    const id = showCard(`<h2>${esc(label(ship))}</h2><div class="card-details">${details(ship)}</div>`, () => { open = null; });
    open = { id, ship: ship.id };
  }
  for (const layer of layers) app.onClick(layer, select, { group: "Ships", key: (p) => p.id, label });

  function render(next) {
    const now = Date.now();
    features = next.filter((f) => now - f.properties.at <= maxAge);
    map.getSource(SOURCE).setData({ type: "FeatureCollection", features });
    if (open && isOpen(open.id)) {
      const ship = features.find((f) => f.properties.id === open.ship);
      if (ship) updateCard(open.id, details(ship.properties));
      else hideCard();
    }
  }
  const enabled = () => app.layerEnabled("ships") && app.replay.at() == null;
  async function refresh() {
    if (request) return;
    const controller = new AbortController();
    request = controller;
    try {
      const response = await fetch("/api/ships", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
      if (!response.ok) throw new Error("AIS unavailable");
      const data = await response.json();
      if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw new Error("Invalid AIS snapshot");
      if (request !== controller) return;
      render(data.features);
      status.textContent = features.length ? `${features.length} recent ships` : "No recent AIS reports";
    } catch {
      if (request !== controller) return;
      render(features);
      status.textContent = features.length ? "AIS update unavailable · last reported positions" : "AIS feed unavailable";
    } finally {
      if (request === controller) request = null;
    }
  }
  const sync = () => {
    const visible = enabled();
    status.hidden = !visible;
    if (visible && !document.hidden && !poll) {
      status.textContent = "Loading ships…";
      poll = setInterval(refresh, 60_000);
      refresh();
    } else if ((!visible || document.hidden) && poll) {
      clearInterval(poll);
      poll = null;
      request?.abort();
      request = null;
    }
    if (!visible) render([]);
  };
  document.addEventListener("visibilitychange", sync);
  return { sync };
}
