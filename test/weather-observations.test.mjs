import { test } from "node:test";
import assert from "node:assert/strict";
import { currentForecast, mergeLightning, nearestForecast } from "../public/weather-observations.js";

const now = Date.parse("2026-12-19T00:40:00+08:00");
const stroke = {
  location: { latitude: "1.3620", longitude: "103.8120" },
  type: "C", text: "Cloud to Cloud", datetime: "2026-12-19T00:37:00+08:00",
};
const batch = (...readings) => ({ records: [{ item: { readings } }] });

test("NEA lightning uses strike time, coordinate and type to identify observations", () => {
  const observations = mergeLightning(new Map(), batch(
    stroke, { ...stroke, location: { latitude: "1.362", longitude: "103.812" }, datetime: "2026-12-18T16:37:00Z" },
    { ...stroke, type: "G" },
    { ...stroke, datetime: "broken" },
    { ...stroke, location: { latitude: "", longitude: "103.82" } },
    { ...stroke, datetime: "2026-12-19T00:41:00+08:00" },
    { ...stroke, datetime: "2026-12-19T00:29:00+08:00" },
  ), now);
  assert.equal(observations.size, 2);
  for (const strike of observations.values()) {
    assert.deepEqual(strike.point, [103.812, 1.362]);
    assert.equal(strike.observedAt, Date.parse(stroke.datetime));
    assert.equal(strike.receivedAt, now);
  }
});

test("empty polls and repeated batches neither extend flashes nor replay old observations", () => {
  const original = mergeLightning(new Map(), batch(stroke), now);
  const empty = mergeLightning(original, batch(), now + 30_000);
  const retry = mergeLightning(empty, batch(stroke), now + 90_000);
  assert.deepEqual(retry, original);
  assert.equal(mergeLightning(retry, batch(stroke), now + 8 * 60_000).size, 0);
  assert.equal(mergeLightning(new Map(), null, now).size, 0);
});

const issue = (start, end, update, forecasts) => ({
  update_timestamp: update, valid_period: { start, end }, forecasts,
});
const forecast = (area, text) => ({ area, forecast: text });

test("the forecast uses the current issue revision and the nearest area with matching coordinates", () => {
  const from = "2026-12-19T00:30:00+08:00", until = "2026-12-19T02:30:00+08:00";
  const data = {
    area_metadata: [
      { name: "Ang Mo Kio", label_location: { latitude: 1.375, longitude: 103.839 } },
      { name: "Bedok", label_location: { latitude: 1.321, longitude: 103.924 } },
      { name: "Unmatched metadata", label_location: { latitude: 1.375, longitude: 103.84 } },
    ],
    items: [
      issue(from, until, "2026-12-19T00:38:00+08:00", [
        forecast("Bedok", "Cloudy"), forecast("Ang Mo Kio", "Thundery Showers"), forecast("Unmatched forecast", "Fair"),
      ]),
      issue(from, until, "2026-12-19T00:34:00+08:00", [forecast("Ang Mo Kio", "Fair")]),
      issue("2026-12-19T01:00:00+08:00", "2026-12-19T03:00:00+08:00", from, [forecast("Ang Mo Kio", "Fair")]),
      issue("2026-12-18T22:00:00+08:00", "2026-12-19T00:00:00+08:00", from, [forecast("Ang Mo Kio", "Fair")]),
    ],
  };
  const current = currentForecast(data, now);
  assert.deepEqual(nearestForecast(current, [103.84, 1.375], now), {
    name: "Ang Mo Kio", text: "Thundery Showers", from: Date.parse(from), until: Date.parse(until),
  });
  assert.equal(nearestForecast(current, [103.93, 1.32], now).name, "Bedok");
  assert.equal(nearestForecast(current, [103.84, 1.375], Date.parse(until)), null);
  assert.equal(currentForecast(data, Date.parse("2026-12-19T03:00:00+08:00")), null);
  assert.equal(currentForecast({ items: data.items }, now), null);
});
