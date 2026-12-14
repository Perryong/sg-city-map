# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Curious members of the public and transit fans exploring Singapore for fun: watching MRT/LRT trains, buses and planes move across the city and checking the weather. They browse, not commute; the job is "show me what Singapore is doing right now".

## Product Purpose

Small SG is a live 3D map of Singapore. It puts rail, buses, planes and weather on one tilted city view, animated in real time. Success means a visitor can open it, see the city moving, and drill into a line, a bus service, a stop or a weather station without leaving the map.

## Positioning

Everything live on one 3D map. Google Maps, busrouter.sg and the NEA weather site each cover one slice; Small SG layers MRT/LRT, live buses, aircraft, rain radar, wind, temperature and humidity together in a single animated city view.

## Operating Context

Opened in a desktop or phone browser, often left running to watch. Deployed as a static site plus one serverless function at https://sg-city-map.vercel.app.

## Capabilities and Constraints

- MRT/LRT lines with scheduled trains moving along the track; line and station cards.
- Bus services with routes, stops, live arrivals and buses moving along their routes; busrouter-style service view.
- Live aircraft via the `/api/planes` relay (adsb.lol, adsb.fi).
- Weather layers from NEA via data.gov.sg: rain radar, wind, temperature and humidity, with a 3-hour timeline and play, plus the latest regional PSI and UV index.
- Vehicle sprites rendered in Blender and oriented to the on-screen direction of travel.
- **No build step:** plain ES modules in `public/`, MapLibre GL, deployable as-is on Vercel. Keep it that way.
- **Phones are a first-class target**, not an afterthought.
- Open data only so far (data.gov.sg, busrouter.sg / LTA DataMall, adsb.lol, OpenFreeMap). Not confirmed as a binding rule.

## Evidence on Hand

- Live site: https://sg-city-map.vercel.app
- Reference study of smallsf.com: `research/smallsf/REPORT.md`
- No users, testimonials or usage metrics exist; do not invent any.

## Product Principles

1. The map is the product; controls and cards serve it and stay out of its way.
2. Everything shown is live or honestly labelled as scheduled or historical.
3. One view, many layers: new data joins the same map rather than a separate page.
4. Works on a phone as well as on a desktop.

## Accessibility & Inclusion

Target WCAG 2.2 AA for controls, cards and colour scales (contrast, keyboard access, labelled toggles, scales that don't rely on colour alone).
