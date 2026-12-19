import assert from "node:assert/strict";
import { test } from "node:test";
import handler from "../api/erp.js";
import gantries from "../public/data/erp-gantries.json" with { type: "json" };
import { ERP_GANTRY_END, erpClock, erpToday } from "../public/erp-schedule.js";

function getRates() {
  const headers = {};
  let body;
  handler({}, {
    setHeader(name, value) { headers[name] = value; },
    end(text) { body = JSON.parse(text); },
  });
  return { body, headers };
}

const { body: rates } = getRates();
const at = (id, time) => erpToday(rates, id, erpClock(new Date(time)));

test("the public ERP endpoint supplies the published schedule for each mapped gantry", () => {
  const { body, headers } = getRates();
  assert.match(headers["Cache-Control"], /s-maxage=86400/);
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(gantries.length, 33);
  assert.deepEqual(gantries.map(({ id }) => id).sort(), Object.keys(body.weekday).sort());
  assert.deepEqual(gantries.find(({ id }) => id === "50").coordinates, [103.9034203, 1.3595449]);
  assert.deepEqual(body.weekday["52"], body.weekday["74"]);
  assert.equal(erpClock(new Date("2026-12-31T16:00:00Z")).date, ERP_GANTRY_END);
});

test("Singapore time selects the published price at an exact band boundary", () => {
  assert.equal(at("50", "2026-12-20T23:29:59Z").cents, 0);
  assert.equal(at("50", "2026-12-20T23:30:00Z").cents, 150);
  assert.equal(at("50", "2026-12-20T23:35:00Z").cents, 300);
  assert.equal(at("50", "2026-12-21T01:30:00Z").cents, 0);
});

test("weekends and public holidays are free and the holiday eve closes at 13:00", () => {
  const allDay = { cents: 0, bands: [[0, 1440, 0]] };
  assert.deepEqual(at("13", "2026-12-19T04:00:00Z"), allDay);
  assert.deepEqual(at("13", "2026-12-20T04:00:00Z"), allDay);
  assert.deepEqual(at("13", "2026-12-25T04:00:00Z"), allDay);
  assert.deepEqual(at("13", "2026-12-24T04:59:59Z"), {
    cents: 100,
    bands: [[0, 660, 0], [660, 665, 50], [665, 780, 100], [780, 1440, 0]],
  });
  assert.equal(at("13", "2026-12-24T05:00:00Z").cents, 0);
});

test("an expired or missing schedule stays unavailable and a published blank schedule is free", () => {
  assert.deepEqual(at("92", "2026-12-21T04:00:00Z"), { cents: 0, bands: [[0, 1440, 0]] });
  assert.equal(at("999", "2026-12-21T04:00:00Z"), null);
  assert.equal(at("13", "2026-11-22T04:00:00Z"), null);
  assert.equal(at("13", "2026-12-31T16:00:00Z"), null);
  assert.equal(erpToday(null, "13", erpClock(new Date("2026-12-21T04:00:00Z"))), null);
});
