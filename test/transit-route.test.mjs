import assert from "node:assert/strict";
import { test } from "node:test";
import handler from "../lib/transit-route.js";

function request(query) {
  const headers = new Headers();
  return new Promise((resolve) => {
    handler({ url: "/api/route?" + query, method: "GET" }, {
      setHeader: (key, value) => headers.set(key, value),
      end(body) { resolve({ status: this.statusCode, headers, body: JSON.parse(body) }); },
    });
  });
}

test("OneMap routes validate coordinates, retain transit modes and decode line geometry", async (t) => {
  const restore = clearCredentials();
  t.after(restore);
  const query = "from=1.29,103.85&to=1.30,103.86";
  assert.equal((await request(query)).status, 503);
  assert.equal((await request("from=1.29,103.85&to=18,100")).status, 400);
  process.env.ONEMAP_ROUTING_TOKEN = "test-token";
  const encoded = "o}zFoezxRSgA";
  const mock = t.mock.method(globalThis, "fetch", async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://www.onemap.gov.sg");
    assert.equal(url.searchParams.get("routeType"), "pt");
    assert.equal(url.searchParams.get("start"), "1.29,103.85");
    assert.match(url.searchParams.get("date"), /^\d\d-\d\d-\d{4}$/);
    assert.equal(options.headers.Authorization, "test-token");
    return Response.json({ plan: { itineraries: [{
      duration: 900, legs: [
        { mode: "WALK", duration: 100, legGeometry: { points: encoded } },
        { mode: "BUS", route: "14", from: { stopCode: "04167" }, duration: 400, legGeometry: { points: encoded } },
        { mode: "SUBWAY", route: "EW", duration: 300, legGeometry: { points: encoded } },
      ],
    }] } });
  });
  const res = await request(query);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(res.body.legs.map((leg) => leg.mode), ["walk", "bus", "rail"]);
  assert.deepEqual(res.body.legs[0].coordinates, [[103.85, 1.29], [103.85036, 1.2901]]);
  assert.equal(res.body.legs[1].stop, "04167");
  mock.mock.mockImplementation(async () => Response.json({ plan: { itineraries: [] } }));
  assert.equal((await request(query)).status, 404);
});

function clearCredentials() {
  const names = ["ONEMAP_EMAIL", "ONEMAP_EMAIL_PASSWORD", "ONEMAP_ROUTING_TOKEN"];
  const saved = names.map((name) => [name, process.env[name]]);
  for (const name of names) delete process.env[name];
  return () => {
    for (const [name, value] of saved) {
      if (value == null) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

test("concurrent routes share renewed authentication and retry a rejected token once", async (t) => {
  t.after(clearCredentials());
  process.env.ONEMAP_EMAIL = "example@example.com";
  process.env.ONEMAP_EMAIL_PASSWORD = "test-password";
  let authentications = 0;
  const routeTokens = [];
  t.mock.method(globalThis, "fetch", async (target, options) => {
    const url = new URL(target);
    if (url.pathname === "/api/auth/post/getToken") {
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(options.body), { email: "example@example.com", password: "test-password" });
      return Response.json({ access_token: `token-${++authentications}`, expiry_timestamp: String(Math.ceil(Date.now() / 1000) + 3600) });
    }
    const token = options.headers.Authorization;
    routeTokens.push(token);
    return token === "token-1" ? new Response(null, { status: 401 }) :
      Response.json({ plan: { itineraries: [] } });
  });
  const query = "from=1.29,103.85&to=1.30,103.86";
  const results = await Promise.all([request(query), request(query)]);
  assert.deepEqual(results.map((res) => res.status), [404, 404]);
  assert.deepEqual(routeTokens.sort(), ["token-1", "token-1", "token-2", "token-2"]);
  assert.equal(authentications, 2);
  assert.equal((await request(query)).status, 404);
  assert.equal(authentications, 2);
});
