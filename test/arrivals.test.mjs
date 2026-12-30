import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/arrivals.js";

test("live bus positions are asked for again within seconds, and never served stale", async (t) => {
  const key = process.env.LTA_KEY, realFetch = globalThis.fetch, realNow = Date.now;
  t.after(() => { globalThis.fetch = realFetch; Date.now = realNow; if (key === undefined) delete process.env.LTA_KEY; else process.env.LTA_KEY = key; });
  process.env.LTA_KEY = "test";
  let now = 1e12, calls = 0;
  Date.now = () => now;
  globalThis.fetch = async () => (calls++, { ok: true, json: async () => ({ Services: [{ ServiceNo: "10", NextBus: { Latitude: `1.3${calls}`, Longitude: "103.8" } }] }) });
  const ask = async () => {
    const headers = {};
    let body;
    await handler({ url: "/api/arrivals?stops=01012" }, { setHeader: (k, v) => { headers[k] = v; }, end: (b) => { body = JSON.parse(b); } });
    return { headers, lat: body.stops["01012"][0].lat };
  };
  const first = await ask();
  assert.doesNotMatch(first.headers["Cache-Control"], /stale/);
  assert.ok(+/s-maxage=(\d+)/.exec(first.headers["Cache-Control"])[1] <= 6);
  now += 3000;
  assert.equal((await ask()).lat, first.lat);   // viewers a moment apart share one request
  now += 9000;
  assert.notEqual((await ask()).lat, first.lat);   // the next 12 s poll gets a new position
  assert.equal(calls, 2);
});
