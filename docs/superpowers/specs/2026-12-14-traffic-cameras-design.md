# Traffic cameras (short design)

**Intent.** Let a visitor see what Singapore's roads look like right now: live traffic camera photos on the map.
Fits PRODUCT.md: everything live, one map, new data as a layer.

**Goals.** A pin at each traffic camera; click one for its latest photo and how old it is; a **Cameras** pill to show
or hide them; works on phones.
**Non-goals.** Photos drawn on the map; road names per camera (the feed gives only an id; a lookup table can come later).
**Anti-goals.** Heavy downloads (every photo every minute); a stale or expired photo shown as current.

**Constraints.** No build step, plain ES modules; no key needed in the browser; WCAG 2.2 AA basics (button labels,
alt text). The feed's count varies (8 at 1 am on 2026-12-14, usually ~90): show whatever it reports.

**Approaches.**
- data.gov.sg `v1/transport/traffic-images` straight from the browser (CORS open, no key). **Chosen** (user approved).
- LTA DataMall `Traffic-Imagesv2` via a server function: same photos, needs the key and a function; no gain.
- Thumbnails on the map: ~90 full-size photos a minute, and crowding. Dropped.

**Design.**
- `public/cameras.js`: fetch the feed on start and every 60 s; GeoJSON source of camera points with id, image url,
  timestamp; a circle + camera-icon-free pin layer (consistent with the map's dot style).
- Click → card: `<img>` (alt "Traffic camera <id>, <time>"), time taken and minutes ago, camera id. While the card is
  open, the photo follows each refresh (the feed's links expire after ~15 min, so always use the newest).
- `index.html`: a **Cameras** pill (`data-group="cameras"`) in the header; `app.groups.cameras`.
- About card: credit "Traffic cameras: LTA via data.gov.sg (Singapore Open Data Licence)"; README data row.
- Errors: a failed refresh keeps the last pins; the card says when the photo couldn't be updated.

**Left to the builder.** Pin style and size, where the layer sits in the stack, refresh timing details.
