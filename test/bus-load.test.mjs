import test from "node:test";
import assert from "node:assert/strict";
import { busLoad } from "../public/bus-load.js";

test("SEA is seats available, in green", () => {
  assert.deepEqual(busLoad("SEA"), { color: "#1a9b4b", label: "Seats available" });
});

test("SDA is standing available, in gold", () => {
  assert.deepEqual(busLoad("SDA"), { color: "#e8a317", label: "Standing available" });
});

test("LSD is limited standing, in red", () => {
  assert.deepEqual(busLoad("LSD"), { color: "#d42e12", label: "Limited standing" });
});

test("a missing or unknown load stays the live-bus green and has no label", () => {
  for (const code of [undefined, null, "", "NOPE"]) {
    assert.deepEqual(busLoad(code), { color: "#1a9b4b", label: "" });
  }
});
