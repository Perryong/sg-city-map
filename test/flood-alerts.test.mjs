import assert from "node:assert/strict";
import { test } from "node:test";
import { activeFloodAlerts } from "../lib/flood-alerts.js";

test("only current PUB alerts appear, and a newer cancellation removes its area's alert", () => {
  const now = Date.parse("2026-12-26T14:30:00+08:00");
  const alert = {
    status: "Actual", senderName: "PUB", event: "Flood", msgType: "Alert",
    dateTime: "2026-12-26T14:19:00+08:00", expires: "2026-12-27T14:19:00+08:00",
    areaDesc: "Jalan Mastuli, Singapore", circle: "1.35479,103.88611 0.05",
  };
  const cancelled = { ...alert, msgType: "Cancel", dateTime: "2026-12-26T14:23:00+08:00" };
  const nearby = { ...alert, areaDesc: "Punggol Field Walk, Singapore", circle: "1.39189,103.91251 0.05" };
  const features = activeFloodAlerts([
    cancelled, alert, nearby,
    { ...nearby, status: "Test", dateTime: "2026-12-26T14:29:00+08:00" },
    { ...alert, areaDesc: "Old Road", expires: "2026-12-26T14:29:00+08:00" },
    { ...alert, areaDesc: "Future Road", dateTime: "2026-12-26T14:31:00+08:00" },
  ], now);
  assert.equal(features.length, 1);
  assert.equal(features[0].properties.area, nearby.areaDesc);
  assert.deepEqual(features[0].geometry.coordinates, [103.91251, 1.39189]);
});
