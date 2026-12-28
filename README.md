<img src="assets/icon.svg" width="64" height="64" alt="">

# Small SG

A live map of Singapore, after [Small SF](https://smallsf.com) (see `research/smallsf/REPORT.md`): a tilted 3D city with
its MRT and LRT, every bus route and stop with live arrivals, and the planes overhead.

The page can be installed on a phone's home screen and opens full screen. Live data is always fetched fresh.

```sh
npm start          # http://localhost:8000  (Node 22+, no dependencies)
npm test           # geometry checks
npm run build:rail # refresh public/data/rail.json from OpenStreetMap
blender -b -P tools/vehicles.py   # re-render the train and bus sprites (Blender 4+/5)
```

## What's on the map

| Layer | Source | Live? |
|---|---|---|
| MRT/LRT lines and 188 stations (codes, interchanges, nearby bus stops) | OpenStreetMap via Overpass, baked by `tools/build-rail.mjs` | static |
| Trains and buses as little 3D vehicles (zoomed in) | modelled and rendered in Blender (`tools/vehicles.py`, run through the blender-mcp add-on): an MRT train in each line's colours and an LTA lush-green double-decker, 16 headings each, seen from the map's own 35° angle | — |
| Trains on every line | simulated: evenly spaced at a typical headway and speed, 5:30 am to 12:30 am. Singapore publishes no live train positions | simulated |
| Bus routes (both directions) and 5,200 stops | LTA DataMall, via busrouter.sg | static |
| Bus arrivals per stop, and where each incoming bus is now | arrivelah (LTA DataMall BusArrival), refreshed every 20 s | live |
| Real buses around the view, zoomed in (zoom 14+), moving along their roads | LTA DataMall BusArrival for the 150 stops nearest the middle of the view, through `api/arrivals.js` (needs `LTA_KEY`), every 20 s | live |
| Every bus in the city, zoomed out, moving along its route | simulated: each service runs at its LTA frequency for the time of day, at ~18 km/h, from 5:30 am to 12:30 am. A missing frequency stays at 10 min. LTA publishes no feed of all bus positions | simulated |
| Planes within 120 nm, the path each has flown, and its origin-to-destination route | ADS-B from adsb.lol / adsb.fi via `/api/planes`, routes from adsbdb | live |
| Traffic camera photos, every minute | LTA via data.gov.sg (Open Data Licence) | live |
| Free taxis, about every minute | data.gov.sg (Singapore Open Data Licence) | live |
| Traffic speeds and incidents, about every 5 minutes | LTA DataMall (the key stays on the server) | live |
| Train service alerts, about every 90 seconds | LTA DataMall (the key stays on the server) | live |
| Carparks, about every minute | LTA DataMall (the key stays on the server). The colour is how many car lots are free | live |
| Weather layers: rain radar, wind, temperature, humidity, with a 3-hour timeline | NEA via data.gov.sg (Singapore Open Data Licence): radar every 5 min, ~17 stations every minute | live |
| Air quality | NEA via data.gov.sg (Singapore Open Data Licence): 24-hour PSI and one-hour PM2.5 by region, and the UV index | live |
| Weather in the status line, and Singapore time | Open-Meteo | live |
| Basemap and 3D buildings | OpenFreeMap (OpenMapTiles, © OpenStreetMap) | static |

A bus service opens as a line diagram, after busrouter.sg: both directions side by side, with stops facing each other
across the road on one row (LTA numbers them alike: 62129 faces 62121), and the route drawn on the map with a pin at each
end. The weather pills on the left switch the rain radar, wind arrows and the temperature or humidity readings (with
an estimated colour field between stations); the timeline steps back 3 hours in 15-minute steps. Day and night follow the sun at Singapore. The weather timeline uses the moment it is showing. Air shows each region's latest 24-hour PSI and adds the UV index to the legend. The timeline does not move those labels. data.gov.sg allows an
anonymous client about one request every 2.5 s, so readings go through `/api/weather`, which Vercel caches for every visitor (a minute for the latest, five for a past moment), and the radar for the whole window comes in a few requests while a past
moment's station readings take a few seconds to arrive. Free taxis: data.gov.sg (Singapore Open Data Licence), updated about every minute. Zoomed in, a taxi that has moved is a gold car pointing the way it went; the feed has no headings, so the direction comes from matching each taxi to its nearest position a minute earlier. Traffic speeds and incidents: LTA DataMall, updated about every 5 minutes. The key stays on the server. Carparks: LTA DataMall, updated about every minute. The colour is how many car lots are free. The key stays on the server. Simulated buses use each service's LTA frequency for the time of day. The key stays on the server. Click a station, stop, bus, train, plane, incident, carpark, weather station or air region for its card. Search takes a station name or code (`NE6`), a bus number
(`190`) or a stop code (`08057`). The legend lists every line; click one for its stations in order.

## Layout

- `api/planes.js`: the ADS-B relay (those feeds block browser calls), at most one upstream request per 5 s; a Vercel
  function when deployed
- `api/alerts.js`: LTA train service alerts, kept 60 s (needs `LTA_KEY`)
- `api/frequencies.js`: each bus service's LTA headway by time of day, kept 6 hours (needs `LTA_KEY`)
- `server.mjs`: the local server: `public/` plus the relay
- `public/app.js`: map, search, layer switches, click routing, status line, day and night
- `public/rail.js`, `bus.js`, `planes.js`, `weather.js`, `taxis.js`, `traffic.js`, `carparks.js`, `night.js`: one module per layer
- `public/sprites.js`: cuts the Blender sprite sheets into map images and sizes them by zoom
- `public/geo.js`: distances, bearings, sun altitude, walking a line, train spacing, dead reckoning, great-circle routes, weather fields and colour scales, regional PSI readings, sprite frames
  and turns from the on-screen direction of travel, putting a live bus on its road (which way it is going comes from
  its stops, then from how it moves), LTA speed bands, incidents, train service alerts, carpark lots and bus headway ranges, the two-direction stop diagram (tested in `test/`)

## Deploying

On Vercel (`vercel deploy --prod`): `vercel.json` serves `public/` as static files and runs `api/planes.js` as a
function in Singapore (`sin1`); the CDN keeps each plane update for 5 s. `api/arrivals.js` (live buses), `api/traffic.js` (road speeds and incidents), `api/carparks.js` (free lots), `api/alerts.js` (train service alerts) and `api/frequencies.js` (simulated bus headways) need a free
LTA DataMall key in the `LTA_KEY` environment variable: `vercel env add LTA_KEY production --sensitive` there, a
`.env` file (`LTA_KEY=...`, gitignored) for `node server.mjs`. Live at https://sg-city-map.vercel.app.

Transit directions use OneMap. Set `ONEMAP_EMAIL` and `ONEMAP_EMAIL_PASSWORD` as server-only environment
variables for a registered OneMap account. The server renews the access token as needed. For a short test,
set `ONEMAP_ROUTING_TOKEN` instead. OneMap tokens expire after three days.
