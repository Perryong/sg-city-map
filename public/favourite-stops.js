import { nextArrival, howSoon } from "./near.js";
import { busLoad } from "./bus-load.js";

const STORAGE_KEY = "small-sg:favourite-stops";
const LIMIT = 5;
const REFRESH_MS = 20000;

function savedCodes(stops) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved)) {
      const valid = saved.filter((code) => typeof code === "string" && /^\d{5}$/.test(code) && Object.hasOwn(stops, code));
      return [...new Set(valid)].slice(0, LIMIT);
    }
  } catch {}
  return [];
}

function arrivalText(buses, now) {
  if (!Array.isArray(buses)) return "Arrivals unavailable";
  const next = nextArrival(buses);
  if (!next) return "No buses due";
  return [next.no, howSoon(next.eta, now) || "Time unknown", busLoad(next.load).label].filter(Boolean).join(" · ");
}

export function initFavouriteStops(stops) {
  const strip = document.getElementById("favourite-stops");
  const favourites = new Map();
  let timer, request, saved = true;

  function addStop(code) {
    const { name } = stops[code];
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.stop = code;
    button.title = `${name} (${code})`;
    button.setAttribute("aria-description", `Bus stop ${code}`);

    const label = document.createElement("strong");
    label.textContent = name;
    const detail = document.createElement("span");
    detail.textContent = "Loading arrivals…";
    button.append(label, detail);
    favourites.set(code, { button, detail });
    strip.append(button);
  }

  async function refresh() {
    if (document.hidden || !favourites.size) return;
    const current = new AbortController();
    request = current;
    let arrivals;
    try {
      const res = await fetch("/api/arrivals?stops=" + [...favourites.keys()].join(","), { signal: current.signal });
      if (res.ok) arrivals = (await res.json())?.stops;
    } catch {}
    if (request !== current) return;
    request = null;

    const now = Date.now();
    for (const [code, { detail }] of favourites) detail.textContent = arrivalText(arrivals?.[code], now);
    timer = setTimeout(refresh, REFRESH_MS);
  }

  function restart() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    refresh();
  }

  for (const code of savedCodes(stops)) addStop(code);
  strip.hidden = !favourites.size;
  document.addEventListener("visibilitychange", restart);
  refresh();

  return function bindStar(button, note, code) {
    function syncStar() {
      const on = favourites.has(code);
      button.setAttribute("aria-pressed", String(on));
      button.textContent = on ? "★" : "☆";
      button.disabled = !on && favourites.size >= LIMIT;
      note.textContent = button.disabled ? "Remove a favourite to add this stop."
        : saved ? "" : "Favourites are available for this visit only.";
      note.hidden = !note.textContent;
    }

    syncStar();
    button.addEventListener("click", () => {
      const favourite = favourites.get(code);
      if (favourite) {
        favourite.button.remove();
        favourites.delete(code);
      } else {
        addStop(code);
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...favourites.keys()]));
        saved = true;
      } catch { saved = false; }
      strip.hidden = !favourites.size;
      syncStar();
      restart();
    });
  };
}
