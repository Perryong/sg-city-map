import assert from "node:assert/strict";
import { test } from "node:test";
import handler from "../api/traffic.js";

function request(query = "") {
  return new Promise((done) => {
    handler({ url: "/api/traffic" + query }, {
      setHeader() {},
      end(body) { done({ status: this.statusCode, body: JSON.parse(body) }); },
    });
  });
}

test("incident-only requests skip the speed feed and the combined response reuses both feeds", async (t) => {
  const previous = process.env.LTA_KEY;
  process.env.LTA_KEY = "test";
  t.after(() => {
    if (previous == null) delete process.env.LTA_KEY;
    else process.env.LTA_KEY = previous;
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    calls.push(path.split("/").at(-1));
    const value = path.endsWith("/TrafficSpeedBands") ? [
      { SpeedBand: 2, RoadName: "A", StartLon: 103.81, StartLat: 1.3, EndLon: 103.82, EndLat: 1.3 },
      { SpeedBand: 2, RoadName: "B", StartLon: 103.84, StartLat: 1.3, EndLon: 103.85, EndLat: 1.3 },
      { SpeedBand: 5, RoadName: "C", StartLon: 103.85, StartLat: 1.3, EndLon: 103.86, EndLat: 1.3 },
    ] : [];
    return Response.json({ value });
  });

  const empty = { type: "FeatureCollection", features: [] };
  assert.equal((await request("?part=unsupported")).status, 400);
  assert.deepEqual(await request("?part=incidents"), { status: 200, body: { incidents: empty } });
  assert.deepEqual(calls, ["TrafficIncidents"]);

  const { status, body: { speeds } } = await request("?part=speeds");
  assert.equal(status, 200);
  assert.equal(speeds.features.length, 3);
  assert.equal(speeds.features[0].properties.road, "A");
  assert.deepEqual(await request(), { status: 200, body: { speeds, incidents: empty } });
  const grouped = await request("?part=speeds&format=bands");
  assert.deepEqual(grouped.body.speeds.features, [
    { type: "Feature", properties: { band: 2 }, geometry: {
      type: "MultiLineString", coordinates: [[[103.81, 1.3], [103.82, 1.3]], [[103.84, 1.3], [103.85, 1.3]]],
    } },
    { type: "Feature", properties: { band: 5 }, geometry: {
      type: "MultiLineString", coordinates: [[[103.85, 1.3], [103.86, 1.3]]],
    } },
  ]);
  assert.deepEqual(calls, ["TrafficIncidents", "TrafficSpeedBands"]);
});
