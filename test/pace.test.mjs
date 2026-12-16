import test from "node:test";
import assert from "node:assert/strict";
import { easeOff } from "../public/pace.js";

const moving = { hidden: false, saveData: false, level: 0.8, charging: false, idleMs: 0 };

test("motion runs when the tab is visible, data saver is off, the battery is fine, and the map was just used", () => {
  assert.equal(easeOff(moving), false);
});

test("a hidden tab stops motion", () => {
  assert.equal(easeOff({ ...moving, hidden: true }), true);
});

test("data saver stops motion", () => {
  assert.equal(easeOff({ ...moving, saveData: true }), true);
});

test("battery under 20% stops motion when the device is not charging", () => {
  assert.equal(easeOff({ ...moving, level: 0.19, charging: false }), true);
  assert.equal(easeOff({ ...moving, level: 0, charging: false }), true);
});

test("battery under 20% keeps motion while charging", () => {
  assert.equal(easeOff({ ...moving, level: 0.19, charging: true }), false);
});

test("battery at 20% keeps motion", () => {
  assert.equal(easeOff({ ...moving, level: 0.2, charging: false }), false);
});

test("a missing battery level keeps motion", () => {
  assert.equal(easeOff({ ...moving, level: undefined }), false);
  assert.equal(easeOff({ hidden: false, saveData: false, charging: false, idleMs: 0 }), false);
});

test("45 seconds without input stops motion", () => {
  assert.equal(easeOff({ ...moving, idleMs: 44999 }), false);
  assert.equal(easeOff({ ...moving, idleMs: 45000 }), true);
});

test("a zoom or pan under the user's finger stops motion", () => {
  assert.equal(easeOff({ hidden: false, saveData: false, idleMs: 0, gesture: true }), true);
});

test("motion comes back once the gesture ends", () => {
  assert.equal(easeOff({ hidden: false, saveData: false, idleMs: 0, gesture: false }), false);
});
