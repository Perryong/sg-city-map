import test from "node:test";
import assert from "node:assert/strict";
import { matchBuses, measure, nearAlong } from "../public/geo.js";

const M = 1 / 111195;   // degrees per metre, near the equator
const bus = (x, over = {}) => ({ no: "174", dest: "22009", type: "DD", p: [103.8 + x * M, 1.3], seen: 0, ...over });
const match = (drawn, sightings, now = 12000) => matchBuses(Object.entries(drawn), sightings, now);

test("a bus keeps its identity as it moves", () => {
  assert.deepEqual(match({ a: bus(0) }, [bus(400)]), ["a"]);   // LTA can report 24 to 36 s of driving at once
});

test("a bus that drops out is not replaced by another of the same service", () => {
  assert.deepEqual(match({ a: bus(0) }, [bus(650)]), [null]);   // too far for 12 s
  assert.deepEqual(match({ a: bus(0) }, [bus(50, { dest: "10009" })]), [null]);   // going the other way
  assert.deepEqual(match({ a: bus(0) }, [bus(50, { type: "SD" })]), [null]);   // a single decker
  assert.deepEqual(match({ a: bus(0) }, [bus(50, { no: "175" })]), [null]);
});

test("a bus unseen for a while may have gone further, up to 1 km", () => {
  assert.deepEqual(match({ a: bus(0) }, [bus(650)], 24000), ["a"]);
  assert.deepEqual(match({ a: bus(0) }, [bus(1100)], 44000), [null]);
});

test("the nearest pairs are matched first, whatever order they are reported in", () => {
  assert.deepEqual(match({ a: bus(0), b: bus(300) }, [bus(200), bus(310)]), ["a", "b"]);
  assert.deepEqual(match({ a: bus(0) }, [bus(200), bus(10)]), [null, "a"]);
});

test("a place on a road the line runs over twice is found on the pass asked for", () => {
  const m = measure([[103.8, 1.3], [103.8 + 1000 * M, 1.3], [103.8, 1.3]]), p = [103.8 + 300 * M, 1.3];
  assert.ok(Math.abs(nearAlong(m, p, 350, 200) - 300) < 2);
  assert.ok(Math.abs(nearAlong(m, p, 1650, 200) - 1700) < 2);
  assert.equal(nearAlong(m, p, 1000, 100), null);
});
