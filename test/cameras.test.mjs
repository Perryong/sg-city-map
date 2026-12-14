import test from "node:test";
import assert from "node:assert/strict";
import { cameraNames, cameraTitle } from "../public/data/camera-names.js";

test("a camera with a published name is that place", () => {
  assert.equal(cameraTitle("4799", cameraNames), "Sentosa Tower 2");
});

test("a camera with no published name is Traffic camera plus its id", () => {
  assert.equal(cameraTitle("1001", cameraNames), "Traffic camera 1001");
});
