// Traffic cameras: LTA's expressway cameras via data.gov.sg (Singapore Open Data Licence), a new photo about every
// minute. A pin per camera; click one for its latest photo, which follows each refresh while the card is open (the
// feed's photo links expire after ~15 min, so the newest link is always the one shown).
import { cameraPoints } from "./geo.js";
import { showCard, updateCard, isOpen, esc } from "./ui.js";

const FEED = "https://api.data.gov.sg/v1/transport/traffic-images";
const fc = (features) => ({ type: "FeatureCollection", features });
const sgt = (t) => new Date(t).toLocaleTimeString("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" });

export function initCameras(map, app) {
  map.addSource("cameras", { type: "geojson", data: fc([]) });
  const z = (a, b) => ["interpolate", ["linear"], ["zoom"], 10, a, 16, b];
  map.addLayer({ id: "camera-pin", type: "circle", source: "cameras", paint: { "circle-color": "#1d1b18", "circle-radius": z(3, 7), "circle-stroke-color": "#fff", "circle-stroke-width": z(1, 2) } });
  app.groups.cameras = ["camera-pin"];

  let cams = new Map(), failed = false, open = null;   // open: { id, card } of the camera whose card is showing
  const card = (c) => {
    const mins = Math.max(0, Math.round((Date.now() - c.t) / 60000)), when = sgt(c.t);
    return `<h2>Traffic camera ${esc(c.id)}</h2>
      <img class="photo" src="${esc(c.image)}" alt="Traffic camera ${esc(c.id)}, ${when}" width="1920" height="1080">
      <p class="sub">Taken ${when} SGT, ${mins ? `${mins} min ago` : "just now"}</p>
      ${failed ? `<p class="note">Couldn't update the photo; showing the last one.</p>` : ""}
      <p class="note">Traffic cameras: LTA via data.gov.sg (Singapore Open Data Licence)</p>`;
  };
  async function poll() {
    try {
      const r = await fetch(FEED);
      if (!r.ok) throw new Error(r.status);
      const list = cameraPoints(await r.json());
      cams = new Map(list.map((c) => [c.id, c])); failed = false;
      map.getSource("cameras").setData(fc(list.map((c) => ({ type: "Feature", properties: { id: c.id }, geometry: { type: "Point", coordinates: [c.lon, c.lat] } }))));
    } catch { failed = true; }   // keep the last pins
    if (open && isOpen(open.card) && cams.has(open.id)) updateCard(open.card, card(cams.get(open.id)));
  }
  poll(); setInterval(poll, 60000);

  app.onClick("camera-pin", (f) => {
    const c = cams.get(f.properties.id);
    if (!c) return;
    open = { id: c.id, card: showCard(card(c), () => { open = null; }) };
    map.easeTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 14) });
  });
  return { count: () => cams.size };
}
