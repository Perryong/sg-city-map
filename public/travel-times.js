import { esc, hideCard, isOpen, showCard, updateCard } from "./ui.js";

const LAYER = "expressway-travel-times";
const MIN_ZOOM = 11;
const INTERVAL = 5 * 60_000;
const SOURCE_NOTE = '<a href="https://datamall.lta.gov.sg/content/datamall/en/dynamic-data.html">LTA DataMall</a>';
const LOCATION_NOTE = '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';

function segments({ segments: rows }) {
  return `<table aria-label="Estimated time per segment">
    <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Time</th></tr></thead>
    <tbody>${rows.map(({ from, to, minutes }) =>
      `<tr><td>${esc(from)}</td><td>${esc(to)}</td><td>${minutes} min</td></tr>`).join("")}</tbody>
  </table>`;
}

export function initTravelTimes(map, app) {
  const button = document.getElementById("travel-times-btn");
  let estimates, pending, positions, timer, generation = 0, enabled = false, opened;
  let stops = new Map();
  const collection = (features) => ({ type: "FeatureCollection", features });
  map.addSource(LAYER, { type: "geojson", data: collection([]) });
  map.addLayer({
    id: LAYER, source: LAYER, type: "symbol", minzoom: MIN_ZOOM,
    layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12,
      "text-max-width": 13, "text-padding": 7, "text-anchor": "center" },
    paint: { "text-color": "#3e2701", "text-halo-color": "#fff7db", "text-halo-width": 2 },
  });
  app.groups.traffic.push(LAYER);

  async function directions() {
    if (estimates && Date.now() - estimates.at < INTERVAL) return estimates.data;
    pending ??= fetch("/api/travel-times", { signal: AbortSignal.timeout(12_000) }).then(async (response) => {
      if (!response.ok) throw new Error("Travel times unavailable");
      const { directions: data } = await response.json();
      if (!Array.isArray(data)) throw new Error("Invalid travel times");
      estimates = { data, at: Date.now() };
      return data;
    }).finally(() => { pending = null; });
    return pending;
  }

  function draw(data, starts) {
    const next = new Map();
    for (const { road, toward, segments: rows } of data) for (const row of rows) {
      const position = starts[road]?.[row.from];
      if (!position) continue;
      const name = position.name ?? row.from;
      const key = `${road}|${name}`;
      if (!next.has(key)) next.set(key, { name, road, position, rows: [] });
      next.get(key).rows.push({ ...row, toward });
    }
    stops = next;
    const features = [...stops].map(([key, stop]) => ({
      type: "Feature", geometry: { type: "Point", coordinates: stop.position.coordinates },
      properties: { key, name: `${stop.road} · ${stop.name}`,
        label: stop.rows.map(({ minutes, to }) => `${minutes} min → ${to}`).join("\n") },
    }));
    map.getSource(LAYER).setData(collection(features));
    if (opened && isOpen(opened.id)) {
      const stop = stops.get(opened.key);
      if (stop) updateCard(opened.id, stopDetails(stop));
      else hideCard();
    }
  }

  function stopDetails(stop) {
    const rows = stop.rows.map(({ toward, to, minutes }) =>
      `<tr><td>${esc(toward)}</td><td>${esc(to)}</td><td>${minutes} min</td></tr>`).join("");
    return `<table aria-label="Estimated time from this junction"><thead><tr><th scope="col">Direction</th>
      <th scope="col">Next point</th><th scope="col">Time</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="note">Estimates from ${SOURCE_NOTE}. Approximate start location from ${LOCATION_NOTE}.</p>`;
  }

  app.onClick(LAYER, ({ properties: { key } }) => {
    const stop = stops.get(key);
    if (!stop) return;
    const id = showCard(`<h2>${esc(stop.road)} · ${esc(stop.name)}</h2>
      <div class="card-details">${stopDetails(stop)}</div>`, () => { opened = null; });
    opened = { id, key };
  }, { group: "Travel times", key: (p) => p.key, label: (p) => p.name });

  async function poll(token) {
    try {
      positions ??= fetch("/data/expressway-starts.json", { signal: AbortSignal.timeout(8000) }).then(async (response) => {
        if (!response.ok) throw new Error("Junction locations unavailable");
        return (await response.json()).starts;
      }).catch((error) => { positions = null; throw error; });
      const [data, starts] = await Promise.all([directions(), positions]);
      if (token === generation) draw(data, starts);
    } catch {
      if (token === generation) draw([], {});
    }
    if (token === generation) timer = setTimeout(() => poll(token), INTERVAL);
  }
  let active = false;
  function syncMap() {
    const next = enabled && !document.hidden && map.getZoom() >= MIN_ZOOM;
    if (next === active) return;
    active = next;
    const token = ++generation;
    clearTimeout(timer);
    if (active) timer = setTimeout(() => poll(token), 2000);
    else draw([], {});
  }
  map.on("moveend", syncMap);
  document.addEventListener("visibilitychange", syncMap);

  button.addEventListener("click", async () => {
    const cardId = showCard(`<h2>Expressway travel times</h2>
      <div class="card-details" aria-live="polite"><p>Loading estimates…</p></div>`);
    try {
      const report = await directions();
      if (!isOpen(cardId)) return;
      if (!report.length) {
        updateCard(cardId, "<p>LTA is currently reporting no estimates.</p>");
        return;
      }
      const choices = report.map(({ road, toward }, index) =>
        `<option value="${index}">${esc(road)} towards ${esc(toward)}</option>`).join("");
      updateCard(cardId, `<label for="travel-direction">Expressway and direction</label>
        <select id="travel-direction">${choices}</select>
        <div id="travel-segments">${segments(report[0])}</div>
        <p class="note">Segment estimates from ${SOURCE_NOTE}. Map labels use approximate start locations from ${LOCATION_NOTE} where a junction could be matched.</p>`);
      const select = document.getElementById("travel-direction");
      select.addEventListener("change", () => {
        document.getElementById("travel-segments").innerHTML = segments(report[select.value]);
      });
    } catch {
      updateCard(cardId, "<p>LTA estimates are unavailable. Reopen this card to try again.</p>");
    }
  });
  return (visible) => {
    button.hidden = !visible;
    enabled = visible;
    syncMap();
  };
}
