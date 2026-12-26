// Weather from NEA (data.gov.sg, Singapore Open Data Licence): the rain radar every 5 min, and wind, temperature and
// humidity from its ~17 weather stations every minute. Each is a layer on the map, switched by the pills on the left;
// the timeline steps back through the last 3 hours. Air is the latest regional PSI and the UV index. The timeline leaves it alone.
import { idw, ramp, airReading, psiBand, rainStreak } from "./geo.js";
import { showCard, updateCard, esc } from "./ui.js";
import { eased, onActivity } from "./pace.js";
import { currentForecast, FLASH_MS, mergeLightning, nearestForecast } from "./weather-observations.js";
import { initFloodAlerts } from "./flood-alerts.js";

const API = "/api/weather?path=";   // a cached proxy of data.gov.sg's real-time API
const STEP = 15 * 60000, STEPS = 12;                       // the timeline: every 15 min back to 3 h ago, then now
const BOX = [103.58, 1.17, 104.1, 1.48];                   // what the colour fields cover: Singapore
const GRID = [208, 124];                                   // field pixels across that box (~250 m each)
const FIELD = [[BOX[0], BOX[3]], [BOX[2], BOX[3]], [BOX[2], BOX[1]], [BOX[0], BOX[1]]];
const RADAR = [[103.342685, 1.97854], [104.602315, 1.97854], [104.602315, 0.719515], [103.342685, 0.719515]];   // NEA's 70 km radar
const BLANK = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).toDataURL();   // one clear pixel: nothing to show

// colour scales (value, colour); the legend draws the same stops
export const SCALE = {
  wind: { unit: "m/s", stops: [[0, "#253494"], [1, "#2c7fb8"], [2, "#1a9e8f"], [3.5, "#4daf4a"], [5, "#b8d335"], [7, "#f0a020"], [10, "#d7301f"], [15, "#a50f4f"]] },
  temp: { unit: "°C", stops: [[24, "#2c7fb8"], [26, "#41b6c4"], [28, "#ffd84a"], [30, "#f68b2c"], [32, "#d7301f"], [34, "#a50f4f"]] },
  hum: { unit: "%", stops: [[50, "#c9a35b"], [65, "#e9df9a"], [80, "#7fcdbb"], [90, "#2c7fb8"], [100, "#253494"]] },
};
const AIR_COLOR = {
  Good: "#1a9b4b", Moderate: "#e8a317", Unhealthy: "#f68b2c", "Very unhealthy": "#d42e12", Hazardous: "#a50f4f",
};
const RAIN = ["#00c8e0", "#00e070", "#30c020", "#e8e800", "#ff9a00", "#ff2a00", "#c00060"];   // the radar's light → heavy
const LIGHTNING_LABEL = "NEA lightning observations";
const LIGHTNING_TIMING = "Updated every 2 min, typically delayed by a few minutes.";
const LIGHTNING_POLL_MS = 25_000;
const FORECAST_REFRESH_MS = 5 * 60_000;
const hex = (rgb) => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");
const sgtTime = (t) => new Date(t).toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" });
const sgtISO = (t) => new Date(t + 8 * 3.6e6).toISOString().slice(0, 19);   // the API's ?date= is Singapore time

// data.gov.sg lets an anonymous visitor make about 4 requests at once, then one every ~2.5 s (more get 429, which the
// browser reports as a CORS error). Every weather request waits its turn here. A request whose moment is no longer
// wanted by the time its turn comes is dropped.
// A refused request (the limit is shared with anything else from the same address) waits 3 s and tries again, twice.
let tokens = 3, refilled = Date.now();
let turn = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function readWeather(path, options) {
  const r = await fetch(API + encodeURIComponent(path), options);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return (await r.json()).data;
}
function get(path, wanted = () => true) {
  const go = turn.then(async () => {
    for (let attempt = 0; ; attempt++) {
      tokens = Math.min(3, tokens + (Date.now() - refilled) / 2500); refilled = Date.now();
      if (tokens < 1) { await sleep((1 - tokens) * 2500); tokens = 1; refilled = Date.now(); }
      if (!wanted()) throw new Error("no longer wanted");
      tokens -= 1;
      try {
        return await readWeather(path);
      } catch (e) {
        if (attempt === 2) throw e;
        tokens = 0; await sleep(3000);
      }
    }
  });
  turn = go.catch(() => {});
  return go;
}

// each station's readings at moment t (null = the latest), and when they were taken
async function fetchStations(t, wanted) {
  const q = t ? `?date=${sgtISO(t)}` : "";
  const read = (path) => get(path + q, wanted).catch((e) => { if (!wanted()) throw e; return null; });
  const [speed, dir, temp, hum] = await Promise.all(["wind-speed", "wind-direction", "air-temperature", "relative-humidity"].map(read));
  const stations = new Map();
  const add = (d, key, f = (v) => v) => {
    if (!d) return;
    for (const s of d.stations) if (!stations.has(s.id)) stations.set(s.id, { id: s.id, name: s.name, lon: s.location.longitude, lat: s.location.latitude });
    for (const r of d.readings?.[0]?.data || []) { const s = stations.get(r.stationId); if (s && r.value != null) s[key] = f(r.value); }
  };
  add(speed, "wind", (v) => (/knot/i.test(speed.readingUnit) ? v * 0.514444 : v));
  add(dir, "dir"); add(temp, "temp"); add(hum, "hum");
  if (!stations.size) throw new Error("no station readings");
  return { at: Date.parse(temp?.readings?.[0]?.timestamp || speed?.readings?.[0]?.timestamp || "") || t || Date.now(), stations: [...stations.values()] };
}

// the radar pictures since `from` (every 5 min, newest first in the feed), a page of 25 (2 h) per request
async function fetchRadar(from) {
  const frames = [];
  for (let day = Date.now(); frames.length === 0 || frames.at(-1).at > from; day -= 864e5) {
    let token = "";
    do {
      const d = await get(`weather-radar-images/70km?date=${sgtISO(day).slice(0, 10)}${token && `&paginationToken=${encodeURIComponent(token)}`}`);
      for (const r of d.records || []) frames.push({ at: Date.parse(r.timestamp), url: r.image.url });
      token = d.paginationToken;
    } while (token && frames.at(-1)?.at > from);
    if (Date.now() - day > 2 * 864e5) break;   // ponytail: two days back at most; the window is only 3 h
  }
  return frames.sort((a, b) => a.at - b.at);
}

export function initWeather(map, app) {
  const on = { wind: true, rain: true, temp: false, hum: false, air: false };
  const field = () => (on.temp ? "temp" : on.hum ? "hum" : null);   // temperature and humidity take turns: one colour field at a time
  const fc = (features) => ({ type: "FeatureCollection", features });

  // a wind arrow pointing up (the way the wind blows), recoloured per station
  const c = document.createElement("canvas"); c.width = c.height = 40;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.beginPath(); g.moveTo(20, 2); g.lineTo(33, 22); g.lineTo(24, 20); g.lineTo(24, 38); g.lineTo(16, 38); g.lineTo(16, 20); g.lineTo(7, 22); g.closePath(); g.fill();
  map.addImage("wx-arrow", g.getImageData(0, 0, 40, 40), { sdf: true, pixelRatio: 2 });

  // the rain radar and the colour field are pictures laid on the ground, under everything else of ours
  map.addSource("wx-rain", { type: "image", url: BLANK, coordinates: RADAR });
  map.addSource("wx-field", { type: "image", url: BLANK, coordinates: FIELD });
  map.addSource("wx-stations", { type: "geojson", data: fc([]) });
  map.addLayer({ id: "wx-field", type: "raster", source: "wx-field", paint: { "raster-opacity": 0.42, "raster-fade-duration": 0, "raster-resampling": "linear" } });
  map.addLayer({ id: "wx-rain", type: "raster", source: "wx-rain", paint: { "raster-opacity": 0.7, "raster-fade-duration": 0 } });
  const reading = (key, fmt) => ({
    id: `wx-${key}`, type: "symbol", source: "wx-stations", filter: ["has", key],
    // above the station, clear of its wind arrow
    layout: { "text-field": fmt, "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [0, -1.5], "text-allow-overlap": true },
    paint: { "text-color": "#1d1b18", "text-halo-color": ["get", `${key}Col`], "text-halo-width": 3 },
  });
  map.addLayer({ ...reading("temp", ["concat", ["to-string", ["get", "temp"]], "°"]) });
  map.addLayer({ ...reading("hum", ["concat", ["to-string", ["get", "hum"]], "%"]) });
  map.addLayer({
    id: "wx-wind", type: "symbol", source: "wx-stations", filter: ["all", ["has", "wind"], ["has", "dir"]],
    layout: {
      "icon-image": "wx-arrow", "icon-rotate": ["get", "to"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map",
      "icon-size": ["interpolate", ["linear"], ["zoom"], 9, ["interpolate", ["linear"], ["get", "wind"], 0, 0.9, 8, 1.5], 14, ["interpolate", ["linear"], ["get", "wind"], 0, 1.3, 8, 2.1]], "icon-allow-overlap": true, "icon-ignore-placement": true,
      "text-field": ["concat", ["to-string", ["get", "windR"]], " m/s"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.6], "text-allow-overlap": true,
    },
    paint: { "icon-color": ["get", "windCol"], "icon-halo-color": "#fff", "icon-halo-width": 1.5, "text-color": "#1d1b18", "text-halo-color": "#fff", "text-halo-width": 1.4 },
  });
  map.addSource("air", { type: "geojson", data: fc([]) });
  map.addLayer({
    id: "air-label", type: "symbol", source: "air",
    layout: {
      "text-field": ["concat", ["get", "name"], " ", ["to-string", ["get", "psi"]]],
      "text-font": ["Noto Sans Bold"], "text-size": 13, "text-allow-overlap": true,
    },
    paint: { "text-color": ["get", "color"], "text-halo-color": "#fff", "text-halo-width": 2 },
  });
  const LAYERS = { rain: ["wx-rain"], wind: ["wx-wind"], temp: ["wx-temp"], hum: ["wx-hum"], air: ["air-label"] };

  // ---- drawing a moment ----
  let shown = null, shownKey = null;   // the station readings on the map, and which moment they are
  const pictures = { "wx-rain": BLANK, "wx-field": BLANK };   // source -> the url it shows, so an unchanged picture isn't reloaded
  const picture = (id, url, coordinates) => {
    if (id === "wx-rain") watchRain(url);
    if (pictures[id] !== url) { pictures[id] = url; map.getSource(id).updateImage({ url, coordinates }); }
  };
  function drawStations(m, key) {
    shown = m; shownKey = key;
    map.getSource("wx-stations").setData(fc((m?.stations || []).map((s) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [s.lon, s.lat] },
      properties: {
        id: s.id,
        ...(s.wind != null && { wind: s.wind, windR: Math.round(s.wind * 10) / 10, windCol: hex(ramp(SCALE.wind.stops, s.wind)) }),
        ...(s.dir != null && { dir: s.dir, to: (s.dir + 180) % 360 }),   // reported as where it comes from; the arrow shows where it goes
        ...(s.temp != null && { temp: s.temp, tempCol: hex(ramp(SCALE.temp.stops, s.temp)) }),
        ...(s.hum != null && { hum: Math.round(s.hum), humCol: hex(ramp(SCALE.hum.stops, s.hum)) }),
      },
    }))));
    drawField(); windGrid();
  }
  // the colour field between the stations: each pixel blended from the stations by distance, solid within ~3 km of a
  // station and fading out by ~7 km, so it covers where there are readings rather than a box over Johor and the sea
  // ponytail: plain inverse-distance blending, no terrain; enough for ~17 stations over a small island
  const canvas = document.createElement("canvas"); [canvas.width, canvas.height] = GRID;
  function drawField() {
    const key = field();
    if (!key || !shown) return picture("wx-field", BLANK, FIELD);
    const ctx = canvas.getContext("2d"), img = ctx.createImageData(...GRID), [W, H] = GRID;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const lon = BOX[0] + ((x + 0.5) / W) * (BOX[2] - BOX[0]), lat = BOX[3] - ((y + 0.5) / H) * (BOX[3] - BOX[1]);
      const v = idw(shown.stations, key, lon, lat);
      if (v == null) continue;
      let near = Infinity;
      for (const s of shown.stations) if (s[key] != null) near = Math.min(near, Math.hypot(s.lon - lon, s.lat - lat) * 111);   // km
      const [r, g2, b] = ramp(SCALE[key].stops, v), i = (y * W + x) * 4;
      img.data[i] = r; img.data[i + 1] = g2; img.data[i + 2] = b; img.data[i + 3] = 255 * Math.max(0, Math.min(1, (7 - near) / 4));
    }
    ctx.putImageData(img, 0, 0);
    picture("wx-field", canvas.toDataURL(), FIELD);
  }

  // ---- wind as moving streaks (after BTOlab's weather map) ----
  // The wind between stations, blended as east and north parts (so a calm between two opposite winds stays calm), on a
  // coarse grid; ~1,500 particles drift with it across the view, each leaving a short fading trail coloured by speed.
  // They move a steady few pixels a frame for each m/s at any zoom, so the flow reads the same zoomed in or out.
  const UV = [52, 31];   // ~1 km cells over BOX
  let uv = null;
  function windGrid() {
    const st = (shown?.stations || []).filter((x) => x.wind != null && x.dir != null)
      .map((x) => ({ lon: x.lon, lat: x.lat, u: -Math.sin(x.dir * Math.PI / 180) * x.wind, v: -Math.cos(x.dir * Math.PI / 180) * x.wind }));   // dir is where it comes from
    if (!st.length) return (uv = null);
    uv = new Float32Array(UV[0] * UV[1] * 2);
    for (let y = 0; y < UV[1]; y++) for (let x = 0; x < UV[0]; x++) {
      const lon = BOX[0] + ((x + 0.5) / UV[0]) * (BOX[2] - BOX[0]), lat = BOX[3] - ((y + 0.5) / UV[1]) * (BOX[3] - BOX[1]), i = (y * UV[0] + x) * 2;
      uv[i] = idw(st, "u", lon, lat); uv[i + 1] = idw(st, "v", lon, lat);
    }
  }
  const windAt = (lon, lat) => {
    const x = Math.floor(((lon - BOX[0]) / (BOX[2] - BOX[0])) * UV[0]), y = Math.floor(((BOX[3] - lat) / (BOX[3] - BOX[1])) * UV[1]);
    if (!uv || x < 0 || y < 0 || x >= UV[0] || y >= UV[1]) return null;
    const i = (y * UV[0] + x) * 2;
    return [uv[i], uv[i + 1]];
  };
  const flow = Object.assign(document.createElement("canvas"), { className: "wx-flow" });
  const streaks = Object.assign(document.createElement("canvas"), { className: "wx-flow wx-streaks" });
  const lightning = Object.assign(document.createElement("canvas"), { className: "wx-flow", ariaHidden: "true" });
  map.getCanvasContainer().after(flow);
  flow.after(streaks, lightning);
  const fctx = flow.getContext("2d"), sctx = streaks.getContext("2d"), lctx = lightning.getContext("2d"), dpr = devicePixelRatio || 1;
  const fit = () => {
    const c = map.getCanvas(), w = c.clientWidth * dpr, h = c.clientHeight * dpr;
    for (const [cv, ctx] of [[flow, fctx], [streaks, sctx], [lightning, lctx]]) { cv.width = w; cv.height = h; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  };
  fit(); map.on("resize", fit);
  const wipe = () => fctx.clearRect(0, 0, flow.width, flow.height);
  map.on("move", wipe);   // trails drawn for the old view would smear
  const colours = SCALE.wind.stops.map(([v]) => [v, hex(ramp(SCALE.wind.stops, v))]);
  const colourOf = (speed) => colours.reduce((c, [v, col]) => (speed >= v ? col : c), colours[0][1]);
  const parts = Array.from({ length: 1500 }, () => ({ lon: 0, lat: 0, age: 999 }));
  function spawn(p) {
    const b = map.getBounds(), W = Math.max(BOX[0], b.getWest()), E = Math.min(BOX[2], b.getEast()), S = Math.max(BOX[1], b.getSouth()), N = Math.min(BOX[3], b.getNorth());
    if (W >= E || S >= N) return false;
    p.lon = W + Math.random() * (E - W); p.lat = S + Math.random() * (N - S); p.age = Math.random() * 60;
    return true;
  }
  const still = matchMedia("(prefers-reduced-motion: reduce)");   // the arrows alone, for anyone who asked for less motion
  let flowing = false, windLoop = 0;
  function startWind() {
    if (!windLoop) windLoop = requestAnimationFrame(windFrame);
  }
  function windFrame() {
    windLoop = requestAnimationFrame(windFrame);
    if (!on.wind || !uv || still.matches || document.hidden || eased()) {
      if (flowing) { wipe(); flowing = false; }
      // Hidden and reduced motion keep this loop and draw nothing. Idle, data saver, and a low battery stop it until activity resumes.
      if (eased() && !document.hidden && !still.matches) { cancelAnimationFrame(windLoop); windLoop = 0; }
      return;
    }
    flowing = true;
    // fade what is there a little, then draw each particle's next step on top
    fctx.globalCompositeOperation = "destination-in"; fctx.fillStyle = "rgba(0,0,0,0.96)"; fctx.fillRect(0, 0, flow.width, flow.height);
    fctx.globalCompositeOperation = "source-over"; fctx.lineWidth = 1.2; fctx.lineCap = "round";
    for (const p of parts) {
      const w = p.age < 120 && windAt(p.lon, p.lat);
      if (!w) { spawn(p); continue; }
      const speed = Math.hypot(w[0], w[1]);
      if (speed < 0.05) { p.age += 4; continue; }
      const a = map.project([p.lon, p.lat]), k = Math.cos(p.lat * Math.PI / 180);
      const b = map.project([p.lon + (w[0] / speed) * 1e-4 / k, p.lat + (w[1] / speed) * 1e-4]);
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, step = 0.4 + speed * 0.5;   // px a frame
      const nx = a.x + (dx / len) * step, ny = a.y + (dy / len) * step, to = map.unproject([nx, ny]);
      fctx.strokeStyle = colourOf(speed);
      fctx.beginPath(); fctx.moveTo(a.x, a.y); fctx.lineTo(nx, ny); fctx.stroke();
      p.lon = to.lng; p.lat = to.lat; p.age++;
    }
  }
  startWind();

  // ---- rain streaks, on their own canvas (the wind canvas stays wind) ----
  // The radar picture for this timeline moment. A dry pixel draws nothing. Heavier rain is longer, more opaque,
  // and appears more often. Each streak leans with the wind already estimated at that point.
  // The loop runs only while Rain radar is on, the tab is visible, reduced motion is off, and eased() is false.
  let rainUrl = null, rainGen = 0, rainImg = null, rainFrame = 0;
  const drops = Array.from({ length: 900 }, () => ({ lon: 0, lat: 0, life: 0 }));
  // NEA's radar is a transparent PNG. Colour runs cyan (light) through green, yellow and red to magenta (heavy).
  function rainIntensity(r, g, b, a) {
    if (a < 128) return 0;
    if (r > 120 && g < 80 && b > 40) return Math.min(1, 0.9 + b / 850);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d) return 0;
    const hue = (max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const h = ((hue * 60) % 360 + 360) % 360;
    if (h >= 160) return Math.max(0, (190 - Math.min(h, 190)) / 80);
    if (h >= 70) return 0.25 + ((160 - h) / 90) * 0.25;
    if (h >= 40) return 0.5 + ((70 - h) / 30) * 0.2;
    if (h >= 8) return 0.7 + ((40 - h) / 32) * 0.15;
    return 0.88;
  }
  function intensityAt(lon, lat) {
    const img = rainImg;
    if (!img) return 0;
    const west = RADAR[0][0], east = RADAR[1][0], north = RADAR[0][1], south = RADAR[2][1];
    const x = ((lon - west) / (east - west)) * img.w, y = ((north - lat) / (north - south)) * img.h;
    if (x < 0 || y < 0 || x >= img.w || y >= img.h) return 0;
    const i = (Math.floor(y) * img.w + Math.floor(x)) * 4;
    return rainIntensity(img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]);
  }
  // rainStreak treats +x as east on a north-up screen. Measure the wind the way the wind streaks do, and pass that
  // screen direction as east and north, so the map's bearing slants the streak. The fall stays down the screen.
  function screenWind(lon, lat) {
    const w = windAt(lon, lat);
    if (!w) return null;
    const speed = Math.hypot(w[0], w[1]);
    if (speed < 1e-6) return [0, 0];
    const k = Math.cos(lat * Math.PI / 180);
    const a = map.project([lon, lat]);
    const b = map.project([lon + (w[0] / speed) * 1e-4 / k, lat + (w[1] / speed) * 1e-4]);
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    return [(dx / len) * speed, -(dy / len) * speed];
  }
  function watchRain(url) {
    if (url === rainUrl) return;
    rainUrl = url; rainImg = null;
    for (const p of drops) p.life = 0;
    stopRain();
    const gen = ++rainGen;
    if (!url || url === BLANK) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (gen !== rainGen) return;
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      try {
        const px = g.getImageData(0, 0, c.width, c.height);
        rainImg = { data: px.data, w: px.width, h: px.height };
      } catch { return; }
      armMotion();
      startRain();
    };
    img.src = url;
  }
  function raining() { return on.rain && rainImg && !still.matches && !document.hidden && !eased(); }
  function stopRain() {
    cancelAnimationFrame(rainFrame); rainFrame = 0;
    sctx.globalAlpha = 1;
    sctx.clearRect(0, 0, streaks.width, streaks.height);
  }
  function placeDrop(p, viewW, viewH) {
    const ll = map.unproject([Math.random() * viewW, Math.random() * viewH]);
    const intensity = intensityAt(ll.lng, ll.lat);
    if (!rainStreak(intensity, null) || Math.random() > intensity) return false;
    p.lon = ll.lng; p.lat = ll.lat; p.life = 18 + Math.random() * 22;
    return true;
  }
  function drawRain() {
    const viewW = streaks.width / dpr, viewH = streaks.height / dpr;
    sctx.globalAlpha = 1;
    sctx.clearRect(0, 0, streaks.width, streaks.height);
    sctx.lineWidth = 2; sctx.lineCap = "round"; sctx.strokeStyle = "#3d7ea6";
    let born = 0;
    for (const p of drops) {
      if (p.life <= 0) {
        if (born >= 80 || viewW < 2 || viewH < 2) continue;
        if (!placeDrop(p, viewW, viewH)) continue;
        born++;
      }
      const intensity = intensityAt(p.lon, p.lat);
      const streak = rainStreak(intensity, screenWind(p.lon, p.lat));
      if (!streak) { p.life = 0; continue; }
      const a = map.project([p.lon, p.lat]);
      if (!Number.isFinite(a.x) || a.x < -40 || a.y < -40 || a.x > viewW + 40 || a.y > viewH + 40) { p.life = 0; continue; }
      sctx.globalAlpha = streak.alpha;
      sctx.beginPath(); sctx.moveTo(a.x, a.y); sctx.lineTo(a.x + streak.dx, a.y + streak.dy); sctx.stroke();
      const to = map.unproject([a.x + streak.dx * 0.38, a.y + streak.dy * 0.38]);
      p.lon = to.lng; p.lat = to.lat; p.life--;
    }
    sctx.globalAlpha = 1;
  }
  function rainTick() {
    if (!raining()) return stopRain();
    drawRain();
    rainFrame = requestAnimationFrame(rainTick);
  }
  function startRain() {
    if (rainFrame || !raining()) return;
    rainFrame = requestAnimationFrame(rainTick);
  }
  // A media-query list created while the map is still loading stops receiving changes afterwards.
  // Arm a new one once the radar picture is in, and again after each change.
  let motionGen = 0;
  function armMotion() {
    const gen = ++motionGen;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener("change", () => {
      if (gen !== motionGen) return;
      if (mq.matches || document.hidden) stopRain();
      else startRain();
      renderLightning();
      armMotion();
    }, { once: true });
  }
  armMotion();
  document.addEventListener("visibilitychange", () => (document.hidden ? stopRain() : startRain()));
  onActivity(startWind);
  onActivity(startRain);

  // ---- the pills, legends and timeline ----
  const pills = [...document.querySelectorAll("#wx [data-wx]")], legend = document.getElementById("wx-legend");
  const rainPill = pills.find((p) => p.dataset.wx === "rain");
  rainPill.textContent = "Rain & lightning";
  rainPill.title = `${LIGHTNING_LABEL} in the live view. ${LIGHTNING_TIMING}`;
  const timeline = document.getElementById("timeline"), slider = document.getElementById("wx-time"), when = document.getElementById("wx-when"), play = document.getElementById("wx-play");
  const scaleHTML = (title, colours, lo, hi) => `<div class="scale"><b>${title}</b><span class="ramp" style="background:linear-gradient(to right,${colours.join(",")})"></span><span class="ends"><span>${lo}</span><span>${hi}</span></span></div>`;
  let airUv = null, airTimer = null, airGen = 0;
  const regionTitle = (name) => name.charAt(0).toUpperCase() + name.slice(1);
  const floods = initFloodAlerts(map, app, paintLegend);
  function airFeatures(regions) {
    return fc(regions.map((r) => {
      const properties = { name: regionTitle(r.name), psi: r.psi, color: AIR_COLOR[psiBand(r.psi)] };
      if (r.pm25 != null) properties.pm25 = r.pm25;
      return { type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties };
    }));
  }
  function paintLegend() {
    const s = (k, t) => scaleHTML(t, SCALE[k].stops.map(([, c]) => c), `${SCALE[k].stops[0][0]}`, `${SCALE[k].stops.at(-1)[0]} ${SCALE[k].unit}`);
    const uv = on.air && airUv != null ? `<div>UV ${airUv}</div>` : "";
    const strikes = on.rain && at === STEPS ? `<div><span aria-hidden="true" style="color:#a86400">●</span> <b>${LIGHTNING_LABEL}</b><br>${LIGHTNING_TIMING}</div>` : "";
    const flood = on.rain && at === STEPS && floods.status();
    legend.innerHTML = (on.rain ? scaleHTML("Rain", RAIN, "light", "heavy") : "") + strikes + (flood ? `<div>${flood}</div>` : "") + (on.wind ? s("wind", "Wind") : "") + (on.temp ? s("temp", "Temperature") : "") + (on.hum ? s("hum", "Humidity") : "") + uv;
    legend.hidden = !legend.innerHTML;
  }
  function applyPills() {
    for (const p of pills) p.setAttribute("aria-pressed", on[p.dataset.wx]);
    for (const [k, ids] of Object.entries(LAYERS)) for (const id of ids) map.setLayoutProperty(id, "visibility", on[k] ? "visible" : "none");
    map.setLayoutProperty("wx-field", "visibility", field() ? "visible" : "none");
    paintLegend();
    timeline.hidden = !(on.wind || on.rain || on.temp || on.hum);
    app.night?.apply();
    drawField();
    if (on.rain) startRain(); else stopRain();
    syncLightning();
  }
  async function refreshAir() {
    const gen = ++airGen;
    const wanted = () => on.air && gen === airGen;
    try {
      const [psi, pm25, uv] = await Promise.all([get("psi", wanted), get("pm25", wanted), get("uv", wanted)]);
      if (!wanted()) return;
      const reading = airReading(psi, pm25, uv);
      airUv = reading.uv;
      map.getSource("air").setData(airFeatures(reading.regions));
      paintLegend();
    } catch { /* a failed refresh keeps the last labels */ }
  }
  function syncAir() {
    if (airTimer) clearInterval(airTimer);
    airTimer = null;
    if (!on.air) { airGen += 1; return; }
    refreshAir();
    airTimer = setInterval(refreshAir, 5 * 60000);
  }
  for (const p of pills) p.addEventListener("click", () => {
    const k = p.dataset.wx;
    on[k] = !on[k];
    if (on[k] && k === "temp") on.hum = false;
    if (on[k] && k === "hum") on.temp = false;
    applyPills();
    if (k === "air") syncAir();
  });

  // moments: 0 = 3 h ago … STEPS = now. The radar frames for the whole window come in a few requests; station
  // readings come per moment, so a past moment's are fetched when it is first shown and kept.
  let radar = null, radarAt = 0;
  const frames = () => {
    if (!radar || Date.now() - radarAt > 5 * 60000) {
      radarAt = Date.now();
      radar = fetchRadar(Date.now() - (STEPS + 1) * STEP).catch((e) => { radar = null; throw e; });
    }
    return radar;
  };
  const pending = new Map(), done = new Map();   // moment ("now" or its time) -> readings on their way / in hand
  const momentAt = (i) => (i === STEPS ? null : Math.floor(Date.now() / STEP) * STEP - (STEPS - i) * STEP);
  let at = STEPS;

  const glow = Object.assign(document.createElement("canvas"), { width: 32, height: 32 });
  const glowCtx = glow.getContext("2d");
  const halo = glowCtx.createRadialGradient(16, 16, 0, 16, 16, 16);
  halo.addColorStop(0, "#fffdeb");
  halo.addColorStop(0.19, "#fff4a4");
  halo.addColorStop(0.32, "#ffb200");
  halo.addColorStop(1, "rgba(255, 178, 0, 0)");
  glowCtx.fillStyle = halo;
  glowCtx.fillRect(0, 0, 32, 32);
  let observations = new Map(), lightningPoll = null, lightningLoading = false;
  let lightningFrame = 0, lightningExpiry = null;
  function renderLightning() {
    cancelAnimationFrame(lightningFrame);
    clearTimeout(lightningExpiry);
    const now = Date.now();
    const flashes = lightningPoll === null ? [] : [...observations.values()].filter((s) => now - s.receivedAt < FLASH_MS);
    function draw() {
      lightningFrame = 0;
      lightningExpiry = null;
      const now = Date.now();
      let nextExpiry = Infinity;
      lctx.clearRect(0, 0, lightning.width, lightning.height);
      for (const strike of flashes) {
        const expires = strike.receivedAt + FLASH_MS;
        if (expires <= now) continue;
        nextExpiry = Math.min(nextExpiry, expires);
        const p = map.project(strike.point);
        lctx.globalAlpha = still.matches ? 1 : (expires - now) / FLASH_MS;
        lctx.drawImage(glow, p.x - 16, p.y - 16);
      }
      lctx.globalAlpha = 1;
      if (nextExpiry === Infinity) return;
      if (still.matches) lightningExpiry = setTimeout(draw, nextExpiry - now);
      else lightningFrame = requestAnimationFrame(draw);
    }
    draw();
  }
  async function refreshLightning() {
    if (lightningLoading) return;
    lightningLoading = true;
    try {
      const data = await readWeather("weather?api=lightning", { signal: AbortSignal.timeout(10_000) });
      if (lightningPoll === null) return;
      observations = mergeLightning(observations, data, Date.now());
      renderLightning();
    } catch {
      return;
    } finally {
      lightningLoading = false;
    }
  }
  function syncLightning() {
    const enabled = on.rain && at === STEPS && !document.hidden;
    floods.sync(enabled);
    if (enabled === (lightningPoll !== null)) return;
    if (enabled) {
      lightningPoll = setInterval(refreshLightning, LIGHTNING_POLL_MS);
      refreshLightning();
    } else {
      clearInterval(lightningPoll);
      lightningPoll = null;
    }
    renderLightning();
  }
  document.addEventListener("visibilitychange", syncLightning);
  const repositionLightning = () => { if (lightningExpiry !== null) renderLightning(); };
  map.on("move", repositionLightning);
  map.on("resize", repositionLightning);

  function show(i) {
    const liveChanged = (at === STEPS) !== (i === STEPS);
    at = i; slider.value = i;
    if (liveChanged) { syncLightning(); paintLegend(); }
    app.night?.apply();
    const t = momentAt(i), key = t ?? "now", still = () => at === i, label = t ? sgtTime(t) : "Now";
    when.textContent = label;
    // rain: the radar picture at (or just before) that moment
    const rain = frames().then((fs) => {
      if (!still()) return;
      const target = t ?? Date.now(), f = fs.filter((x) => x.at <= target + 60000).at(-1);
      picture("wx-rain", f && target - f.at < 20 * 60000 ? f.url : BLANK, RADAR);
    }).catch(() => {});
    // station readings: the ones in hand straight away (now's are fetched fresh each time too); else clear the
    // other moment's while these load
    if (done.has(key)) { drawStations(done.get(key), key); if (!t) when.textContent = `Now · ${sgtTime(done.get(key).at)}`; }
    if (!t || !done.has(key)) {
      if (shownKey !== key) { drawStations(null, null); when.textContent = `${label} · readings loading…`; }
      if (!pending.has(key)) pending.set(key, fetchStations(t, () => at === i).finally(() => pending.delete(key)));
      pending.get(key).then((m) => {
        done.set(key, m);
        if (still()) { drawStations(m, key); when.textContent = t ? label : `Now · ${sgtTime(m.at)}`; }
      }).catch(() => { if (still() && shownKey !== key) when.textContent = `${label} · readings unavailable`; });
    }
    return rain;
  }
  slider.max = STEPS;
  slider.addEventListener("input", () => { stop(); show(+slider.value); });
  let playing = 0;
  const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5z" fill="currentColor"/></svg>';
  const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z" fill="currentColor"/></svg>';
  const stop = () => { playing = 0; play.innerHTML = PLAY; play.setAttribute("aria-label", "Play"); };
  play.addEventListener("click", async () => {
    if (playing) return stop();
    const run = (playing = Date.now());
    play.innerHTML = PAUSE; play.setAttribute("aria-label", "Pause");
    // the rain animates at once; station readings fill in as NEA's request limit lets them
    for (let i = at === STEPS ? 0 : at; i <= STEPS && playing === run; i++) {
      await show(i);
      await new Promise((r) => setTimeout(r, 900));
    }
    if (playing === run) stop();
  });
  let forecastIssue = null, forecastRequestedAt = -Infinity, stationCard = null;
  async function refreshForecast() {
    if (document.hidden || Date.now() - forecastRequestedAt < FORECAST_REFRESH_MS) return;
    forecastRequestedAt = Date.now();
    try {
      const issue = currentForecast(await get("two-hr-forecast"), Date.now());
      if (issue) forecastIssue = issue;
    } catch {
      forecastRequestedAt = Date.now() - FORECAST_REFRESH_MS + 60_000;
    }
    updateStationForecast();
  }
  function updateStationForecast() {
    if (stationCard) updateCard(stationCard.id, stationHTML(stationCard));
  }
  setInterval(() => {
    if (at === STEPS && !playing) show(STEPS);
    if (stationCard && forecastIssue?.until <= Date.now()) {
      forecastIssue = null;
      updateStationForecast();
    }
    refreshForecast();
  }, 60_000);
  document.addEventListener("visibilitychange", refreshForecast);

  function showStation(f) {
    const s = shown?.stations.find((x) => x.id === f.properties.id); if (!s) return;
    const snapshot = { s, time: shown.at, historical: shownKey !== "now" };
    const id = showCard(`<h2>${esc(s.name)}</h2><div class="card-details">${stationHTML(snapshot)}</div>`, () => { stationCard = null; });
    stationCard = { ...snapshot, id };
    refreshForecast();
  }
  function stationHTML({ s, time, historical }) {
    const row = (label, v) => (v == null ? "" : `<tr><td>${label}</td><td><b>${v}</b></td></tr>`);
    const compass = (d) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(d / 45) % 8];
    const forecast = nearestForecast(forecastIssue, [s.lon, s.lat], Date.now());
    const outlook = forecast ? `<p class="sub">NEA 2-hour forecast · ${esc(forecast.name)} · Valid ${sgtTime(forecast.from)} to ${sgtTime(forecast.until)} SGT</p><p><b>${esc(forecast.text)}</b></p>` : "";
    return `<p class="sub">NEA weather station ${esc(s.id)} · ${historical ? "Historical readings" : "Readings"} at ${sgtTime(time)} SGT</p><table>
      ${row("Wind", s.wind != null ? `${s.wind.toFixed(1)} m/s${s.dir != null ? ` from the ${compass(s.dir)} (${s.dir}°)` : ""}` : null)}
      ${row("Temperature", s.temp != null ? `${s.temp} °C` : null)}${row("Humidity", s.hum != null ? `${Math.round(s.hum)}%` : null)}</table>
      ${outlook}<p class="note">Readings from NEA via data.gov.sg. The colour fields between stations are estimates, blended from the nearest stations.</p>`;
  }
  applyPills();
  show(STEPS);
  refreshForecast();
  function showAir(f) {
    const p = f.properties;
    const row = (label, v) => (v == null || v === "" ? "" : `<tr><td>${label}</td><td><b>${esc(String(v))}</b></td></tr>`);
    showCard(`<h2>${esc(p.name)}</h2><table>
      ${row("PSI", p.psi)}${row("Band", psiBand(Number(p.psi)))}${row("One-hour PM2.5", p.pm25 == null ? null : p.pm25)}</table>
      <p class="note">Readings from NEA via data.gov.sg.</p>`);
  }
  app.onClick("air-label", showAir);
  // once everything else is on the map: the station readings go on top, and their clicks come after vehicles'
  return {
    // Milliseconds of the past moment on the timeline, or null when it is on now or hidden. Night reads this.
    shownInstant() {
      if (timeline.hidden) return null;
      return momentAt(at);
    },
    raise() {
      for (const id of ["wx-temp", "wx-hum", "wx-wind", "air-label"]) map.moveLayer(id);
      floods.raise();
      for (const id of ["wx-wind", "wx-temp", "wx-hum"]) app.onClick(id, showStation);
    },
    // The pills were set from a link. Read them, then run the same apply the clicks use.
    applyPressed() {
      for (const p of pills) on[p.dataset.wx] = p.getAttribute("aria-pressed") === "true";
      applyPills();
      syncAir();
    },
  };
}
