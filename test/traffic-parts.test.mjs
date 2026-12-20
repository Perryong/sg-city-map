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
    return Response.json({ value: [] });
  });

  const empty = { type: "FeatureCollection", features: [] };
  assert.equal((await request("?part=unsupported")).status, 400);
  assert.deepEqual(await request("?part=incidents"), { status: 200, body: { incidents: empty } });
  assert.deepEqual(calls, ["TrafficIncidents"]);

  assert.deepEqual(await request("?part=speeds"), { status: 200, body: { speeds: empty } });
  assert.deepEqual(await request(), { status: 200, body: { speeds: empty, incidents: empty } });
  assert.deepEqual(calls, ["TrafficIncidents", "TrafficSpeedBands"]);
});
