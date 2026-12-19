import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/ev-charging.js";

const batchEndpoint = "https://datamall2.mytransport.sg/ltaodataservice/EVCBatch";
const download = "https://dmprod-datasets.s3.ap-southeast-1.amazonaws.com/ev-batch/EVBatch.json?signature=test";
const packet = (evLocationsData) => ({ LastUpdatedTime: "2026-12-19 00:55:00", evLocationsData });
const request = (handle = handler) => new Promise((resolve) => {
  const headers = new Headers();
  handle({ method: "GET" }, {
    setHeader: (name, value) => headers.set(name, value),
    end(body) { resolve({ status: this.statusCode, headers, body: JSON.parse(body) }); },
  });
});

function useKey(t, key) {
  const saved = process.env.LTA_KEY;
  if (key == null) delete process.env.LTA_KEY;
  else process.env.LTA_KEY = key;
  t.after(() => {
    if (saved == null) delete process.env.LTA_KEY;
    else process.env.LTA_KEY = saved;
  });
}

test("EV charging reports missing credentials separately from an empty feed", async (t) => {
  useKey(t);
  const upstream = t.mock.method(globalThis, "fetch", async () => assert.fail("no request without credentials"));
  const response = await request();
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(upstream.mock.callCount(), 0);
});

test("EV charging rejects an unexpected download host and malformed batches", async (t) => {
  useKey(t, "test-key");
  const host = t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, batchEndpoint);
    return Response.json({ value: [{ Link: "https://unrelated.example/ev-batch/file.json" }] });
  });
  const untrusted = await request();
  assert.equal(untrusted.status, 502);
  assert.equal(untrusted.headers.get("cache-control"), "no-store");
  assert.equal(host.mock.callCount(), 1);
  host.mock.restore();
  t.mock.method(globalThis, "fetch", async (url) => Response.json(
    url === batchEndpoint ? { value: [{ Link: download }] } : packet([{ address: "missing coordinates" }]),
  ));
  assert.equal((await request()).status, 502);
});

test("a valid empty batch is a successful, cacheable response", async (t) => {
  useKey(t, "test-key");
  const { default: fresh } = await import("../api/ev-charging.js?empty");
  t.mock.method(globalThis, "fetch", async (url) => Response.json(
    url === batchEndpoint ? { value: [{ Link: download }] } : packet([]),
  ));
  const response = await request(fresh);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /s-maxage=/);
  assert.deepEqual(response.body.locations, []);
});

test("EV charging reads the live batch schema and counts chargers separately from plugs", async (t) => {
  useKey(t, "test-key");
  const station = {
    name: "Example carpark",
    address: "Example address",
    longtitude: 103.8,
    latitude: 1.3,
    chargingPoints: [
      { operator: "Example operator", status: "1", plugTypes: [
        { plugType: "Type 2", current: "AC", powerRating: "22", evIds: [{}, {}] },
        { plugType: "Combo 2", current: "DC", powerRating: "50" },
      ] },
      { operator: "Example operator", status: "0", plugTypes: [
        { plugType: "Type 2", current: "AC", powerRating: "22" },
      ] },
      { operator: "Other operator", plugTypes: [{ plugType: "Type 2" }] },
    ],
  };
  const upstream = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === batchEndpoint) {
      assert.equal(options.headers.AccountKey, "test-key");
      return Response.json({ value: [{ Link: download }] });
    }
    assert.equal(url, download);
    assert.equal(options.headers?.AccountKey, undefined);
    return Response.json(packet([station, { ...station, name: "Same coordinates" }]));
  });
  const [response, concurrent] = await Promise.all([request(), request()]);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /s-maxage=/);
  assert.deepEqual(concurrent.body, response.body);
  assert.equal(upstream.mock.callCount(), 2);
  assert.equal(response.body.updatedAt, "2026-12-18T16:55:00.000Z");
  const [location] = response.body.locations;
  assert.equal(response.body.locations.length, 1);
  assert.deepEqual(location.coordinates, [103.8, 1.3]);
  assert.deepEqual(location.stations.map((s) => s.name), ["Example carpark", "Same coordinates"]);
  assert.deepEqual(location.stations[0].operators, [
    { name: "Example operator", chargers: 2, available: 1, unknown: 0,
      plugs: [{ type: "Type 2", current: "AC", kw: 22 }, { type: "Combo 2", current: "DC", kw: 50 }] },
    { name: "Other operator", chargers: 1, available: 0, unknown: 1,
      plugs: [{ type: "Type 2", current: "", kw: null }] },
  ]);
});
