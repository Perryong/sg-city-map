import test from "node:test";
import assert from "node:assert/strict";
import { metres, measure, along, project, trainDistances, deadReckon, greatCircle, cameraPoints, sunAltitude, isNight, spriteDistance } from "../public/geo.js";

test("metres: one degree of latitude is ~111 km", () => assert.ok(Math.abs(metres([103.8, 1], [103.8, 2]) - 111195) < 50));

test("along: walks a polyline and clamps at its ends", () => {
  const m = measure([[103.8, 1.3], [103.81, 1.3], [103.81, 1.31]]);
  assert.deepEqual(along(m, -5), [103.8, 1.3]);
  assert.deepEqual(along(m, m.length + 5), [103.81, 1.31]);
  const mid = along(m, m.cum[1] / 2);
  assert.ok(Math.abs(mid[0] - 103.805) < 1e-9 && mid[1] === 1.3);
});

test("trainDistances: evenly spaced, inside the line, both directions on a through line", () => {
  const ts = trainDistances(10000, false, 10, 250, 1234);
  assert.equal(ts.length, 8);   // 20 km round trip / 2.5 km spacing
  assert.ok(ts.every((t) => t.d >= 0 && t.d <= 10000));
  assert.equal(ts.filter((t) => t.dir === 1).length, 4);
  const loop = trainDistances(10000, true, 10, 250, 99);
  assert.equal(loop.length, 4);
  assert.ok(loop.every((t) => t.dir === 1));
});

test("deadReckon: 1 h due north at 60 kt is one degree of latitude", () => {
  const [lon, lat] = deadReckon(103.8, 1, 60, 0, 3600);
  assert.ok(Math.abs(lon - 103.8) < 1e-9 && Math.abs(lat - 2) < 0.01);
});

test("greatCircle: ends at both airports and stays continuous across 180°", () => {
  const sin = [103.994, 1.35], sfo = [-122.375, 37.619];
  const path = greatCircle(sin, sfo);
  assert.deepEqual(path[0].map((x) => +x.toFixed(6)), sin);
  const end = path.at(-1);
  assert.ok(Math.abs(((end[0] + 540) % 360) - 180 - sfo[0]) < 1e-6 && Math.abs(end[1] - sfo[1]) < 1e-6);
  for (let i = 1; i < path.length; i++) assert.ok(Math.abs(path[i][0] - path[i - 1][0]) < 20);
});

import { bearing, screenSprite, ladder, onRoute } from "../public/geo.js";

test("bearing: north, east, south-west", () => {
  assert.ok(Math.abs(bearing([103.8, 1.3], [103.8, 1.4])) < 1e-9);
  assert.ok(Math.abs(bearing([103.8, 1.3], [103.9, 1.3]) - 90) < 1e-6);
  assert.ok(Math.abs(bearing([103.8, 1.3], [103.7, 1.2]) - 225) < 0.1);
});

test("screenSprite: the nearest frame plus the small turn that lines it up exactly", () => {
  const s = Math.sin(35 * Math.PI / 180), check = (dx, dy) => {
    const { frame, rot } = screenSprite(dx, dy), t = (frame * 22.5 * Math.PI) / 180;
    const drawn = (Math.atan2(Math.sin(t), Math.cos(t) * s) * 180) / Math.PI + rot, want = (Math.atan2(dx, -dy) * 180) / Math.PI;
    assert.ok(Math.abs((((drawn - want) % 360) + 540) % 360 - 180) < 1e-9, `${dx},${dy}`);
    assert.ok(Math.abs(rot) <= 17.5, `rot ${rot}`);
  };
  for (let a = 0; a < 360; a += 7) check(Math.sin((a * Math.PI) / 180), -Math.cos((a * Math.PI) / 180));
  const frame = (dx, dy) => screenSprite(dx, dy).frame, s35 = Math.sin(35 * Math.PI / 180);
  assert.deepEqual([frame(0, -1), frame(1, 0), frame(0, 1), frame(-1, 0)], [0, 4, 8, 12]);   // up, right, down, left
  assert.equal(frame(1, -s35), 2);   // a 45 degree ground heading, squashed by the camera to ~60 degrees on screen
  assert.deepEqual(screenSprite(0, -1), { frame: 0, rot: 0 });
});

test("onRoute: which way a bus goes comes from its stops, however the line was drawn", () => {
  const kerb = 0.00008;   // ~9 m: each direction's stops sit on their own side of the road
  const east = [[103.8, 1.3], [103.82, 1.3]], west = [...east].reverse();
  const stopsEast = measure([[103.802, 1.3 - kerb], [103.81, 1.3 - kerb], [103.818, 1.3 - kerb]]);
  assert.equal(onRoute(measure(east), stopsEast, [103.806, 1.29998]).dir, 1);
  assert.equal(onRoute(measure(west), stopsEast, [103.806, 1.29998]).dir, -1);   // line drawn backwards
  // out and back along the very same line: a bus on the way back is nearer the way-back stops across the road
  const outBack = measure([[103.8, 1.3], [103.82, 1.3], [103.8, 1.3]]);
  const stops = measure([[103.805, 1.3 - kerb], [103.815, 1.3 - kerb], [103.815, 1.3 + kerb], [103.805, 1.3 + kerb]]);
  const back = onRoute(outBack, stops, [103.81, 1.30002]), out = onRoute(outBack, stops, [103.81, 1.29998]);
  const way = (r) => Math.sign(along(outBack, r.along + 5 * r.dir)[0] - along(outBack, r.along)[0]);
  assert.equal(way(back), -1); assert.equal(way(out), 1);
  assert.ok(back.off < 3 && out.off < 3);
});

test("onRoute: where its route crosses itself, the pass that runs with its stops", () => {
  // the line goes north through the junction first, later east through it; this bus is on the eastbound pass
  const m = measure([[103.81, 1.29], [103.81, 1.31], [103.8, 1.31], [103.8, 1.3], [103.82, 1.3]]);
  const s = measure([[103.805, 1.29992], [103.815, 1.29992]]);   // its stops, on the eastbound kerb
  const r = onRoute(m, s, [103.80999, 1.30004]);   // 1 m from the northbound pass, 4 m from the eastbound
  assert.ok(r.along > m.cum[3], `the eastbound pass: ${r.along}`);
  assert.equal(r.dir, 1);
});

test("onRoute: a bus on its way to a stop is before it in calling order", () => {
  // out and back over the same road, the way-back stops a metre nearer the bus than the way-out ones; it is coming
  // to the second stop, so it is on the way out
  const kerb = 0.00008, m = measure([[103.8, 1.3], [103.82, 1.3], [103.8, 1.3]]);
  const s = measure([[103.805, 1.3 - kerb], [103.815, 1.3 - kerb], [103.815, 1.3 - kerb + 0.00001], [103.805, 1.3 - kerb + 0.00001]]);
  const bus = [103.81, 1.29998];
  assert.equal(onRoute(m, s, bus).dir, -1);           // with nothing to go on, the nearer stops: the way back
  assert.equal(onRoute(m, s, bus, s.cum[1]).dir, 1);  // coming to the second stop: the way out
});

test("ladder: pairs facing stops, keeps one-sided stops in order, loses none", () => {
  const dist = (x, y) => Math.abs(x - y);   // stops as positions along the street
  const a = [0, 1, 2, 3, 5, 6], b = [0, 1.1, 2.9, 4, 6];  // a has 2 and 5 alone, b has 4 alone
  const rows = ladder(a, b, dist, 0.5);
  assert.deepEqual(rows, [[0, 0], [1, 1.1], [2, null], [3, 2.9], [null, 4], [5, null], [6, 6]]);
  assert.deepEqual(rows.map((r) => r[0]).filter((x) => x != null), a);
  assert.deepEqual(rows.map((r) => r[1]).filter((x) => x != null), b);
  assert.deepEqual(ladder([0, 1, 2], [], dist, 0.5), [[0, null], [1, null], [2, null]]);   // a loop service: one side only
});

test("project: how far along, and how far off, the line a point is", () => {
  const m = measure([[103.8, 1.3], [103.81, 1.3], [103.82, 1.3]]);
  const on = project(m, [103.81, 1.3]), off = project(m, [103.82, 1.31]);
  assert.ok(Math.abs(on.along - m.cum[1]) < 1e-6 && on.off < 1e-6);
  assert.ok(Math.abs(off.along - m.length) < 1e-6 && Math.abs(off.off - 1112) < 5);
});

test("project: the nearest point on the line, not just the nearest vertex", () => {
  const m = measure([[103.8, 1.3], [103.82, 1.3]]);   // one 2.2 km segment
  const mid = project(m, [103.81, 1.3001]);
  assert.ok(Math.abs(mid.along - m.length / 2) < 1, `along ${mid.along}`);
  assert.ok(Math.abs(mid.off - 11.1) < 0.5, `off ${mid.off}`);
});

test("trainDistances: a zero-length path runs no trains", () => assert.deepEqual(trainDistances(0, false, 10, 300, 5), []));

import { idw, ramp, rainStreak } from "../public/geo.js";

test("idw: a station's own spot is its reading, between two it blends, nearer counts more", () => {
  const st = [{ lon: 103.8, lat: 1.3, v: 26 }, { lon: 103.9, lat: 1.3, v: 32 }];
  assert.equal(idw(st, "v", 103.8, 1.3), 26);
  assert.ok(Math.abs(idw(st, "v", 103.85, 1.3) - 29) < 1e-9);
  assert.ok(idw(st, "v", 103.82, 1.3) < 29);
  assert.equal(idw([{ lon: 103.8, lat: 1.3 }], "v", 103.8, 1.3), null);   // nobody reporting
});

test("ramp: colour between stops, clamped at the ends", () => {
  const stops = [[0, "#000000"], [10, "#ff8800"]];
  assert.deepEqual(ramp(stops, 5), [128, 68, 0]);
  assert.deepEqual(ramp(stops, -3), [0, 0, 0]);
  assert.deepEqual(ramp(stops, 99), [255, 136, 0]);
});

test("rainStreak: dry air and a bad intensity draw nothing", () => {
  assert.equal(rainStreak(0, null), null);
  assert.equal(rainStreak(0.079, [4, 1]), null);
  assert.equal(rainStreak(Number.NaN, null), null);
  assert.equal(rainStreak(Number.POSITIVE_INFINITY, [1, 0]), null);
  assert.equal(rainStreak(Number.NEGATIVE_INFINITY, null), null);
  assert.ok(rainStreak(0.08, null));
});

test("rainStreak: heavy rain is a longer, more opaque streak than light rain", () => {
  const light = rainStreak(0.2, null), heavy = rainStreak(1, null);
  assert.ok(Math.hypot(heavy.dx, heavy.dy) > Math.hypot(light.dx, light.dy));
  assert.ok(heavy.alpha > light.alpha && heavy.alpha <= 1);
});

test("rainStreak: an east wind slants right, and no wind falls straight down", () => {
  const east = rainStreak(0.5, [6, 0]);
  assert.ok(east.dx > 0 && east.dy > 0);
  for (const wind of [null, [0, 0]]) {
    const calm = rainStreak(0.5, wind);
    assert.equal(calm.dx, 0);
    assert.ok(calm.dy > 0);
  }
});

test("cameraPoints: reads each camera, skips ones without a place or photo", () => {
  const json = { items: [{ cameras: [
    { camera_id: "2701", image: "https://x/a.jpg", timestamp: "2026-12-14T01:16:02+08:00", location: { latitude: 1.447, longitude: 103.77 } },
    { camera_id: "1001", image: "", timestamp: "2026-12-14T01:16:02+08:00", location: { latitude: 1.3, longitude: 103.8 } },
    { camera_id: "1002", image: "https://x/b.jpg", timestamp: "2026-12-14T01:16:02+08:00" },
  ] }] };
  assert.deepEqual(cameraPoints(json), [{ id: "2701", lon: 103.77, lat: 1.447, image: "https://x/a.jpg", t: Date.parse("2026-12-14T01:16:02+08:00") }]);
});
test("cameraPoints: an empty or odd feed is no cameras", () => {
  assert.deepEqual(cameraPoints({}), []);
  assert.deepEqual(cameraPoints({ items: [] }), []);
});
test("cameraPoints: a camera with no readable time is skipped (its photo's age is unknown)", () => {
  const cam = (id, timestamp) => ({ camera_id: id, image: "https://x/" + id + ".jpg", timestamp, location: { latitude: 1.3, longitude: 103.8 } });
  assert.deepEqual(cameraPoints({ items: [{ cameras: [cam("1", "not a time"), cam("2", "2026-12-14T01:16:02+08:00")] }] }).map((c) => c.id), ["2"]);
});

import { taxiPositions } from "../public/geo.js";

test("taxiPositions: a MultiPoint of two good points and one NaN yields two points and a parsed time", () => {
  const stamp = "2026-12-14T04:23:00+08:00";
  const got = taxiPositions({
    features: [{
      geometry: { type: "MultiPoint", coordinates: [[103.8, 1.3], [NaN, 1.4], [103.85, 1.35]] },
      properties: { timestamp: stamp, taxi_count: 3 },
    }],
  });
  assert.deepEqual(got.points, [[103.8, 1.3], [103.85, 1.35]]);
  assert.equal(got.updated, Date.parse(stamp));
});

test("taxiPositions: missing features yields an empty result", () => {
  assert.deepEqual(taxiPositions({}), { updated: null, points: [] });
});

import { speedSegments, incidentPoints } from "../public/geo.js";

test("speedSegments: two good rows and one with band 9 yield two segments", () => {
  const row = (id, band, lon) => ({
    LinkID: id, RoadName: "PIE", RoadCategory: "E", SpeedBand: band,
    StartLon: lon, StartLat: 1.3, EndLon: lon + 0.01, EndLat: 1.31,
  });
  assert.deepEqual(speedSegments([row("a", 1, 103.8), row("b", 9, 103.9), row("c", 8, 104)]), [
    { id: "a", road: "PIE", category: "E", band: 1, start: [103.8, 1.3], end: [103.81, 1.31] },
    { id: "c", road: "PIE", category: "E", band: 8, start: [104, 1.3], end: [104.01, 1.31] },
  ]);
});

test("speedSegments: a row with a non-finite coordinate is dropped", () => {
  assert.deepEqual(speedSegments([{
    LinkID: "x", RoadName: "A", RoadCategory: "1", SpeedBand: 3,
    StartLon: NaN, StartLat: 1.3, EndLon: 103.8, EndLat: 1.3,
  }]), []);
});

test("speedSegments: a non-array yields []", () => {
  assert.deepEqual(speedSegments(null), []);
  assert.deepEqual(speedSegments({ value: [] }), []);
  assert.deepEqual(incidentPoints(null), []);
});

test("incidentPoints: an empty message is dropped", () => {
  assert.deepEqual(incidentPoints([{ Type: "Accident", Message: "", Latitude: 1.3, Longitude: 103.8 }]), []);
});

test("incidentPoints: a good incident keeps type, message, lon, lat", () => {
  assert.deepEqual(incidentPoints([{
    Type: "Vehicle breakdown", Message: "On the left lane", Latitude: 1.31, Longitude: 103.85,
  }]), [{ type: "Vehicle breakdown", message: "On the left lane", lon: 103.85, lat: 1.31 }]);
});

import { carparks } from "../public/geo.js";

test("carparks: two rows for one id become one place, latitude first", () => {
  const got = carparks([
    { CarParkID: "A", Area: "Marina", Development: "Suntec", Location: "1.29375 103.85718", AvailableLots: 12, LotType: "C", Agency: "LTA" },
    { CarParkID: "A", Area: "Marina", Development: "Suntec", Location: "1.29375 103.85718", AvailableLots: 3, LotType: "Y", Agency: "LTA" },
    { CarParkID: "A", Area: "Marina", Development: "Suntec", Location: "1.29375 103.85718", AvailableLots: "nope", LotType: "H", Agency: "LTA" },
  ]);
  assert.deepEqual(got, [{
    id: "A", name: "Suntec", area: "Marina", lat: 1.29375, lon: 103.85718,
    lots: [{ type: "C", free: 12 }, { type: "Y", free: 3 }],
  }]);
});

test("carparks: a blank Location is dropped", () => {
  const got = carparks([
    { CarParkID: "B", Area: "X", Development: "Nowhere", Location: "", AvailableLots: 4, LotType: "C" },
    { CarParkID: "A", Area: "Marina", Development: "Suntec", Location: "", AvailableLots: 0, LotType: "C" },
    { CarParkID: "A", Area: "Marina", Development: "Suntec", Location: "1.31 103.85", AvailableLots: 60, LotType: "S" },
  ]);
  assert.deepEqual(got, [{
    id: "A", name: "Suntec", area: "Marina", lat: 1.31, lon: 103.85,
    lots: [{ type: "C", free: 0 }, { type: "S", free: 60 }],
  }]);
});

test("carparks: a non-array returns []", () => {
  assert.deepEqual(carparks(null), []);
  assert.deepEqual(carparks({ value: [] }), []);
});

test("carparks: two places stay two places", () => {
  const row = (id, lat) => ({ CarParkID: id, Area: "A", Development: id, Location: `${lat} 103.8`, AvailableLots: 1, LotType: "C" });
  const got = carparks([row("1", "1.3"), row("2", "1.4")]);
  assert.equal(got.length, 2);
  assert.deepEqual(got.map((p) => p.id), ["1", "2"]);
  assert.equal(got[0].lat, 1.3);
  assert.equal(got[1].lon, 103.8);
});

import { airReading, psiBand } from "../public/geo.js";

test("airReading: two regions, one missing PM2.5, a bad location dropped, the first finite UV", () => {
  const psi = {
    regionMetadata: [
      { name: "central", labelLocation: { latitude: 1.35735, longitude: 103.82 } },
      { name: "east", labelLocation: { latitude: 1.35735, longitude: 103.94 } },
      { name: "west", labelLocation: { latitude: "nope", longitude: 103.7 } },
    ],
    items: [{ readings: { psi_twenty_four_hourly: { central: 37, east: 55, west: 40 } } }],
  };
  const pm25 = { items: [{ readings: { pm25_one_hourly: { central: 12 } } }] };
  const uv = { records: [{ index: [{ hour: "9AM", value: "x" }, { hour: "12PM", value: 7 }, { hour: "1PM", value: 8 }] }] };
  assert.deepEqual(airReading(psi, pm25, uv), {
    uv: 7,
    regions: [
      { name: "central", lat: 1.35735, lon: 103.82, psi: 37, pm25: 12 },
      { name: "east", lat: 1.35735, lon: 103.94, psi: 55, pm25: null },
    ],
  });
});

test("airReading: a non-object is no reading", () => {
  assert.deepEqual(airReading(null), { uv: null, regions: [] });
  assert.deepEqual(airReading("psi"), { uv: null, regions: [] });
});

test("psiBand: Good through Hazardous at the NEA cuts, null when the value is not finite", () => {
  assert.equal(psiBand(50), "Good");
  assert.equal(psiBand(51), "Moderate");
  assert.equal(psiBand(101), "Unhealthy");
  assert.equal(psiBand(201), "Very unhealthy");
  assert.equal(psiBand(301), "Hazardous");
  assert.equal(psiBand(Number.NaN), null);
});

test("sunAltitude: 13:00 SGT on 14 Dec 2026 is day, 20:30 SGT is night, a bad date is null", () => {
  const noon = new Date("2026-12-14T05:00:00.000Z");
  const evening = new Date("2026-12-14T12:30:00.000Z");
  assert.ok(sunAltitude(noon) > 0);
  assert.equal(isNight(noon), false);
  assert.ok(sunAltitude(evening) < -0.833);
  assert.equal(isNight(evening), true);
  for (const bad of [new Date("nope"), new Date(NaN), null, undefined, "2026-12-14T12:30:00.000Z"]) {
    assert.equal(sunAltitude(bad), null);
    assert.equal(isNight(bad), false);
  }
});

import { headwayMinutes, busHeadways, frequencyBand } from "../public/geo.js";

test("headwayMinutes: 09-10 is 9.5, a dash is null, 06-66 stays within 30, a single 12 is 12", () => {
  assert.equal(headwayMinutes("09-10"), 9.5);
  assert.equal(headwayMinutes("-"), null);
  assert.equal(headwayMinutes("nope"), null);
  const wide = headwayMinutes("06-66");
  assert.equal(wide, 18);
  assert.ok(wide <= 30);
  assert.equal(headwayMinutes("12"), 12);
  assert.equal(headwayMinutes("1"), 1);
});

test("busHeadways: two directions keep the shorter headway, in seconds, and a dash leaves the other", () => {
  const got = busHeadways([
    { ServiceNo: "10", Direction: 1, AM_Peak_Freq: "09-10", AM_Offpeak_Freq: "09-16", PM_Peak_Freq: "11-16", PM_Offpeak_Freq: "16-18" },
    { ServiceNo: "10", Direction: 2, AM_Peak_Freq: "09-11", AM_Offpeak_Freq: "09-15", PM_Peak_Freq: "09-12", PM_Offpeak_Freq: "-" },
  ]);
  assert.equal(got["10"].amPeak, 9.5 * 60);
  assert.equal(got["10"].amOff, 12 * 60);
  assert.equal(got["10"].pmPeak, 10.5 * 60);
  assert.equal(got["10"].pmOff, 17 * 60);
  assert.deepEqual(busHeadways(null), {});
});

test("frequencyBand: Singapore bands, the start included and the end given to the next band", () => {
  const at = (hm) => new Date(`2026-12-14T${hm}:00+08:00`);
  assert.equal(frequencyBand(at("06:29")), "pmOff");
  assert.equal(frequencyBand(at("06:30")), "amPeak");
  assert.equal(frequencyBand(at("08:29")), "amPeak");
  assert.equal(frequencyBand(at("08:30")), "amOff");
  assert.equal(frequencyBand(at("16:59")), "amOff");
  assert.equal(frequencyBand(at("17:00")), "pmPeak");
  assert.equal(frequencyBand(at("18:59")), "pmPeak");
  assert.equal(frequencyBand(at("19:00")), "pmOff");
});

import { writeView, readView } from "../public/geo.js";

test("writeView round-trips a full view and omits empty fields", () => {
  const state = {
    z: 13.2, lat: 1.3, lon: 103.85, b: -25, p: 55,
    on: ["rail", "buses"], wx: ["wind", "rain"], sel: { kind: "stop", id: "08057" },
  };
  const hash = writeView(state);
  assert.equal(hash, "z=13.20&lat=1.30000&lon=103.85000&b=-25.0&p=55.0&on=rail,buses&wx=wind,rain&sel=stop:08057");
  assert.deepEqual(readView(hash), state);
  assert.equal(writeView({ z: null, lat: "", lon: 103.85, on: [], wx: "", sel: null }), "lon=103.85000&on=");
  assert.deepEqual(readView("on=&wx="), { on: [], wx: [] });
});

test("readView drops a bad zoom and keeps the latitude", () => {
  assert.deepEqual(readView("z=nope&lat=1.30000"), { lat: 1.3 });
});

test("readView drops a selection whose kind is unknown", () => {
  assert.deepEqual(readView("sel=taxi:SH1&lon=103.85000"), { lon: 103.85 });
});

test("taxiPositions: a Point geometry is ignored", () => {
  const got = taxiPositions({
    features: [{
      geometry: { type: "Point", coordinates: [103.8, 1.3] },
      properties: { timestamp: "2026-12-14T04:23:00+08:00" },
    }],
  });
  assert.deepEqual(got, { updated: null, points: [] });
});

import { taxiHeadings, taxiGlide } from "../public/geo.js";
const east = (p, m) => [p[0] + m / (111320 * Math.cos((p[1] * Math.PI) / 180)), p[1]];
test("taxiHeadings: no previous snapshot gives no bearings", () => assert.deepEqual(taxiHeadings(null, [[103.85, 1.3]]), [null]));
test("taxiHeadings: a taxi that moved 100 m east points east", () => {
  const a = [103.85, 1.3], [b] = taxiHeadings({ points: [a], bearings: [null] }, [east(a, 100)]);
  assert.ok(Math.abs(b - 90) < 1, b);
});
test("taxiHeadings: a 5 m move keeps the last bearing", () => {
  const a = [103.85, 1.3];
  assert.deepEqual(taxiHeadings({ points: [a], bearings: [200] }, [east(a, 5)]), [200]);
});
test("taxiHeadings: nothing within 300 m gives no bearing", () => {
  const a = [103.85, 1.3];
  assert.deepEqual(taxiHeadings({ points: [a], bearings: [200] }, [east(a, 400)]), [null]);
});
test("taxiHeadings: the nearer of two previous taxis is the match", () => {
  const a = [103.85, 1.3], far = east(a, 250), [b] = taxiHeadings({ points: [far, a], bearings: [10, 200] }, [east(a, 3)]);
  assert.equal(b, 200);
});
test("taxiGlide: halfway is the midpoint", () => {
  const a = [103.85, 1.3], b = east(a, 100), [p] = taxiGlide([a], [b], 0.5);
  assert.ok(metres(p, east(a, 50)) < 1);
});
test("taxiGlide: nothing within 300 m stays on the new point", () => {
  const a = [103.85, 1.3], b = east(a, 400);
  assert.deepEqual(taxiGlide([a], [b], 0.5), [b]);
});
test("taxiGlide: a 5 m move stays on the new point", () => {
  const a = [103.85, 1.3], b = east(a, 5);
  assert.deepEqual(taxiGlide([a], [b], 0.5), [b]);
});
test("taxiGlide: the ends are the old point and the new point", () => {
  const a = [103.85, 1.3], b = east(a, 100);
  assert.deepEqual(taxiGlide([a], [b], 0), [a]);
  assert.deepEqual(taxiGlide([a], [b], 1), [b]);
});

import { trainAlerts, sdfAlpha } from "../public/geo.js";

// Captured 2026-12-14 19:11 SGT. Status 1, with a bus diversion at Woodlands in Message.
const liveStatus1 = {"odata.metadata":"https://datamall2.mytransport.sg/ltaodataservice/$metadata#TrainServicesAlerts","value":{"Status":1,"AffectedSegments":[],"Message":[{"Content":"14/12/2026 09:42-Bus services 170 and 170X have been diverted from Woodlands Road to ply along Woodlands Avenue 3 and Woodlands Centre Road in the Woodlands Direction, due to heavy traffic entering Woodlands Checkpoint. 4 bus stops skipped: BS 46021, BS 46031, BS 46041 & BS 46051.","CreatedDate":"2026-12-14 09:43:42"}]}};

test("trainAlerts: today's normal feed keeps no banner text", () => {
  const a = trainAlerts(liveStatus1);
  assert.equal(a.normal, true);
  assert.deepEqual(a.messages, []);
  assert.deepEqual(a.segments, []);
});

test("trainAlerts: a disruption names the line, the stations and the message", () => {
  const body = {
    Status: 2,
    AffectedSegments: [{ Line: "NSL", Direction: "Both", Stations: "JUR,YIS", FreePublicBus: "No", FreeMRTShuttle: "Free shuttle buses" }],
    Message: [{ Content: "No train service between Jurong East and Yishun.", CreatedDate: "2026-12-14 19:11:00" }],
  };
  const want = {
    normal: false,
    messages: ["No train service between Jurong East and Yishun."],
    segments: [{ line: "NSL", stations: ["JUR", "YIS"], shuttle: "Free shuttle buses" }],
  };
  assert.deepEqual(trainAlerts(body), want);
  assert.deepEqual(trainAlerts({ value: body }), want);
  const gaps = trainAlerts({ Status: 2, AffectedSegments: [{ Line: "NSL", Stations: "JUR,, YIS," }], Message: body.Message });
  assert.deepEqual(gaps.segments[0].stations, ["JUR", "YIS"]);
});

test("trainAlerts: a missing body is normal service", () => {
  for (const json of [undefined, null, {}, { value: null }]) {
    assert.deepEqual(trainAlerts(json), { normal: true, messages: [], segments: [] });
  }
});


test("sdfAlpha: a disc's edge is 191, its middle is solid and it fades to 0 about 6 px outside", () => {
  const S = 40, r = 8, mask = Array.from({ length: S * S }, (_, i) => Math.hypot((i % S) + 0.5 - 20, Math.floor(i / S) + 0.5 - 20) <= r);
  const a = sdfAlpha(mask, S, S), at = (x, y) => a[y * S + x];
  assert.equal(at(20, 20), 255);
  assert.ok(Math.abs(at(20 + r, 20) - 191) <= 20, `edge ${at(20 + r, 20)}`);
  assert.ok(at(20 + r + 3, 20) > 60 && at(20 + r + 3, 20) < 140, `3 px out ${at(20 + r + 3, 20)}`);
  assert.equal(at(0, 0), 0);
});

import { placeResults } from "../public/geo.js";

test("placeResults keeps a finite point and the first three parts of the name", () => {
  const rows = [
    { display_name: "Jewel, Wallich Street, Tanjong Pagar, Downtown Core, Singapore", lat: "1.360", lon: "103.989" },
    { display_name: "Bad", lat: "nope", lon: "103" },
    { display_name: "", lat: "1", lon: "103" },
  ];
  assert.deepEqual(placeResults(rows), [{ name: "Jewel, Wallich Street, Tanjong Pagar", lon: 103.989, lat: 1.36 }]);
  assert.deepEqual(placeResults(null), []);
});

test("a tap hits a train along its body, not in the empty corners of its square", () => {
  assert.equal(spriteDistance(40, 0, 1, 0, 50), 0);          // on the train, heading right
  assert.equal(spriteDistance(0, 40, 1, 0, 50), 40);         // well beside it
  assert.equal(spriteDistance(60, 0, 1, 0, 50), 10);         // past its nose
  assert.ok(Math.abs(spriteDistance(30, 30, 2, 2, 50)) < 1e-9);
});
