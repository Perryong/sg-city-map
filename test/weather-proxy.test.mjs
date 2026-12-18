import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/weather.js";

const request = (path) => new Promise((done) => {
  const headers = new Headers();
  const res = {
    setHeader(name, value) { headers.set(name, value); },
    end(body) { done({ status: this.statusCode, headers, body }); },
  };
  handler({ url: "/api/weather?path=" + encodeURIComponent(path) }, res);
});

test("the weather proxy refuses anything but its NEA endpoints", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  for (const p of [
    "", "../secret", "https://evil.example/x", "taxi-availability", "psi/../../x", "uv?x=<script>",
    "lightning", "weather", "weather?api=two-hr-forecast", "weather?api=lightning&api=uv",
    "weather?api=lightning&date=2026-12-16", "two-hr-forecast/extra",
  ]) assert.equal((await request(p)).status, 400, p);
  assert.equal(upstream.mock.callCount(), 0);
});

test("the NEA lightning and forecast paths use their official routes and edge cache", async (t) => {
  const packet = '{"code":0,"data":{}}';
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response(packet));
  const lightning = await request("weather?api=lightning");
  const forecast = await request("two-hr-forecast");
  assert.deepEqual(upstream.mock.calls.map(({ arguments: [url] }) => url), [
    "https://api-open.data.gov.sg/v2/real-time/api/weather?api=lightning",
    "https://api-open.data.gov.sg/v2/real-time/api/two-hr-forecast",
  ]);
  for (const response of [lightning, forecast]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json");
    assert.equal(response.body, packet);
  }
  assert.equal(lightning.headers.get("cache-control"), "public, s-maxage=25");
  assert.equal(forecast.headers.get("cache-control"), "public, s-maxage=60, stale-while-revalidate=30");
});

test("an upstream lightning error is never cached", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response('{"error":"busy"}', { status: 429 }));
  const response = await request("weather?api=lightning");
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("historical station requests still reach NEA with their date filter", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const path = "air-temperature?date=2026-12-19T00:30:00";
  const response = await request(path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=300");
  assert.equal(upstream.mock.calls[0].arguments[0], `https://api-open.data.gov.sg/v2/real-time/api/${path}`);
});
