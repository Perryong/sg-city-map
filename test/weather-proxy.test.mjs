import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/weather.js";

const status = (path) => new Promise((done) => {
  const res = { setHeader() {}, end() { done(this.statusCode); } };
  handler({ url: "/api/weather?path=" + encodeURIComponent(path) }, res);
});

test("the weather proxy refuses anything but its NEA endpoints", async () => {
  for (const p of ["", "../secret", "https://evil.example/x", "taxi-availability", "psi/../../x", "uv?x=<script>"]) assert.equal(await status(p), 400, p);
});
