import { metres } from "./geo.js";

export const FLASH_MS = 60_000;
const MAX_OBSERVATION_AGE = 10 * 60_000;

const list = (value) => Array.isArray(value) ? value : [];
const number = (value) => (typeof value === "number" || (typeof value === "string" && value.trim())) ? Number(value) : NaN;
function coordinates(location) {
  const lon = number(location?.longitude), lat = number(location?.latitude);
  return Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? [lon, lat] : null;
}

export function mergeLightning(previous, data, now) {
  const observations = new Map();
  for (const [id, strike] of previous) {
    if (now - strike.observedAt <= MAX_OBSERVATION_AGE || now - strike.receivedAt < FLASH_MS) observations.set(id, strike);
  }
  for (const record of list(data?.records)) {
    for (const reading of list(record?.item?.readings)) {
      const observedAt = Date.parse(reading?.datetime), age = now - observedAt;
      if (!(age >= 0 && age <= MAX_OBSERVATION_AGE) || !["C", "G"].includes(reading.type)) continue;
      const point = coordinates(reading.location);
      if (!point) continue;
      const id = `${point.join(",")},${reading.type},${observedAt}`;
      if (!observations.has(id)) observations.set(id, { point, observedAt, receivedAt: now });
    }
  }
  return observations;
}

export function currentForecast(data, now) {
  const locations = new Map();
  for (const area of list(data?.area_metadata)) {
    const point = coordinates(area?.label_location);
    if (point && typeof area.name === "string" && area.name) locations.set(area.name, point);
  }
  let issue = null;
  for (const item of list(data?.items)) {
    const from = Date.parse(item?.valid_period?.start), until = Date.parse(item?.valid_period?.end);
    if (!(from <= now && now < until)) continue;
    const updatedAt = Date.parse(item.update_timestamp) || Date.parse(item.timestamp) || from;
    if (issue && (from < issue.from || (from === issue.from && updatedAt <= issue.updatedAt))) continue;
    const areas = [];
    for (const reading of list(item.forecasts)) {
      const point = locations.get(reading?.area);
      if (point && typeof reading.forecast === "string" && reading.forecast.trim()) {
        areas.push({ name: reading.area, point, text: reading.forecast });
      }
    }
    if (areas.length) issue = { from, until, updatedAt, areas };
  }
  return issue;
}

export function nearestForecast(issue, point, now) {
  if (!issue || now < issue.from || now >= issue.until) return null;
  let nearest = null, distance = Infinity;
  for (const area of issue.areas) {
    const m = metres(point, area.point);
    if (m < distance) { nearest = area; distance = m; }
  }
  return nearest && { name: nearest.name, text: nearest.text, from: issue.from, until: issue.until };
}
