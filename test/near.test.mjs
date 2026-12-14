import test from "node:test";
import assert from "node:assert/strict";
import { metres } from "../public/geo.js";
import { nearMe, formatDistance, nextArrival, howSoon } from "../public/near.js";

const origin = [103.85, 1.3];
const R = 6371008.8;
// Same longitude, so geo.metres is exactly this many metres north of origin.
const north = (m) => [origin[0], origin[1] + m / (R * Math.PI / 180)];

test("nearMe keeps the three closest stops within 400 m", () => {
  const stops = [50, 150, 250, 350, 450].map((m) => ({
    code: String(m).padStart(5, "0"),
    name: `Stop ${m}`,
    coord: north(m),
  }));
  const { stops: picked } = nearMe({ origin, stops, taxis: [], carparks: [] });
  assert.deepEqual(picked.map((s) => s.code), ["00050", "00150", "00250"]);
  assert.ok(picked.every((s) => s.dist <= 400));
  assert.ok(picked[0].dist < picked[1].dist && picked[1].dist < picked[2].dist);
  assert.ok(metres(origin, north(450)) > 400);
});

test("nearMe leaves out a taxi beyond 800 m", () => {
  const taxis = [100, 300, 500, 700, 900].map(north);
  const { taxis: picked } = nearMe({ origin, stops: [], taxis, carparks: [] });
  assert.deepEqual(picked.map((t) => t.coord), taxis.slice(0, 3));
  assert.ok(picked.every((t) => metres(origin, t.coord) <= 800));
  assert.ok(metres(origin, taxis[4]) > 800);
});

test("nearMe orders carparks by free car lots", () => {
  const carparks = [
    { id: "a", name: "A", coord: north(100), cars: 10 },
    { id: "b", name: "B", coord: north(200), cars: 40 },
    { id: "c", name: "C", coord: north(50), cars: 3 },
    { id: "far", name: "Far", coord: north(900), cars: 100 },
  ];
  const { carparks: picked } = nearMe({ origin, stops: [], taxis: [], carparks });
  assert.deepEqual(picked.map((p) => [p.id, p.cars]), [["b", 40], ["a", 10], ["c", 3]]);
});

test("a missing car-lot count ranks after a known one", () => {
  const carparks = [
    { id: "unknown", name: "Unknown", coord: north(40) },
    { id: "none", name: "None", coord: north(300), cars: 0 },
  ];
  const { carparks: picked } = nearMe({ origin, stops: [], taxis: [], carparks });
  assert.deepEqual(picked.map((p) => p.id), ["none", "unknown"]);
  assert.equal(picked[1].cars, null);
});

test("formatDistance writes metres under 1 km and one decimal kilometre from 1 km", () => {
  assert.equal(formatDistance(84), "80 m");
  assert.equal(formatDistance(85), "90 m");
  assert.equal(formatDistance(999), "1000 m");
  assert.equal(formatDistance(1000), "1.0 km");
  assert.equal(formatDistance(1500), "1.5 km");
});

test("nextArrival is the soonest bus", () => {
  const now = Date.parse("2026-12-14T12:00:00+08:00");
  const soon = "2026-12-14T12:04:00+08:00";
  const buses = [
    { no: "65", eta: "2026-12-14T12:10:00+08:00", load: "SEA" },
    { no: "7", eta: soon, load: "LSD" },
  ];
  assert.deepEqual(nextArrival(buses), { no: "7", eta: Date.parse(soon), load: "LSD" });
  assert.equal(howSoon(Date.parse(soon), now), "4 min");
  assert.equal(howSoon(now, now), "Arr");
  assert.equal(nextArrival([]), null);
});
