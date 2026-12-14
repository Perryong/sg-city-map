import test from "node:test";
import assert from "node:assert/strict";
import { followStep, followEase } from "../public/follow.js";

const train = { kind: "train", id: "4" };
const bus = { kind: "sim-bus", id: "12" };

test("start follows that vehicle", () => {
  assert.deepEqual(followStep(null, { type: "start", target: train }), train);
});

test("a second start replaces the first vehicle", () => {
  assert.deepEqual(followStep(train, { type: "start", target: bus }), bus);
});

test("stop follows nothing", () => {
  assert.equal(followStep(train, { type: "stop" }), null);
  assert.equal(followStep(null, { type: "stop" }), null);
});

test("gone follows nothing", () => {
  assert.equal(followStep(train, { type: "gone" }), null);
  assert.equal(followStep(null, { type: "gone" }), null);
});

test("any other event leaves the follow value as it was", () => {
  assert.equal(followStep(train, { type: "drag" }), train);
  assert.equal(followStep(null, null), null);
});

test("the camera eases toward the vehicle and does not land on it in one step", () => {
  const here = [103.8, 1.3], there = [103.85, 1.35];
  const step = followEase(1250, 1000, false, here, there);
  assert.ok(step.center[0] > here[0] && step.center[0] < there[0]);
  assert.ok(step.center[1] > here[1] && step.center[1] < there[1]);
  const later = followEase(2000, 1000, false, here, there);
  assert.ok(Math.abs(later.center[0] - there[0]) < Math.abs(step.center[0] - there[0]));
});

test("about a second of ease puts the camera near the vehicle", () => {
  const here = [103.8, 1.3], there = [103.9, 1.4];
  const step = followEase(1000, 0, false, here, there);
  assert.ok(Math.abs(step.center[0] - there[0]) / 0.1 < 0.03);
  assert.ok(Math.abs(step.center[1] - there[1]) / 0.1 < 0.03);
});

test("pitch, zoom, and an already-reached point do not move the camera", () => {
  assert.equal(followEase(1000, 0, true, [103.8, 1.3], [103.85, 1.35]), null);
  assert.equal(followEase(1000, 0, false, [103.85, 1.35], [103.85, 1.35]), null);
  assert.equal(followEase(1000, 0, false, [103.8, 1.3], null), null);
  assert.equal(followEase(1000, 1000, false, [103.8, 1.3], [103.85, 1.35]), null);
});
