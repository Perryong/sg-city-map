import assert from "node:assert/strict";
import { test } from "node:test";
import handler from "../api/erp.js";
import gantries from "../public/data/erp-gantries.json" with { type: "json" };
import tables from "../assets/erp-rates.json" with { type: "json" };
import { erpClock, erpTable, erpToday } from "../public/erp-schedule.js";

function getRates() {
  const headers = {};
  let body;
  handler({}, {
    setHeader(name, value) { headers[name] = value; },
    end(text) { body = JSON.parse(text); },
  });
  return { body, headers };
}

const rates = tables[0];
const at = (id, time) => {
  const clock = erpClock(new Date(time));
  return erpToday(erpTable(tables, clock.date), id, clock);
};

test("the public ERP endpoint supplies the published schedule for each mapped gantry", () => {
  const { body, headers } = getRates();
  assert.match(headers["Cache-Control"], /s-maxage=3600/);
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(gantries.length, 33);
  for (const t of [body, ...tables]) assert.deepEqual(gantries.map(({ id }) => id).sort(), Object.keys(t.weekday).sort());
  assert.deepEqual(gantries.find(({ id }) => id === "50").coordinates, [103.9034203, 1.3595449]);
  assert.deepEqual(body.weekday["52"], body.weekday["74"]);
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
  assert.equal(at("13", "2027-04-01T04:00:00Z"), null);
  assert.equal(erpToday(null, "13", erpClock(new Date("2026-12-21T04:00:00Z"))), null);
});

test("the January 2027 table takes over at New Year, free until Monday 4 January", () => {
  assert.equal(at("32", "2026-12-31T01:00:00Z").cents, 200);       // Thu 09:00, last day of the old table
  for (const day of ["01", "02", "03"]) assert.equal(at("32", `2027-01-${day}T00:40:00Z`).cents, 0);
  assert.equal(at("32", "2027-01-04T00:40:00Z").cents, 500);       // LTA: PIE Kallang Bahru 08:30-09:00 up to $5
  assert.equal(at("51", "2027-01-04T09:10:00Z").cents, 100);       // LTA: CTE before PIE now charges from 17:00
});

test("2027 holidays are free and the eves of Chinese New Year and Hari Raya Puasa close at 13:00", () => {
  for (const day of ["2027-02-08", "2027-03-10", "2027-03-26"]) assert.equal(at("13", `${day}T04:00:00Z`).cents, 0);
  for (const day of ["2027-02-05", "2027-03-09"]) {
    assert.equal(at("13", `${day}T04:59:00Z`).cents, 100);
    assert.equal(at("13", `${day}T05:00:00Z`).cents, 0);
  }
});
