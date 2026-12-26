import { esc, fitPadding, showCard } from "./ui.js";
import { howSoon } from "./near.js";

const SOURCE = "transit-route";
const empty = () => ({ type: "FeatureCollection", features: [] });
const minutes = (seconds) => `${Math.round(seconds / 60)} min`;
const lineCodes = new Map([["NS", "NSL"], ["EW", "EWL"], ["NE", "NEL"], ["CC", "CCL"], ["DT", "DTL"], ["TE", "TEL"],
  ["BP", "BPLRT"], ["SK", "SKLRT"], ["PG", "PGLRT"]]);

export function initTransitRoute(map, { search, locate, railColour }) {
  const button = document.getElementById("transit-route-btn");
  map.addSource(SOURCE, { type: "geojson", data: empty() });
  map.addLayer({
    id: "transit-route-outline", type: "line", source: SOURCE,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#fff", "line-width": 8 },
  });
  for (const walk of [true, false]) {
    map.addLayer({
      id: walk ? "transit-walk" : "transit-ride", type: "line", source: SOURCE,
      filter: ["==", ["get", "walk"], walk],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-width": 5, "line-color": ["get", "colour"], ...(walk ? { "line-dasharray": [1, 1.6] } : {}) },
    });
  }
  const colour = ({ mode, service }) => mode === "walk" ? "#374151" : mode === "bus" ? "#1a9b4b" :
    railColour(lineCodes.get(service) ?? service) ?? "#795aaa";

  function draw(legs) {
    const bounds = new maplibregl.LngLatBounds();
    const features = legs.flatMap((leg) => {
      if (!leg.coordinates) return [];
      for (const point of leg.coordinates) bounds.extend(point);
      return [{
        type: "Feature", properties: { walk: leg.mode === "walk", colour: colour(leg) },
        geometry: { type: "LineString", coordinates: leg.coordinates },
      }];
    });
    map.getSource(SOURCE).setData({ type: "FeatureCollection", features });
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: fitPadding(), maxZoom: 16 });
  }

  function legHtml(leg) {
    const label = leg.mode === "walk" ? "Walk" : leg.mode === "bus" ? `Bus ${leg.service}` : leg.name || `Train ${leg.service}`;
    return `<li><b>${esc(label)}</b> · ${minutes(leg.duration)}<br>${esc(leg.from)} → ${esc(leg.to)}</li>`;
  }

  button.addEventListener("click", () => {
    const lifetime = new AbortController();
    let pending, firstBusTimer;
    showCard(`<h2>Public transport directions</h2>
      <form id="transit-form">
        <label>From <input name="from" type="search" maxlength="80" required></label>
        <button type="button" id="transit-locate">Use my location</button>
        <label>To <input name="to" type="search" maxlength="80" required></label>
        <button type="submit">Find route</button>
        <div id="transit-choices"></div>
      </form>
      <p id="transit-status" class="sub" role="status"></p>
      <div id="transit-result"></div>`, () => {
      lifetime.abort();
      pending?.abort();
      clearInterval(firstBusTimer);
      map.getSource(SOURCE).setData(empty());
    });
    const form = document.getElementById("transit-form");
    const start = form.elements.from;
    const status = document.getElementById("transit-status");
    const result = document.getElementById("transit-result");
    const choices = document.getElementById("transit-choices");
    const selected = new Map();
    const clearResult = () => {
      pending?.abort();
      clearInterval(firstBusTimer);
      result.replaceChildren();
      choices.replaceChildren();
      map.getSource(SOURCE).setData(empty());
    };
    form.addEventListener("input", ({ target }) => {
      if (target.tagName !== "INPUT") return;
      selected.delete(target.name);
      clearResult();
      status.textContent = "";
    });
    document.getElementById("transit-locate").addEventListener("click", async () => {
      clearResult();
      status.textContent = "Finding your location…";
      const request = new AbortController();
      pending = request;
      try {
        const point = await locate();
        if (lifetime.signal.aborted || request.signal.aborted) return;
        selected.set("from", point);
        start.value = "My location";
        status.textContent = "Starting from your location.";
      } catch {
        if (!lifetime.signal.aborted && !request.signal.aborted) status.textContent = "Couldn't get your location. Enter a place in From.";
      }
    });

    function choose(name, options) {
      const which = name === "from" ? "starting point" : "destination";
      status.textContent = `Choose a ${which}.`;
      choices.innerHTML = `<label>Choose a ${which}
        <select id="transit-choice"><option value="">Choose a place</option>${options.map((place, index) =>
          `<option value="${index}">${esc(place.name)}</option>`).join("")}</select></label>`;
      const select = choices.querySelector("select");
      select.addEventListener("change", () => {
        if (select.value === "") return;
        const place = options[select.value];
        selected.set(name, place);
        form.elements[name].value = place.name;
        form.requestSubmit();
        form.querySelector('button[type="submit"]').focus();
      });
      select.focus();
    }

    async function firstBus(leg, signal) {
      const detail = result.querySelector("#transit-bus");
      if (!detail || signal.aborted || document.hidden) return;
      try {
        const response = await fetch(`https://arrivelah2.busrouter.sg/?id=${leg.stop}`, { signal });
        if (!response.ok) throw new Error();
        const { services } = await response.json();
        const next = services.find(({ no }) => no === leg.service)?.next;
        const eta = next?.time ? howSoon(Date.parse(next.time), Date.now()) : "";
        detail.textContent = eta ? `Next bus ${leg.service} at stop ${leg.stop} · ${eta === "Arr" ? "Arriving" : eta}` :
          `No live arrival reported for bus ${leg.service} at stop ${leg.stop}.`;
      } catch {
        if (!signal.aborted) detail.textContent = "Live bus arrivals unavailable.";
      }
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearResult();
      const request = new AbortController(), signal = request.signal;
      pending = request;
      status.textContent = "Finding a route…";
      try {
        for (const name of ["from", "to"]) {
          if (selected.has(name)) continue;
          const options = await search(form.elements[name].value.trim(), signal);
          if (signal.aborted) return;
          if (!options.length) {
            status.textContent = `No place found for ${name === "from" ? "the starting point" : "the destination"}.`;
            return;
          }
          if (options.length > 1) return choose(name, options);
          selected.set(name, options[0]);
        }
        const param = ({ lat, lon }) => `${lat.toFixed(6)},${lon.toFixed(6)}`;
        const query = new URLSearchParams({
          from: param(selected.get("from")), to: param(selected.get("to")),
        });
        const response = await fetch(`/api/route?${query}`, { signal });
        const trip = await response.json();
        if (signal.aborted) return;
        if (!response.ok) { status.textContent = trip.error || "Transit directions are unavailable."; return; }
        draw(trip.legs);
        const bus = trip.legs.find(({ mode }) => mode === "bus");
        const arrival = bus && /^\d{5}$/.test(bus.stop) && bus.service;
        status.textContent = `Estimated journey time ${minutes(trip.duration)}.`;
        result.innerHTML = `<ol>${trip.legs.map(legHtml).join("")}</ol>
          ${arrival ? '<p id="transit-bus">Checking live bus arrivals…</p>' : ""}
          <p class="note">Route from OneMap · Live bus arrivals from LTA DataMall</p>`;
        if (arrival) {
          firstBus(bus, signal);
          firstBusTimer = setInterval(() => firstBus(bus, signal), 20_000);
        }
      } catch {
        if (!signal.aborted) status.textContent = "Transit directions are unavailable. Try again shortly.";
      }
    });
  });
  button.disabled = false;
}
