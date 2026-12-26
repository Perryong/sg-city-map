import assert from "node:assert/strict";
import { test } from "node:test";
import { shipFeatures } from "../lib/ships.js";

test("AIS features use recent unique positions and preserve a missing course or speed", () => {
  const now = Date.parse("2026-12-26T15:00:00Z");
  const base = { mmsi: 123456789, longitude: 103.85, latitude: 1.29, timestamp: "2026-12-26T14:55:00Z",
    courseOverGround: 80, heading: 99, speedOverGround: 0, name: " Test boat " };
  const features = shipFeatures([
    { ...base, courseOverGround: 130, timestamp: "2026-12-26T14:51:00Z" }, base,
    { ...base, mmsi: 234567890, courseOverGround: null, heading: null, speedOverGround: null },
    { ...base, mmsi: 345678900, timestamp: "2026-12-26T14:44:00Z" },
    { ...base, mmsi: 456789012, latitude: null },
  ], now);
  assert.deepEqual(features.map(({ properties: p }) => [p.name, p.course, p.speed]), [
    ["Test boat", 80, 0], ["Test boat", null, null],
  ]);
});
