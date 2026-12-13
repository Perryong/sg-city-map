// Builds public/data/rail.json (MRT/LRT lines and stations) from OpenStreetMap via Overpass. Run: node tools/build-rail.mjs
// Data © OpenStreetMap contributors, ODbL.
import { writeFile, mkdir } from "node:fs/promises";

// one relation per line direction we draw (the reverse directions share the track)
const LINES = [
  { id: "NSL", name: "North-South Line", colour: "#d42e12", rels: [2312797] },
  { id: "EWL", name: "East-West Line", colour: "#009645", rels: [2312796, 7981690] },
  { id: "NEL", name: "North East Line", colour: "#9900aa", rels: [2293545] },
  { id: "CCL", name: "Circle Line", colour: "#fa9e0d", rels: [7981669, 2076291] },
  { id: "DTL", name: "Downtown Line", colour: "#005ec4", rels: [2313458] },
  { id: "TEL", name: "Thomson-East Coast Line", colour: "#9d5b25", rels: [2383439] },
  { id: "BPLRT", name: "Bukit Panjang LRT", colour: "#748477", rels: [1159434] },
  { id: "SKLRT", name: "Sengkang LRT", colour: "#748477", rels: [2312985, 1146941] },
  { id: "PGLRT", name: "Punggol LRT", colour: "#748477", rels: [1146942, 2312984] },
  { id: "SE", name: "Sentosa Express", colour: "#e3007f", rels: [2353581] },
];
const ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter"];

async function overpass(q) {
  for (let i = 0; i < 6; i++) {
    const ep = ENDPOINTS[i % ENDPOINTS.length];
    try {
      const r = await fetch(ep, { method: "POST", body: new URLSearchParams({ data: q }), headers: { "User-Agent": "sg-city-map-build/0.1" } });
      const t = await r.text();
      if (r.ok && t.startsWith("{")) return JSON.parse(t);
      console.warn(ep, r.status);
    } catch (e) { console.warn(ep, e.message); }
    await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i));
  }
  throw new Error("Overpass unavailable");
}

// chain a relation's way members into one polyline, flipping ways as needed
function stitch(ways) {
  const segs = ways.map((w) => w.geometry.map((p) => [+p.lon.toFixed(6), +p.lat.toFixed(6)]));
  if (!segs.length) return [];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  let line = segs[0];
  if (segs[1] && (same(line[0], segs[1][0]) || same(line[0], segs[1].at(-1)))) line = [...line].reverse();
  for (const s of segs.slice(1)) {
    const end = line.at(-1);
    if (same(end, s[0])) line = line.concat(s.slice(1));
    else if (same(end, s.at(-1))) line = line.concat([...s].reverse().slice(1));
    else line = line.concat(s);   // ponytail: a gap in the relation is bridged straight; fine for drawing and train animation
  }
  return line;
}

const ids = LINES.flatMap((l) => l.rels);
const d = await overpass(`[out:json][timeout:120];relation(id:${ids.join(",")})->.r;.r out geom;node(r.r);out body;nwr["railway"="station"](1.15,103.55,1.48,104.1);out center tags;`);
const rels = new Map(d.elements.filter((e) => e.type === "relation").map((e) => [e.id, e]));
const nodes = new Map(d.elements.filter((e) => e.type === "node").map((e) => [e.id, e]));
// stop positions are snapped to the nearest station node (it carries the station's name and codes)
const stationNodes = d.elements.filter((e) => e.tags?.railway === "station" && e.tags.name).map((e) => ({ ...e, ...(e.center || {}) }));
const metres = (a, b) => Math.hypot((a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180), (a.lat - b.lat) * 110570);
const nearestStation = (n) => stationNodes.reduce((best, s) => (metres(n, s) < metres(n, best) ? s : best), stationNodes[0]);

const lines = [], stations = new Map();
for (const L of LINES) {
  for (const id of L.rels) {
    const r = rels.get(id);
    if (!r) throw new Error("missing relation " + id);
    const ways = r.members.filter((m) => m.type === "way" && !m.role.startsWith("platform") && m.geometry);
    lines.push({ line: L.id, name: r.tags.name, colour: L.colour, coords: stitch(ways) });
    for (const m of r.members.filter((m) => m.type === "node" && m.role.startsWith("stop"))) {
      const n = nodes.get(m.ref);
      if (!n) continue;
      const st = nearestStation(n);
      if (metres(n, st) > 400) { console.warn("no station near stop", n.id, n.tags?.name); continue; }
      const name = st.tags.name.replace(/ (MRT|LRT) Station$/, "");
      const s = stations.get(name) || { name, lon: st.lon, lat: st.lat, lines: [], codes: new Set() };
      if (!s.lines.includes(L.id)) s.lines.push(L.id);
      // only things shaped like a station code (NS24, CE1, STC, PTC): a ref like "Resorts World" is a name, not codes
      for (const c of (st.tags.ref || n.tags?.ref || "").split(/[;/ ]+/)) if (/^[A-Z]{1,3}\d{0,2}[A-Z]?$/.test(c)) s.codes.add(c);
      stations.set(name, s);
    }
  }
}
const out = {
  attribution: "© OpenStreetMap contributors (ODbL)",
  built: new Date().toISOString(),
  lines: LINES.map(({ id, name, colour }) => ({ id, name, colour })),
  paths: lines,
  stations: [...stations.values()].map((s) => ({ ...s, lon: +s.lon.toFixed(6), lat: +s.lat.toFixed(6), codes: [...s.codes] })),
};
await mkdir(new URL("../public/data/", import.meta.url), { recursive: true });
await writeFile(new URL("../public/data/rail.json", import.meta.url), JSON.stringify(out));
console.log(`${out.paths.length} paths, ${out.stations.length} stations`);
