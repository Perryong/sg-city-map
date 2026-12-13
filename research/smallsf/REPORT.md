# Small SF (smallsf.com): reverse-engineering notes

Captured 2026-12-13. The sources are the publicly served client scripts in `client/`. Their hashes are in `source-sha256.txt`. The other sources are `geo.json`, `map.json`, `photo.json` and `far.json`, the public `/api/*` responses, and the author's own write-up at https://smallsf.com/about.
The labels mean the following. **Observed**: read in the code or a response. **Stated**: said on the About page. **Inferred**: my reading. **Unknown**: not visible from the client.

## 1. What it is

The site is one huge pre-rendered isometric illustration of San Francisco. Live and simulated layers are drawn on top of it in canvas. The client has no framework: about 20 plain IIFE scripts talk to each other through `window.__*` globals. The page is static, and a small Node server (`server.mjs`, never served) relays the live feeds under `/api/*`.

## 2. The base map: an image pyramid

| Layer | Size (px) | m/px | Tiles | Role |
|---|---|---|---|---|
| `map` | 172,440 × 128,880 | 0.0711 | `tiles.smallsf.com/t/<ver>/map_files/` | the drawn illustration (about 22 Gpx canvas, 9.8 Gpx drawn) |
| `photo` | 32,768 × 24,576 | 0.5 | `.../photo_files/` | the raw 3D render, shown where nothing is drawn yet, and the bay mask |
| `far` | 12,288 × 10,240 | 2 | `.../far_files/` | the wide backdrop past the city |

- **Observed:** these are OpenSeadragon 5.0.1 Deep Zoom (DZI) pyramids with 1024 px WebP tiles and 1 px overlap. The DZI descriptor is built in JS (`inline-3.js:17`), so no `.dzi` file is fetched. The three layers are placed in one shared "camera metre" space using `x0`, `y1` and `mpp`. Phones get the canvas drawer, a smaller cache and fewer parallel loads. Everything else gets WebGL.
- **Observed:** the tile URLs are versioned (`/t/mx16cpmc/`), so each re-render busts the CDN cache. The origin path `smallsf.com/map_files/` returns 404, so the tiles come only from the tile host.
- **Stated pipeline:**
  1. Google Photorealistic 3D Tiles are rendered in a headless browser with an **orthographic** camera: tilted down 45° and looking southwest from the bay.
  2. The city is cut into a grid of 2,925 tiles, each rendered at 2048 px.
  3. Each render goes to GPT Image 2 (high quality; the first ~300 tiles went through Higgsfield). The prompt comes with an already-drawn tile as a style reference, and each tile comes back as 2880 px.
  4. Pure-water tiles skip the model and get a plain painted bay, because the model invents cities on empty water.
  5. **Seams:** in each overlap, the stitcher finds the path where the two tiles agree most (a min-cost seam, usually along a street or roofline). It switches tiles along that path and feathers only ±14 px. A plain cross-fade gave double images.
  6. The map grows outward in connected chunks from the Ferry Building.

## 3. Geometry: lat/lon to pixel (`geo.js`, observed)

```
lat,lon → ECEF (WGS84, h = −30 m) → ecefToWorld (4×4, local ENU-like frame, y = up)
        → y replaced by the ground height from ground.bin (+ lift)
        → worldToCamera (4×4) → px = (cx − x0)/mpp, py = (y1 − cy)/mpp, depth = −cz
```
- From the `worldToCamera` matrix: the camera yaw is 25° (sin = 0.4226, cos = 0.9063) and the tilt is exactly 45° (0.7071). Because the view is orthographic, height and distance both move a point up the screen. So every live object needs a **true height**, or it lands on a roof or out in the bay (stated).
- `ground.bin` is a gzipped, row-delta-coded Uint16 grid (3725², 8 m cells). It holds two planes, `ground` (street level, sampled bilinearly) and `top` (top surface, used for bridge decks). The scale is 50 and the offset is 100. It is decoded in the browser with `DecompressionStream("gzip")`.
- `depth.bin` uses the same coding: a 7664 × 5728 grid in camera space holding the depth of the visible surface (one reading per 1.6 m). It is used for **occlusion**: each vehicle compares its outline against it and fades where the drawing is nearer to the camera. When you zoom in, `depthfine/<key>.bin` loads tiles of about 28 cm and 5 cm precision for the blocks on screen.
- Both grids come from the same 3D render as the drawing. The drawing keeps every building in place, so they line up (stated).
- The height map renders in pieces and is then stitched, because browsers silently downscale very large images. That bug put buses on rooftops (stated).

## 4. Live layers (each is one module)

| Module | Data source | Notes (observed) |
|---|---|---|
| `transit.js` (140 KB, the core) | `api/vehicles` (511.org via server: Muni, Golden Gate Transit, AC Transit, plus an `SM` feed I take to be SamTrans), Caltrain via SSE `api.traini.ac/v1/stream`, `routes.json`, `stops.json`, `sprites/*.webp` | plays reports back a step behind, gliding along the route shape; draws 3D vehicle sprites; owns the render loop and the click handling for every layer; exposes `window.__transit = {G, toImage, geo}` |
| `traffic.js` | `roads.json` (OSM) | **simulated** cars: 8,673 segments split at intersections and 1,562 real signals; all-way stops on quiet corners; yielding; car-following; a rush-hour curve; about 7% robotaxis you can ride (shortest path with a turn penalty) |
| `boats.js` | `api/boats` (AIS), `water.bin`, `water.json` | dead-reckons along course and speed, eases toward the next report, and is kept on the water mask |
| `planes.js` | `api/planes` (adsb.fi relay, 5 s cache), `api/atc`, adsbdb.com | drawn at their real altitude with a ground shadow, below about 20,000 ft only; the shapes are sized from the real aircraft dimensions |
| `atmosphere.js` | SunCalc-style sun altitude, Open-Meteo, `api/fog` (GOES-West satellite) | keyframes the tint by sun altitude (multiply colour plus glow); adds fog, cloud and rain |
| `fog.js` | none | a "fog of war" ring of cloud around the bay that hides the map's edge |
| `lights.js` | roads | a streetlight about every 34 m along each street, depth-tested, fading in at dusk |
| `buildings.js` | `bldg.json` plus `bldg/<k>.json` shards | a click goes from screen to depth to world to building footprint (DataSF, the Assessor's roll, OSM names) |
| `events.js` / `moments.js` | ESPN scoreboard API | scores, fireworks on a home run, July 4th, New Year, Fleet Week |
| `places.js`, `lists.js`, `tv.js`, `ui.js`, `minimap.js`, `sound.js`, `people.js` | `landmarks.json`, `stops-all.json`, `api/board` | the UI, shareable lists kept entirely in the URL, a TV departures board, Web Audio foghorn synthesis, an easter-egg sprite |

**Observed API shapes:**
- `GET /api/vehicles` returns `{now, status:{SF,CT,GG,AC,SM:{ok}}, vehicles:{"SF:5713":{route, shape, dest, reports:[{t,lat,lon,bearing}]}}}`.
- `GET /api/planes` returns `{now, src:"adsb.fi", ac:[{h,f,t,r,c,alt,gs,trk,vr,lat,lon,age,sq}]}`.

## 5. Patterns worth copying

1. Bake the expensive work (the 3D render, the AI redraw, the height and depth grids) into static files on a CDN. At runtime, the client only does affine projection and canvas drawing.
2. One projection module (`IsoGeo.make`) shared by every layer, plus a height grid and a depth grid. That is what makes occlusion and correct placement work.
3. Packed Uint16 delta grids, gzipped and decoded with `DecompressionStream`: small to send and light on memory on phones.
4. Smooth motion from sparse feeds: play back a little behind real time, interpolate along the known route shape, dead-reckon, then ease toward the next report.
5. Keep the URL as the state: `?at=`, `?list=`, `?tv=`, plus debug previews (`?sun=`, `?weather=`, `?event=`).

## 6. Unknowns

- `server.mjs`, the build tools (`tools/build-buildings.mjs` is named in a comment), the tile renderer and stitcher, and the image-model prompts. None of these are served.
- The exact seam cost function and how the style-reference tile is chosen for each tile.
- The formats of `roads.json`, `routes.json` and `water.bin`. These were not fetched in this pass.
- The project is not open source (stated). These notes cover only behaviour that is visible to the public; no code is reused.

## 7. Mapping to a Singapore build (inferred)

| SF piece | Singapore equivalent |
|---|---|
| Google 3D Tiles render | same (Google covers Singapore), or OneMap 3D / URA massing |
| 511.org Muni | LTA DataMall (`BusArrivalv2`, bus routes and stops; train service alerts). DataMall has no live bus GPS, so position buses from arrival predictions, as Small SF already does for most of Muni |
| AIS boats | a commercial AIS feed (Singapore Strait shipping is huge, so sample or filter it) |
| ADS-B planes | adsb.fi / adsb.lol (Changi and Seletar approaches) |
| Open-Meteo + GOES fog | Open-Meteo plus data.gov.sg rainfall and weather (haze or rain in place of fog) |
| DataSF buildings | URA Master Plan, OneMap building data, OSM |
| OSM roads and signals | same, but drive on the **left** (`traffic.js` keeps right) |
