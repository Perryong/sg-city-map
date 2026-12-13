# Traffic Cameras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Live traffic camera pins on the map; click one for its latest photo.

**Architecture:** A pure parser in `public/geo.js` (testable under `node --test`) turns the data.gov.sg feed into
camera points; a new `public/cameras.js` layer module fetches it every 60 s, draws pins, and opens a photo card,
wired from `app.js` like `planes.js`.

**Tech Stack:** MapLibre GL 5.6, plain ES modules, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-14-traffic-cameras-design.md`

## Global Constraints

- No build step; no new dependencies; no key in the browser.
- Feed: `https://api.data.gov.sg/v1/transport/traffic-images` (CORS open); refresh every 60 s.
- Photo alt text: `Traffic camera <id>, <time>`; times in Singapore time.
- Credit: "Traffic cameras: LTA via data.gov.sg (Singapore Open Data Licence)".

## Review Focus

- Feed lists fewer cameras than usual (8 seen at 1 am): show exactly those; no error.
- Feed refresh fails: keep the last pins; an open card says the photo couldn't be updated.
- Open card across a refresh: photo switches to the newest link (old links expire after ~15 min).
- Camera without coordinates or image in the feed: skipped, not a broken pin.
- Cameras pill off: pins hidden and not clickable.

---

### Task 1: Feed parser

**Files:**
- Modify: `public/geo.js` (append)
- Test: `test/geo.test.mjs` (append)

**Interfaces:**
- Produces: `cameraPoints(json) -> Array<{ id: string, lon: number, lat: number, image: string, t: number }>`
  (`t` = epoch ms of the camera's own timestamp), sorted by `id`.

- [ ] **Step 1: Write the failing tests**

```js
test("cameraPoints: reads each camera, skips ones without a place or photo", () => {
  const json = { items: [{ cameras: [
    { camera_id: "2701", image: "https://x/a.jpg", timestamp: "2026-12-14T01:16:02+08:00", location: { latitude: 1.447, longitude: 103.77 } },
    { camera_id: "1001", image: "", timestamp: "2026-12-14T01:16:02+08:00", location: { latitude: 1.3, longitude: 103.8 } },
    { camera_id: "1002", image: "https://x/b.jpg", timestamp: "2026-12-14T01:16:02+08:00" },
  ] }] };
  assert.deepEqual(cameraPoints(json), [{ id: "2701", lon: 103.77, lat: 1.447, image: "https://x/a.jpg", t: Date.parse("2026-12-14T01:16:02+08:00") }]);
});
test("cameraPoints: an empty or odd feed is no cameras", () => {
  assert.deepEqual(cameraPoints({}), []);
  assert.deepEqual(cameraPoints({ items: [] }), []);
});
```

- [ ] **Step 2:** Run `npm test` — expect FAIL (`cameraPoints` not exported).
- [ ] **Step 3:** Implement `export function cameraPoints(json)` in `public/geo.js`.
- [ ] **Step 4:** Run `npm test` — expect all pass (16 existing + 2).
- [ ] **Step 5:** Commit `public/geo.js test/geo.test.mjs` — "Parse the traffic camera feed".

### Task 2: Camera layer, card and pill

**Files:**
- Create: `public/cameras.js`
- Modify: `public/app.js` (import + init beside planes; About card credit), `public/index.html` (pill), `README.md` (data row)

**Interfaces:**
- Consumes: `cameraPoints(json)` from Task 1; `showCard(html, onClose) -> id`, `updateCard(id, html)`, `isOpen(id)`, `esc` from `ui.js`; `app.onClick(layer, fn)`, `app.groups`.
- Produces: `initCameras(map, app) -> { count: () => number }`; layer ids `camera-pin`; group `app.groups.cameras = ["camera-pin"]`.

- [ ] **Step 1:** `cameras.js`: source `cameras`, circle layer `camera-pin` (dark ink fill, white stroke, radius by zoom, `minzoom` none), fetch on init and every 60 000 ms; on failure keep the previous data and set a `failed` flag.
- [ ] **Step 2:** Click → `showCard` with `<h2>Traffic camera <id></h2>`, `<img class="photo" alt="Traffic camera <id>, <time>">`, "Taken <h:mm am> SGT, <n> min ago" and the credit line; each refresh calls `updateCard` with the camera's newest image while `isOpen(id)`; when the refresh failed, append "Couldn't update the photo; showing the last one."
- [ ] **Step 3:** `index.html`: `<label><input type="checkbox" data-group="cameras" checked> Cameras</label>` after Planes. `app.js`: `app.cameras = initCameras(map, app)` beside `initPlanes`; About card "Live" list gets the credit line. README data table: row "Traffic camera photos, every minute | LTA via data.gov.sg (Open Data Licence) | live".
- [ ] **Step 4:** Verify in Playwright at 1440×900 and 390×844: pins show (count matches the feed), a click opens the card with the photo, the Cameras pill hides pins, 0 console errors from cameras; `npm test` passes.
- [ ] **Step 5:** Commit `public/cameras.js public/app.js public/index.html README.md` — "Traffic cameras on the map".
