import assert from "node:assert/strict";
import { test } from "node:test";
import handler from "../api/travel-times.js";

function request(method = "GET") {
  const headers = new Headers();
  return new Promise((resolve) => {
    handler({ method }, {
      setHeader: (key, value) => headers.set(key, value),
      end(body) { resolve({ status: this.statusCode, headers, body: JSON.parse(body) }); },
    });
  });
}

test("estimates retain both directions and every usable segment in upstream order", async (t) => {
  const previous = process.env.LTA_KEY;
  process.env.LTA_KEY = "test-account";
  t.after(() => {
    if (previous == null) delete process.env.LTA_KEY;
    else process.env.LTA_KEY = previous;
  });
  const row = { Name: "AYE", Direction: 2, FarEndPoint: "CITY", StartPoint: "TUAS CHECKPOINT", EndPoint: "TUAS WEST RD", EstTime: 1 };
  const mock = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(new URL(url).pathname, "/ltaodataservice/EstTravelTimes");
    assert.equal(options.headers.AccountKey, "test-account");
    return Response.json({ value: [
      row,
      { ...row, StartPoint: "TUAS WEST RD", EndPoint: "AYE/PIE INTERCHANGE", EstTime: 2 },
      { ...row, Direction: 1, FarEndPoint: "TUAS CHECKPOINT", StartPoint: "TUAS WEST RD", EndPoint: "TUAS CHECKPOINT" },
      { ...row, EstTime: null },
    ] });
  });
  const res = await request();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "public, s-maxage=300");
  assert.deepEqual(res.body.directions.map(({ direction, segments }) => [direction, segments.map(({ minutes }) => minutes)]),
    [[2, [1, 2]], [1, [1]]]);
  assert.equal((await request("POST")).status, 405);
  mock.mock.mockImplementation(async () => Response.json({ value: [{}] }));
  const invalid = await request();
  assert.equal(invalid.status, 502);
  assert.equal(invalid.headers.get("Cache-Control"), "no-store");
});
