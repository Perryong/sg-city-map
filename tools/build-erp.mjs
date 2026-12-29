// Prints the weekday ERP bands for every mapped charging location, read from LTA's passenger-car rate table (PDF).
// Needs poppler's pdftotext. Run: node tools/build-erp.mjs rates.pdf
// The table names no holidays and no end date, so add those by hand in assets/erp-rates.json.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ids = JSON.parse(readFileSync(new URL("../public/data/erp-gantries.json", import.meta.url))).map((g) => g.id);
const CORDONS = { 3: ["4", "12", "13", "14", "15", "21", "22", "26", "27"] };   // "Refer to 3"; 1 and 2 have no mapped location
const html = execFileSync("pdftotext", ["-bbox", process.argv[2], "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
const bands = {};
let priced = 0, read = 0;

for (const page of html.split("<page ").slice(1)) {
  const words = [...page.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
    .map(([, x0, y0, x1, y1, text]) => ({ x: (+x0 + +x1) / 2, y: (+y0 + +y1) / 2, text }));
  const times = words.filter((w) => /^\d\d:\d\d$/.test(w.text));
  if (!times.length) continue;
  const top = Math.min(...times.map((w) => w.y));
  // the header row nearest the first time slot holds the location numbers: "43,44", or "Refer to 3"
  const heads = words.filter((w) => w.y < top && /^\d+(,\d+)*$/.test(w.text));
  const row = Math.max(...heads.map((w) => w.y));
  const saturday = words.find((w) => w.text === "Saturdays");
  const columns = heads.filter((w) => Math.abs(w.y - row) < 4).sort((a, b) => a.x - b.x)
    .map((w) => ({ x: w.x, refer: words.some((r) => r.text === "to" && Math.abs(r.y - w.y) < 2 && w.x - r.x > 0 && w.x - r.x < 15), text: w.text }));
  const weekdays = saturday ? columns.slice(0, columns.length / 2) : columns;
  for (const cell of words.filter((w) => /^\$\d+\.\d\d$/.test(w.text))) {
    priced++;
    const col = columns.reduce((a, b) => (Math.abs(b.x - cell.x) < Math.abs(a.x - cell.x) ? b : a));
    const slot = times.filter((t) => Math.abs(t.y - cell.y) < 3).sort((a, b) => a.x - b.x).slice(0, 2)
      .map((t) => +t.text.slice(0, 2) * 60 + +t.text.slice(3));
    if (slot.length !== 2 || Math.abs(col.x - cell.x) > 25) throw new Error(`unplaced price ${cell.text} at ${cell.x},${cell.y}`);
    read++;
    if (!weekdays.includes(col)) throw new Error("the table now has Saturday rates; the app assumes free Saturdays");
    const at = col.refer ? CORDONS[col.text] : col.text.split(",");
    if (!at) throw new Error(`prices for cordon ${col.text}, which has no mapped locations`);
    for (const id of at) (bands[id] ||= []).push([...slot, Math.round(+cell.text.slice(1) * 100)]);
  }
}
const unmapped = Object.keys(bands).filter((id) => !ids.includes(id));
if (unmapped.length) console.error("priced but not on the map:", unmapped.join(", "));
console.error(`${read} of ${priced} prices read`);

const merge = (list = []) => list.sort((a, b) => a[0] - b[0]).reduce((out, [from, to, cents]) => {
  const last = out.at(-1);
  if (last && last[1] === from && last[2] === cents) last[1] = to; else out.push([from, to, cents]);
  return out;
}, []);
console.log(JSON.stringify(Object.fromEntries(ids.map((id) => [id, merge(bands[id])]))));
