import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/station-crowding.js";

const request = (query = "line=EWL", method = "GET") => new Promise((resolve) => {
  const headers = new Headers();
  handler({ method, url: `/api/station-crowding?${query}` }, {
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

const row = (station, level, start = "2026-12-19T11:20:00+08:00", end = "2026-12-19T11:30:00+08:00") =>
  ({ Station: station, CrowdLevel: level, StartTime: start, EndTime: end });

test("crowding validates the method, query and key without calling LTA", async (t) => {
  useKey(t);
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected upstream request"));
  assert.equal((await request("line=EWL", "POST")).headers.get("allow"), "GET");
  assert.equal((await request("line=SE")).status, 400);
  assert.equal((await request("line=EWL&line=NSL")).status, 400);
  const missing = await request();
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.equal(fetch.mock.callCount(), 0);
});

test("crowding caches and coalesces per line with LTA's station and time window intact", async (t) => {
  useKey(t, "test-key");
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-19T03:22:00Z") });
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin, "https://datamall2.mytransport.sg");
    assert.equal(url.pathname, "/ltaodataservice/PCDRealTime");
    assert.equal(options.headers.AccountKey, "test-key");
    assert.equal(options.redirect, "error");
    return Response.json({ value: url.searchParams.get("TrainLine") === "NSL" ? [row("NS25", "h")] : [
      row("EW13", "l"), row("EW14", "m"), row("EW15", "NA"), row("EW16", "future-label"),
      row("EW17", "h", "invalid"), row("EW18", "m", "2026-12-19T11:00:00"), row("invalid code", "l"),
      row("EW13", "h", "2026-12-19T11:10:00+08:00", "2026-12-19T11:20:00+08:00"),
    ] });
  });
  const [ewl, duplicate, nsl] = await Promise.all([request(), request(), request("line=NSL")]);
  const reading = (level) => ({
    level,
    startsAt: Date.parse("2026-12-19T03:20:00Z"),
    endsAt: Date.parse("2026-12-19T03:30:00Z"),
  });
  assert.equal(ewl.status, 200);
  assert.deepEqual(ewl.body, {
    line: "EWL",
    stations: { EW13: reading("light"), EW14: reading("moderate"), EW15: reading(null), EW16: reading(null) },
  });
  assert.deepEqual(duplicate.body, ewl.body);
  assert.deepEqual(nsl.body, { line: "NSL", stations: { NS25: reading("crowded") } });
  t.mock.timers.tick(30_000);
  assert.match((await request()).headers.get("cache-control"), /s-maxage=30\b/);
  assert.equal(fetch.mock.callCount(), 2);
  t.mock.timers.tick(30_000);
  await request();
  assert.equal(fetch.mock.callCount(), 3);
});

test("crowding retries after denied or malformed responses and accepts a valid empty line", async (t) => {
  useKey(t, "test-key");
  const replies = [new Response(null, { status: 403 }), Response.json({ value: null }), Response.json({ value: [] })];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  for (let i = 0; i < 2; i++) {
    const failed = await request("line=CEL");
    assert.equal(failed.status, 502);
    assert.equal(failed.headers.get("cache-control"), "no-store");
  }
  const empty = await request("line=CEL");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { line: "CEL", stations: {} });
});

test("interchange crowding reports each platform and expires after the next interval", async () => {
  const { crowdPlatforms, crowdReadings } = await import("../public/station-crowding.js");
  const platforms = crowdPlatforms({ name: "Outram Park", lines: ["EWL", "NEL"], codes: ["EW16", "NE3"] });
  const startsAt = Date.parse("2026-12-20T12:00:00+08:00");
  const endsAt = startsAt + 600_000;
  const data = new Map([
    ["EWL", { EW16: { level: "light", startsAt, endsAt } }],
    ["NEL", { NE3: { level: "crowded", startsAt, endsAt } }],
  ]);
  assert.deepEqual(crowdReadings(platforms, data, endsAt + 60_000).map(({ reading }) => reading?.level), ["light", "crowded"]);
  assert.deepEqual(crowdReadings(platforms, data, endsAt + 600_000).map(({ reading }) => reading), [null, null]);
});
