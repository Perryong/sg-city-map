import test from "node:test";
import assert from "node:assert/strict";
import { replayHistory, REPLAY_WINDOW } from "../public/replay.js";

const minute = 60_000;
const start = Date.UTC(2026, 11, 19, 3, 0);

test("replay uses the newest capture at or before the selected time", () => {
  const history = replayHistory();
  history.capture(start + 800, () => "first");
  history.capture(start + minute + 200, () => "second");
  const now = start + 2 * minute;
  assert.equal(history.frame(start, now), null);
  assert.deepEqual(history.frame(start + minute, now), { at: start + 800, data: "first" });
  assert.deepEqual(history.frame(start + minute + 200, now), { at: start + minute + 200, data: "second" });
});

test("replay samples once per minute and distinguishes an empty capture from a gap", () => {
  const history = replayHistory();
  const next = start + 4 * minute;
  history.capture(start, () => []);
  history.capture(start + 5000, () => ["same minute"]);
  history.capture(next, () => ["feed recovered"]);
  assert.deepEqual(history.frame(start + minute, next)?.data, []);
  assert.equal(history.frame(start + 3 * minute, next), null);
  assert.deepEqual(history.frame(next, next)?.data, ["feed recovered"]);
});

test("replay keeps only the last hour and keeps the exact boundary", () => {
  const history = replayHistory();
  history.capture(start, () => "oldest");
  history.capture(start + REPLAY_WINDOW, () => "latest");
  assert.equal(history.frame(start, start + REPLAY_WINDOW)?.data, "oldest");
  assert.equal(history.frame(start, start + REPLAY_WINDOW + 1), null);
  assert.equal(history.frame(start + REPLAY_WINDOW, start + REPLAY_WINDOW + 1)?.data, "latest");
});
