# Taxis as cars (short design)

**Intent.** Draw each free taxi as a small car instead of a gold dot, so taxis look like the buses and trains already on
the map.

**Goals.** A 3D gold car, made in the same Blender style as the bus and the train; it points the way the taxi last moved;
the Taxis pill and the status count work as before.
**Non-goals.** Taxi company liveries (the feed doesn't say which company); gliding between minute updates; clicking a taxi.
**Anti-goals.** A car pointing somewhere confidently wrong when we have no idea (a taxi seen only once); slowing the map
down with 4,000 sprites.

**Constraints.** The feed gives positions only (data.gov.sg `taxi-availability`, about once a minute), with no ID and no
heading. Plain ES modules with no build step. Sprites come from `tools/vehicles.py`.

**Approaches.**
- **Direction from movement. Chosen by the user.** Each refresh, match each taxi to its nearest position in the previous
  refresh and point the car along that move.
- Everything facing one way: simple, but it looks wrong on most roads.
- A random direction per taxi: looks natural from a distance, but every direction is made up.

**Design.**
- `tools/vehicles.py`: add `build_taxi()`, a roughly 4.6 m saloon in the taxi gold (#c4a035) with a dark roof sign. Render
  `public/sprites/taxi.png` with 16 headings, add a `taxi` entry to `sprites.json`, and leave the bus and train sheets as
  they are.
- `sprites.js`: load the sheet as `taxi-<frame>` and add `taxiSize`, sized like the bus but for a car.
- `geo.js`: add `taxiHeadings(prev, next)`, which takes the previous points and their bearings plus the new points and
  returns a bearing for each new point:
  - The nearest previous point within 300 m is the match.
  - A move under 15 m keeps the previous bearing; GPS jitter and parked taxis would otherwise spin.
  - No match keeps the bearing as null.
  - Use a grid bucket for the nearest-point search, since 4,000×4,000 comparisons a minute is too slow.
- `taxis.js`:
  - Below zoom 14, keep the gold dots, since a car there would be about 2 px.
  - From zoom 14 up, show a symbol layer of cars.
  - On map move and rotate, turn each taxi's bearing into a screen frame and rotation with the existing `screenSprite`,
    for taxis in view only.
  - A taxi with no bearing yet stays a gold dot until it has moved, so it never gets a made-up direction.
- **Check.**
  - One `node --test` case for `taxiHeadings`: a match, the jitter threshold, no match, and the bearing kept.
  - A Playwright shot at zoom 16 with cars on the roads, and a screenshot at zoom 12 with the dots as before.

**Left to the builder.** Exact car proportions and the sign colour; the zoom where dots and cars switch, if 14 looks wrong.
